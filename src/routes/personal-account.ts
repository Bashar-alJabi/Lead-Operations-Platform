import { randomUUID } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { sessionCookie } from '../config.js';
import { configuredMediaScanner, type MediaScanner } from '../media/scanner.js';
import { decodeCursor, timestampPage } from '../pagination.js';
import { HttpError, lockCurrentSession, principalFromRequest, type Principal } from '../security.js';

type Settings = {locale:'ar'|'en'|'fr'|null;appearance:'light'|'dark'|null};
type Tx = postgres.TransactionSql;
const path = '/api/auth/account';
const uuid = {type:'string',format:'uuid'} as const;
const idParams = {type:'object',additionalProperties:false,required:['id'],properties:{id:uuid}} as const;
const maxPhotoBytes = 320*1024;
const photoEncodedLength = Math.ceil(maxPhotoBytes/3)*4;
const publicPhotoUrl = (version: string | null | undefined) => version ? path+'/photo/'+version : null;

async function session(tx: Tx, actor: Principal, request: FastifyRequest, write = false) {
  // Serialize self-service writes in the same account → session order used by credential and staff writes.
  if (write) await tx`SELECT id FROM user_account WHERE id=${actor.id} FOR UPDATE`;
  const id = await lockCurrentSession(tx,actor,request);
  if (!id) throw new HttpError(401,'AUTH_REQUIRED');
  return id;
}

export async function accountPresentation(db: Database | Tx, userId: string) {
  const [settings] = await db<(Settings & {photo_version:string|null})[]>`
    SELECT locale,appearance,photo_version FROM user_personal_settings WHERE user_id=${userId}`;
  return {
    preferences: {locale:settings?.locale??null,appearance:settings?.appearance??null},
    profilePhotoUrl: publicPhotoUrl(settings?.photo_version),
  };
}

export function registerPersonalAccountRoutes(app: FastifyInstance, db: Database, mediaScanner?: MediaScanner) {
  app.get(path, async (request,reply) => {
    const actor = await principalFromRequest(request,db);
    reply.header('Cache-Control','no-store');
    return db.begin(async tx => {
      await session(tx,actor,request);
      const [row] = await tx`SELECT u.name,u.email,u.working_hours,b.name AS branch_name,b.timezone
        FROM user_account u LEFT JOIN branch b ON b.id=u.branch_id AND b.organization_id=u.organization_id WHERE u.id=${actor.id}`;
      return {
        name: row!.name,
        email: row!.email,
        role: actor.role,
        branch: actor.branchId ? {id:actor.branchId,name:row!.branch_name,timezone:row!.timezone} : null,
        workingHours: row!.working_hours,
        ...await accountPresentation(tx,actor.id),
      };
    });
  });

  app.patch<{Body:Partial<Settings>}>(path+'/preferences',{schema:{body:{type:'object',additionalProperties:false,
    minProperties:1,properties:{locale:{enum:['ar','en','fr']},appearance:{enum:['light','dark']}}}}},async (request,reply) => {
    const actor = await principalFromRequest(request,db);
    reply.header('Cache-Control','no-store');
    const {locale=null,appearance=null} = request.body;
    return db.begin(async tx => {
      await session(tx,actor,request,true);
      const [saved] = await tx<Settings[]>`INSERT INTO user_personal_settings(user_id,locale,appearance)
        VALUES(${actor.id},${locale},${appearance}) ON CONFLICT(user_id) DO UPDATE SET
        locale=COALESCE(EXCLUDED.locale,user_personal_settings.locale),
        appearance=COALESCE(EXCLUDED.appearance,user_personal_settings.appearance) RETURNING locale,appearance`;
      return saved!;
    });
  });

  app.get<{Querystring:{cursor?:string}}>(path+'/sessions',{schema:{querystring:{type:'object',additionalProperties:false,
    properties:{cursor:{type:'string',maxLength:256}}}}},async (request,reply) => {
    const actor = await principalFromRequest(request,db);
    const cursor = decodeCursor(request.query.cursor);
    reply.header('Cache-Control','no-store');
    return db.begin(async tx => {
      const current = await session(tx,actor,request);
      const rows = await tx`SELECT id, created_at AS "createdAt", created_at::text AS cursor_at, expires_at AS "expiresAt",
        device_label AS "deviceLabel", id=${current} AS current FROM user_session WHERE user_id=${actor.id}
        AND revoked_at IS NULL AND expires_at>clock_timestamp() AND (${cursor?.timestamp??null}::timestamptz IS NULL
          OR (created_at,id)<(${cursor?.timestamp??null}::timestamptz,${cursor?.id??null}::uuid))
        ORDER BY created_at DESC,id DESC LIMIT 26`;
      return timestampPage(rows,25);
    });
  });

  app.delete<{Params:{id:string}}>(path+'/sessions/:id',{schema:{params:idParams}},async (request,reply) => {
    const actor = await principalFromRequest(request,db);
    const currentEnded = await db.begin(async tx => {
      const current = await session(tx,actor,request,true);
      const [revoked] = await tx`UPDATE user_session SET revoked_at=clock_timestamp()
        WHERE id=${request.params.id} AND user_id=${actor.id} AND revoked_at IS NULL AND expires_at>clock_timestamp()
        RETURNING id`;
      if (!revoked) throw new HttpError(404,'ACTIVE_SESSION_NOT_FOUND');
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id)
        VALUES(${actor.organizationId},${actor.branchId},${actor.id},'PERSONAL_SESSION_REVOKED','USER_SESSION',${revoked.id})`;
      return current===String(revoked.id);
    });
    if(currentEnded)reply.clearCookie(sessionCookie,{path:'/'});
    return {currentEnded};
  });

  app.get<{Params:{id:string}}>(path+'/photo/:id',{schema:{params:idParams}},async (request,reply) => {
    const actor = await principalFromRequest(request,db);
    const photo = await db.begin(async tx => {
      await session(tx,actor,request);
      const [row] = await tx`SELECT photo_mime,photo_bytes FROM user_personal_settings
        WHERE user_id=${actor.id} AND photo_version=${request.params.id}`;
      if (!row) throw new HttpError(404,'PERSONAL_PHOTO_NOT_FOUND');
      return row;
    });
    return reply.type(photo.photo_mime).header('Cache-Control','private, no-store')
      .header('X-Content-Type-Options','nosniff').send(photo.photo_bytes);
  });

  app.put<{Body:{data:string}}>(path+'/photo',{bodyLimit:photoEncodedLength+32,config:{rateLimit:{max:8,timeWindow:'15 minutes'}},
    schema:{body:{type:'object',additionalProperties:false,required:['data'],properties:{data:{type:'string',minLength:4,maxLength:photoEncodedLength}}}}},async (request,reply) => {
    const actor = await principalFromRequest(request,db);
    const bytes = Buffer.from(request.body.data,'base64');
    if (!bytes.length || bytes.length>maxPhotoBytes || bytes.toString('base64')!==request.body.data)
      throw new HttpError(400,'PERSONAL_PHOTO_INVALID');
    const mime = (await fileTypeFromBuffer(bytes).catch(()=>undefined))?.mime;
    if (mime!=='image/jpeg' && mime!=='image/png') throw new HttpError(400,'PERSONAL_PHOTO_INVALID');
    const result = await (async () => {
      try { return await (mediaScanner??configuredMediaScanner()).scan(bytes); }
      catch { throw new HttpError(503,'PERSONAL_PHOTO_SCANNER_UNAVAILABLE'); }
    })();
    if (!result.clean) throw new HttpError(400,'PERSONAL_PHOTO_INVALID');
    const version = randomUUID();
    await db.begin(async tx => {
      await session(tx,actor,request,true);
      await tx`INSERT INTO user_personal_settings(user_id,photo_version,photo_mime,photo_bytes)
        VALUES(${actor.id},${version},${mime},${bytes}) ON CONFLICT(user_id) DO UPDATE SET
        photo_version=EXCLUDED.photo_version,photo_mime=EXCLUDED.photo_mime,photo_bytes=EXCLUDED.photo_bytes`;
    });
    reply.header('Cache-Control','no-store');
    return {profilePhotoUrl:publicPhotoUrl(version)};
  });

  app.delete(path+'/photo',async (request,reply) => {
    const actor = await principalFromRequest(request,db);
    await db.begin(async tx => {
      await session(tx,actor,request,true);
      await tx`UPDATE user_personal_settings SET photo_version=NULL,photo_mime=NULL,photo_bytes=NULL WHERE user_id=${actor.id}`;
    });
    reply.header('Cache-Control','no-store');
    return {profilePhotoUrl:null};
  });
}
