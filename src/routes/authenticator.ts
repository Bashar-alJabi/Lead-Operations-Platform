import type {FastifyInstance,FastifyRequest} from 'fastify';
import type postgres from 'postgres';
import {authenticatorCodeSchema,authenticatorRequired,beginAuthenticator,confirmAuthenticator,verifyAuthenticator} from '../authenticator.js';
import type {Database} from '../db.js';
import {HttpError,lockCurrentSession,passwordVerify,principalFromRequest,requireRole,sha256,type Principal,type Role} from '../security.js';

const root='/api/auth/account/authenticator';
const enrollment='/api/auth/authenticator-enrollment';
const password={type:'string',minLength:1,maxLength:256} as const;
const grant={type:'string',pattern:'^[A-Za-z0-9_-]{43}$'} as const;
const role={type:'string',enum:['SUPER_ADMIN','MANAGER','AGENT']} as const;
const rateLimit={max:10,timeWindow:'15 minutes'};
const body=(required:string[],properties:object)=>({body:{type:'object',additionalProperties:false,required,properties}});
type Tx=postgres.TransactionSql;

export async function lockAuthenticatorPolicy(tx:Tx,organizationId:string,exclusive=false) {
  const key='authenticator-policy:'+organizationId;
  if(exclusive)await tx`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
  else await tx`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key},0))`;
}

async function lockActor(tx:Tx,actor:Principal,request:FastifyRequest,password?:string) {
  const [account]=await tx`SELECT password_hash FROM user_account WHERE id=${actor.id} AND active AND credential_state='READY' FOR UPDATE`;
  const session=await lockCurrentSession(tx,actor,request);
  if(!account||!session)throw new HttpError(401,'AUTH_REQUIRED');
  if(password!==undefined&&(!account.password_hash||!await passwordVerify(account.password_hash,password)))
    throw new HttpError(401,'INVALID_CREDENTIALS');
  return session;
}

async function lockGrant(tx:Tx,token:string) {
  const hash=sha256(token);
  const [account]=await tx`SELECT u.id FROM user_account u JOIN user_authenticator_setup_grant g ON g.user_id=u.id
    WHERE g.grant_hash=${hash} AND u.active AND u.credential_state='READY' FOR UPDATE OF u`;
  if(!account||!(await tx`SELECT 1 FROM user_authenticator_setup_grant WHERE user_id=${account.id}
    AND grant_hash=${hash} AND expires_at>clock_timestamp() FOR UPDATE`).length)
    throw new HttpError(400,'AUTHENTICATOR_SETUP_EXPIRED');
  return String(account.id);
}

async function audit(tx:Tx,userId:string,action:string,detail={}) {
  await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
    SELECT organization_id,branch_id,id,${action},'USER',id,${tx.json(detail)} FROM user_account WHERE id=${userId}`;
}

export function registerAuthenticatorRoutes(app:FastifyInstance,db:Database) {
  app.get(root,async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    reply.header('Cache-Control','no-store');
    return db.begin(async tx=>{
      if(!await lockCurrentSession(tx,actor,request))throw new HttpError(401,'AUTH_REQUIRED');
      const [factor]=await tx`SELECT confirmed_at FROM user_authenticator WHERE user_id=${actor.id}`;
      return {enabled:Boolean(factor?.confirmed_at),required:await authenticatorRequired(tx,actor.organizationId,actor.role)};
    });
  });
  app.post<{Body:{password:string}}>(root+'/setup',{config:{rateLimit},schema:body(['password'],{password})},async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    reply.header('Cache-Control','no-store');
    return db.begin(async tx=>{
      const session=await lockActor(tx,actor,request,request.body.password);
      return beginAuthenticator(tx,actor.id,session);
    });
  });
  app.post<{Body:{authenticatorCode:string}}>(root+'/confirm',{config:{rateLimit},
    schema:body(['authenticatorCode'],{authenticatorCode:authenticatorCodeSchema})},async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    reply.header('Cache-Control','no-store');
    return db.begin(async tx=>{
      const session=await lockActor(tx,actor,request);
      const result=await confirmAuthenticator(tx,actor.id,session,request.body.authenticatorCode);
      await audit(tx,actor.id,'AUTHENTICATOR_ENABLED');
      return result;
    });
  });
  app.post<{Body:{password:string;authenticatorCode:string}}>(root+'/disable',{config:{rateLimit},
    schema:body(['password','authenticatorCode'],{password,authenticatorCode:authenticatorCodeSchema})},async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    reply.header('Cache-Control','no-store');
    return db.begin(async tx=>{
      await lockAuthenticatorPolicy(tx,actor.organizationId);
      const session=await lockActor(tx,actor,request,request.body.password);
      if(await authenticatorRequired(tx,actor.organizationId,actor.role))throw new HttpError(409,'AUTHENTICATOR_POLICY_REQUIRED');
      await verifyAuthenticator(tx,actor.id,request.body.authenticatorCode,false);
      const [factor]=await tx`DELETE FROM user_authenticator WHERE user_id=${actor.id} AND confirmed_at IS NOT NULL RETURNING user_id`;
      if(factor){
        await tx`UPDATE user_session SET revoked_at=clock_timestamp() WHERE user_id=${actor.id} AND revoked_at IS NULL AND id<>${session}`;
        await audit(tx,actor.id,'AUTHENTICATOR_DISABLED');
      }
      return {ok:true};
    });
  });
  app.post<{Body:{setupGrant:string}}>(enrollment+'/setup',{config:{rateLimit},
    schema:body(['setupGrant'],{setupGrant:grant})},async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    return db.begin(async tx=>beginAuthenticator(tx,await lockGrant(tx,request.body.setupGrant),null));
  });
  app.post<{Body:{setupGrant:string;authenticatorCode:string}}>(enrollment+'/confirm',{config:{rateLimit},
    schema:body(['setupGrant','authenticatorCode'],{setupGrant:grant,authenticatorCode:authenticatorCodeSchema})},async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    return db.begin(async tx=>{
      const id=await lockGrant(tx,request.body.setupGrant);
      const result=await confirmAuthenticator(tx,id,null,request.body.authenticatorCode);
      await audit(tx,id,'AUTHENTICATOR_ENABLED');
      return result;
    });
  });
  app.get(root+'-policy',async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    requireRole(actor,'SUPER_ADMIN');
    reply.header('Cache-Control','no-store');
    return db.begin(async tx=>{
      if(!await lockCurrentSession(tx,actor,request))throw new HttpError(401,'AUTH_REQUIRED');
      const rows=await tx<{role:Role}[]>`SELECT role FROM organization_authenticator_policy WHERE organization_id=${actor.organizationId} ORDER BY role`;
      return {requiredRoles:rows.map(row=>row.role)};
    });
  });
  app.patch<{Body:{role:Role;required:boolean;password:string;authenticatorCode:string}}>(root+'-policy',{config:{rateLimit},
    schema:body(['role','required','password','authenticatorCode'],{role,required:{type:'boolean'},password,authenticatorCode:authenticatorCodeSchema})},async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    requireRole(actor,'SUPER_ADMIN');
    reply.header('Cache-Control','no-store');
    const input=request.body;
    return db.begin(async tx=>{
      await lockAuthenticatorPolicy(tx,actor.organizationId,true);
      await lockActor(tx,actor,request,input.password);
      await verifyAuthenticator(tx,actor.id,input.authenticatorCode,true);
      if(input.required){
        // Existing ready accounts enroll first. New accounts enroll while redeeming a verified identity link.
        const [missing]=await tx`SELECT 1 FROM user_account u WHERE u.organization_id=${actor.organizationId} AND u.role=${input.role}
          AND u.active AND u.credential_state='READY' AND NOT EXISTS(SELECT 1 FROM user_authenticator m WHERE m.user_id=u.id AND m.confirmed_at IS NOT NULL)`;
        if(missing)throw new HttpError(409,'AUTHENTICATOR_ROLE_ENROLLMENT_INCOMPLETE');
        await tx`INSERT INTO organization_authenticator_policy(organization_id,role) VALUES(${actor.organizationId},${input.role}) ON CONFLICT DO NOTHING`;
      }else await tx`DELETE FROM organization_authenticator_policy WHERE organization_id=${actor.organizationId} AND role=${input.role}`;
      await audit(tx,actor.id,'AUTHENTICATOR_POLICY_CHANGED',{role:input.role,required:input.required});
      return {ok:true};
    });
  });
}
