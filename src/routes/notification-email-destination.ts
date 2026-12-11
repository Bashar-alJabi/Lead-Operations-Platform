import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { consumeDestinationChallenge,destinationLock,issueDestinationChallenge,
  type DestinationVerificationTransport } from '../notification-destination-verification.js';
import { isNotificationMailbox } from '../notification-email-dispatch.js';
import { currentPaymentSession } from '../payments/access.js';
import { HttpError,principalFromRequest } from '../security.js';

const route='/api/notification-email/destination';
const address={type:'string',minLength:3,maxLength:254} as const;
export const verificationCode={type:'string',pattern:'^[0-9]{6}$'} as const;
export const verificationLocale={type:'string',enum:['ar','en','fr']} as const;

export function registerNotificationEmailDestinationRoutes(app:FastifyInstance,db:Database,transport?:DestinationVerificationTransport) {
  app.get(route,async request=>{
    const actor=await principalFromRequest(request,db);
    return db.begin(async tx=>{
      if(!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'DESTINATION_ACCESS_REVOKED');
      const [row]=await tx`SELECT address,verified_at FROM notification_email_destination WHERE user_id=${actor.id}`;
      return { address:row?.address ?? null, verifiedAt:row?.verified_at ?? null };
    });
  });
  app.post<{Body:{address:string;locale:'ar'|'en'|'fr'}}>(route+'/verification',{
    config:{rateLimit:{max:20,timeWindow:'1 minute'}},
    schema:{body:{type:'object',additionalProperties:false,required:['address','locale'],properties:{address,locale:verificationLocale}}},
  },async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    const {address:email,locale}=request.body;
    if(!isNotificationMailbox(email))throw new HttpError(400,'INVALID_NOTIFICATION_EMAIL_ADDRESS');
    const result=await issueDestinationChallenge(db,actor,request,'EMAIL',locale,async()=>({channel:'EMAIL',address:email,version:null}),transport);
    return reply.code(202).send(result);
  });
  app.put<{Body:{address:string;code:string}}>(route,{
    schema:{body:{type:'object',additionalProperties:false,required:['address','code'],properties:{address,code:verificationCode}}},
  },async request=>{
    const actor=await principalFromRequest(request,db);
    const {address:email,code}=request.body;
    if(!isNotificationMailbox(email))throw new HttpError(400,'INVALID_NOTIFICATION_EMAIL_ADDRESS');
    const saved=await db.begin(async tx=>{
      await destinationLock(tx,actor.id,'EMAIL');
      const session=await currentPaymentSession(tx,actor,request);
      if(!session)throw new HttpError(403,'DESTINATION_ACCESS_REVOKED');
      if(!await consumeDestinationChallenge(tx,actor.id,session,{channel:'EMAIL',address:email,version:null},code))return null;
      const [row]=await tx`INSERT INTO notification_email_destination(user_id,address) VALUES(${actor.id},${email})
        ON CONFLICT(user_id) DO UPDATE SET address=excluded.address,verified_at=clock_timestamp()
        RETURNING address,verified_at AS "verifiedAt"`;
      return row;
    });
    if(!saved)throw new HttpError(409,'DESTINATION_VERIFICATION_CODE_INVALID');
    return saved;
  });
  app.delete(route,async (request,reply)=>{
    const actor=await principalFromRequest(request,db);
    await db.begin(async tx=>{
      await destinationLock(tx,actor.id,'EMAIL');
      if(!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'DESTINATION_ACCESS_REVOKED');
      await tx`UPDATE notification_destination_challenge SET consumed=true WHERE user_id=${actor.id} AND channel='EMAIL'`;
      await tx`DELETE FROM notification_email_destination WHERE user_id=${actor.id}`;
    });
    return reply.code(204).send();
  });
}
