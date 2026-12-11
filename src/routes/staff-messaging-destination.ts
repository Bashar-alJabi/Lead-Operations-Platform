import type { FastifyInstance, FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { currentPaymentSession } from '../payments/access.js';
import { HttpError, principalFromRequest, requireRole, type Principal } from '../security.js';
import { consumeDestinationChallenge,destinationLock,issueDestinationChallenge,
  type DestinationVerificationTransport } from '../notification-destination-verification.js';
import { verificationCode,verificationLocale } from './notification-email-destination.js';

type Transaction = postgres.TransactionSql;
type Destination = { version: number; phone: string | null; consented_since: Date | null; operation: string; verified?: boolean };
type Change = { version: number; phone: string | null; enabled?: boolean; code?:string };
const root = '/api/notification-messaging/destination';
const staffRoot = '/api/users/:id/notification-messaging-destination';
const e164 = '^\\+[1-9][0-9]{7,14}$';
const params = { type: 'object', required: ['id'], additionalProperties: false,
  properties: { id: { type: 'string', format: 'uuid' } } } as const;
const historyQuery = { type: 'object', additionalProperties: false, properties: {
  before: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1, maximum: 50 },
} } as const;

async function currentAccess(tx: Transaction, actor: Principal, request: FastifyRequest, manage: boolean, userId: string) {
  if (manage) requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
  const scopeFilter = manage && actor.role === 'MANAGER'
    ? tx`AND u.role='AGENT' AND u.branch_id=${actor.branchId}` : tx``;
  const findTarget = (branchId?: string) => tx<{ branch_id: string; role: 'MANAGER' | 'AGENT'; active: boolean }[]>`
    SELECT u.branch_id,u.role,u.active FROM user_account u
    WHERE u.id=${userId} AND u.organization_id=${actor.organizationId} AND u.role IN ('AGENT','MANAGER')
      ${scopeFilter} ${branchId ? tx`AND u.branch_id=${branchId} FOR SHARE OF u` : tx``}`;
  const [candidate] = await findTarget();
  if (!candidate) throw new HttpError(404, 'STAFF_DESTINATION_NOT_FOUND');
  const [branch] = await tx<{ active: boolean }[]>`SELECT active FROM branch WHERE id=${candidate.branch_id}
    AND organization_id=${actor.organizationId} FOR SHARE`;
  const [target] = await findTarget(candidate.branch_id);
  if (!target || !branch) throw new HttpError(404, 'STAFF_DESTINATION_NOT_FOUND');
  const session = await currentPaymentSession(tx, actor, request);
  if (!session) throw new HttpError(403, 'STAFF_DESTINATION_ACCESS_REVOKED');
  return { branchId: target.branch_id, branchActive: branch.active, accountActive: target.active, role: target.role, session };
}

function publicDestination(row?: Destination) {
  return { version: row?.version ?? 0, phoneLast4: row?.phone?.slice(-4) ?? null,
    consented: Boolean(row?.consented_since) };
}

export function registerStaffMessagingDestinationRoutes(app: FastifyInstance, db: Database, transport?:DestinationVerificationTransport) {
  app.post<{Body:{version:number;phone:string;locale:'ar'|'en'|'fr'}}>(root+'/verification',{
    config:{rateLimit:{max:20,timeWindow:'1 minute'}},
    schema:{body:{type:'object',additionalProperties:false,required:['version','phone','locale'],properties:{
      version:{type:'integer',minimum:1},phone:{type:'string',pattern:e164,maxLength:16},locale:verificationLocale,
    }}},
  },async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    const {version,phone,locale}=request.body;
    const result=await issueDestinationChallenge(db,actor,request,'WHATSAPP',locale,async tx=>{
      const access=await currentAccess(tx,actor,request,false,actor.id);
      await destinationLock(tx,actor.id,'WHATSAPP');
      if(!access.accountActive||!access.branchActive)throw new HttpError(409,'STAFF_DESTINATION_UNAVAILABLE');
      const [destination]=await tx`SELECT phone,version FROM staff_messaging_destination WHERE user_id=${actor.id}`;
      if(!destination||destination.phone!==phone||destination.version!==version)
        throw new HttpError(409,'STAFF_DESTINATION_CONFIRMATION_MISMATCH');
      return {channel:'WHATSAPP',address:phone,version};
    },transport);
    return reply.code(202).send(result);
  });
  for (const manage of [false, true]) {
    const path = manage ? staffRoot : root;
    const resourceSchema = manage ? { params } : {};
    app.get<{ Params: { id: string } }>(path, { schema: resourceSchema }, async request => {
      const actor = await principalFromRequest(request, db);
      const userId = manage ? request.params.id : actor.id;
      return db.begin(async tx => {
        const access = await currentAccess(tx, actor, request, manage, userId);
        const [row] = await tx<Destination[]>`SELECT d.version,phone,consented_since,operation,
          EXISTS(SELECT 1 FROM staff_messaging_ownership v WHERE v.user_id=d.user_id AND v.version=d.version) AS verified
          FROM staff_messaging_destination d WHERE d.user_id=${userId}`;
        return { ...publicDestination(row), ...!manage&&{verified:Boolean(row?.verified)}, canActivate: access.accountActive && access.branchActive };
      });
    });
    app.put<{ Params: { id: string }; Body: Change }>(path, {
      preValidation: async request => {
        const body = request.body;
        if (!body || typeof body.version !== 'number' || !(body.phone === null || typeof body.phone === 'string')
            || !manage && typeof body.enabled !== 'boolean') throw new HttpError(400, 'INVALID_STAFF_DESTINATION_REQUEST');
      },
      schema: { ...resourceSchema, body: { type: 'object', additionalProperties: false,
        required: manage ? ['version','phone'] : ['version','phone','enabled'], properties: {
          version: { type: 'integer', minimum: 0, maximum: 2147483646 },
          phone: { anyOf: [{ type: 'string', pattern: e164, maxLength: 16 }, { type: 'null' }] },
          ...!manage && { enabled: { type: 'boolean' },code:verificationCode },
        } } },
    }, async request => {
      const actor = await principalFromRequest(request, db);
      const userId = manage ? request.params.id : actor.id;
      const { version, phone, enabled,code } = request.body;
      if (!manage && (enabled ? !phone : phone !== null)) throw new HttpError(400, 'STAFF_DESTINATION_CONFIRMATION_REQUIRED');
      try {
        const result=await db.begin(async tx => {
          const access = await currentAccess(tx, actor, request, manage, userId);
          await destinationLock(tx,userId,'WHATSAPP');
          if (!await currentPaymentSession(tx, actor, request)) throw new HttpError(403, 'STAFF_DESTINATION_ACCESS_REVOKED');
          const [current] = await tx<Destination[]>`SELECT version,phone,consented_since,operation
            FROM staff_messaging_destination WHERE user_id=${userId} FOR UPDATE`;
          if ((current?.version ?? 0) !== version) throw new HttpError(409, 'STAFF_DESTINATION_VERSION_CONFLICT');
          if ((manage && phone || !manage && enabled) && !(access.accountActive && access.branchActive))
            throw new HttpError(409, 'STAFF_DESTINATION_UNAVAILABLE');
          if (!manage && (!current?.phone || enabled && current.phone !== phone))
            throw new HttpError(409, 'STAFF_DESTINATION_CONFIRMATION_MISMATCH');
          if(!manage&&enabled&&(!code||!await consumeDestinationChallenge(tx,userId,access.session,
            {channel:'WHATSAPP',address:current!.phone!,version},code)))return null;
          const operation = manage ? 'SET' : enabled ? 'GRANT' : 'REVOKE';
          const destination = manage ? phone : current?.phone ?? null;
          const [saved] = current
            ? await tx<Destination[]>`UPDATE staff_messaging_destination SET version=version+1,phone=${destination},operation=${operation},
                actor_id=${actor.id},session_id=${access.session} WHERE user_id=${userId} RETURNING version,phone,consented_since,operation`
            : await tx<Destination[]>`INSERT INTO staff_messaging_destination(user_id,organization_id,branch_id,user_role,version,phone,operation,actor_id,session_id)
                VALUES(${userId},${actor.organizationId},${access.branchId},${access.role},1,${destination},${operation},${actor.id},${access.session})
                RETURNING version,phone,consented_since,operation`;
          if(!manage&&enabled)await tx`INSERT INTO staff_messaging_ownership(user_id,version) VALUES(${userId},${saved!.version})
            ON CONFLICT(user_id) DO UPDATE SET version=excluded.version,verified_at=clock_timestamp()`;
          return { ...publicDestination(saved), ...!manage&&{verified:Boolean(enabled)}, canActivate: access.accountActive && access.branchActive };
        });
        if(!result)throw new HttpError(409,'DESTINATION_VERIFICATION_CODE_INVALID');
        return result;
      } catch (error) {
        const failure = error as { code?: string; constraint_name?: string };
        if (failure.code === '23505' && failure.constraint_name === 'staff_messaging_destination_unique_phone')
          throw new HttpError(409, 'STAFF_DESTINATION_UNAVAILABLE');
        throw error;
      }
    });
    app.get<{ Params: { id: string }; Querystring: { before?: number; limit?: number } }>(path+'/history', {
      schema: { ...resourceSchema, querystring: historyQuery },
    }, async request => {
      const actor = await principalFromRequest(request, db);
      const userId = manage ? request.params.id : actor.id;
      const limit = request.query.limit ?? 10;
      return db.begin(async tx => {
        const access = await currentAccess(tx, actor, request, manage, userId);
        const rows = await tx`SELECT version,operation,phone_last4 AS "phoneLast4",consented,changed_at AS "changedAt"
          FROM staff_messaging_destination_history WHERE user_id=${userId} AND organization_id=${actor.organizationId}
            AND (${actor.role === 'SUPER_ADMIN'} OR branch_id=${access.branchId})
            AND (${request.query.before ?? null}::integer IS NULL OR version<${request.query.before ?? null})
          ORDER BY version DESC LIMIT ${limit+1}`;
        return { items: rows.slice(0,limit), nextVersion: rows.length>limit ? rows[limit-1]!.version : null };
      });
    });
  }
}
