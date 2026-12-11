import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type postgres from 'postgres';
import type { FastifyRequest } from 'fastify';
import { credentialKey, openSecret } from './credentials.js';
import { isIsolatedTestDatabase, type Database } from './db.js';
import { sendNotificationSmtp, type EmailSettings } from './identity-email.js';
import { metaWhatsAppSendAdapter, type SendTemplateInput } from './messaging/providers.js';
import { isNotificationMailbox } from './notification-email-dispatch.js';
import { currentPaymentSession } from './payments/access.js';
import { HttpError, type Principal } from './security.js';

type Channel = 'EMAIL' | 'WHATSAPP';
type Locale = 'ar' | 'en' | 'fr';
type Tx = postgres.TransactionSql;
type Target = { channel: Channel; address: string; version: number | null };
export type DestinationVerificationTransport = (input: {
  channel: Channel; address: string; code: string; locale: Locale;
}) => Promise<void>;
type Delivery = (code: string) => Promise<void>;

const localized = {
  ar: { subject: 'رمز التحقق من إشعاراتك', body: 'رمز التحقق الخاص بك. تنتهي صلاحيته بعد 10 دقائق:' },
  en: { subject: 'Verify your notification address', body: 'Your verification code expires in 10 minutes:' },
  fr: { subject: 'Vérifiez votre adresse de notification', body: 'Votre code de vérification expire dans 10 minutes :' },
};

function codeDigest(id: string, userId: string, target: Target, code: string) {
  return createHmac('sha256', credentialKey())
    .update(JSON.stringify(['notification-destination-v1',id,userId,target.channel,target.address,target.version,code])).digest();
}

export async function destinationLock(tx: Tx, userId: string, channel: Channel) {
  const key = channel==='WHATSAPP' ? 'staff-messaging:' : 'notification-email-destination:';
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${key+userId},0))`;
}

async function prepareDelivery(tx: Tx, db: Database, actor: Principal, target: Target, locale: Locale,
  transport?: DestinationVerificationTransport): Promise<Delivery> {
  if (transport) {
    if (!isIsolatedTestDatabase(db)) throw new HttpError(503,'DESTINATION_VERIFICATION_UNAVAILABLE');
    return code => transport({ channel: target.channel, address: target.address, code, locale });
  }
  if (target.channel==='EMAIL' && process.env.EMAIL_NOTIFICATION_SMTP_ENABLED==='1') {
    const [row] = await tx`SELECT c.id,c.config,s.ciphertext,s.nonce,s.auth_tag,s.key_version
      FROM notification_email_binding b JOIN branch br ON br.id=b.branch_id AND br.active
      JOIN integration_connection c ON c.id=b.connection_id AND c.organization_id=b.organization_id
      JOIN connection_secret s ON s.connection_id=c.id
      WHERE b.organization_id=${actor.organizationId} AND b.enabled AND c.status='CONNECTED'
        AND (b.branch_id=${actor.branchId} OR (${actor.role==='SUPER_ADMIN'} AND c.branch_id IS NULL))
      ORDER BY b.branch_id LIMIT 1`;
    const settings = row?.config as EmailSettings | undefined;
    if (row && settings && isNotificationMailbox(settings.fromAddress)) {
      const password = openSecret(row.id,{ciphertext:row.ciphertext,nonce:row.nonce,authTag:row.auth_tag,keyVersion:row.key_version});
      return code => sendNotificationSmtp(settings,password,{
        to:target.address,subject:localized[locale].subject,text:localized[locale].body+'\n'+code,
      });
    }
  }
  if (target.channel==='WHATSAPP' && process.env.STAFF_MESSAGING_TRANSPORT_ENABLED==='1') {
    const [row] = await tx`SELECT c.id,c.config,s.external_sender_id,t.name,t.language,secret.ciphertext,
        secret.nonce,secret.auth_tag,secret.key_version
      FROM staff_messaging_sender reserved JOIN messaging_sender s ON s.id=reserved.sender_id AND s.active AND NOT s.operator_enabled
        AND s.capabilities->'template'='true'::jsonb
      JOIN integration_connection c ON c.id=reserved.connection_id AND c.id=s.connection_id AND c.kind='MESSAGING'
        AND c.organization_id=reserved.organization_id AND c.branch_id=reserved.branch_id
        AND c.provider='META_WHATSAPP_CLOUD'
      JOIN provider_message_template t ON t.connection_id=c.id AND t.active AND t.status='APPROVED'
      JOIN connection_secret secret ON secret.connection_id=c.id
      WHERE reserved.branch_id=${actor.branchId} AND reserved.organization_id=${actor.organizationId}
        AND (c.status='CONNECTED' AND s.health IN ('HEALTHY','DEGRADED') OR
          c.status='WARNING' AND c.capabilities->'senderDiscovery'='true'::jsonb
            AND c.last_error_code='SEND_NOT_TESTED' AND s.health IN ('UNKNOWN','HEALTHY','DEGRADED'))
        AND GREATEST(COALESCE(c.cooldown_until,'-infinity'),COALESCE(s.cooldown_until,'-infinity'))<=clock_timestamp()
        AND t.name='staff_destination_verification' AND t.category='AUTHENTICATION'
        AND lower(split_part(replace(t.language,'-','_'),'_',1))=${locale}
        AND t.components @> '[{"type":"BUTTONS","buttons":[{"type":"OTP","otp_type":"COPY_CODE"}]}]'::jsonb
      ORDER BY c.id,s.id,t.id LIMIT 1`;
    if (row) {
      const credentials = JSON.parse(openSecret(row.id,{ciphertext:row.ciphertext,nonce:row.nonce,authTag:row.auth_tag,keyVersion:row.key_version}));
      const input: SendTemplateInput = { config:row.config, credentials, externalSenderId:row.external_sender_id,
        recipient:target.address, templateName:row.name, templateLanguage:row.language };
      return async code => { await metaWhatsAppSendAdapter.sendTemplate!({
        ...input,bodyParameters:[code],urlButton:{index:0,suffix:code},
      }); };
    }
  }
  throw new HttpError(503,'DESTINATION_VERIFICATION_UNAVAILABLE');
}

export async function issueDestinationChallenge(db: Database, actor: Principal, request: FastifyRequest,
  channel: Channel, locale: Locale, resolve: (tx: Tx) => Promise<Target>, transport?: DestinationVerificationTransport) {
  try { credentialKey(); }
  catch { throw new HttpError(503,'DESTINATION_VERIFICATION_UNAVAILABLE'); }
  const id = randomUUID();
  const code = String(randomInt(100000,1000000));
  const expiry = await db.begin(async tx => {
    const target = await resolve(tx);
    await destinationLock(tx,actor.id,channel);
    const session = await currentPaymentSession(tx,actor,request);
    if (!session) throw new HttpError(403,'DESTINATION_ACCESS_REVOKED');
    const [issued] = await tx`INSERT INTO notification_destination_challenge
      (user_id,channel,id,session_id,address_digest,destination_version,digest,issued_at,expires_at,window_started_at,sent_count)
      VALUES(${actor.id},${channel},${id},${session},${codeDigest(id,actor.id,target,'address')},${target.version},${codeDigest(id,actor.id,target,code)},
        statement_timestamp(),statement_timestamp()+interval '10 minutes',statement_timestamp(),1)
      ON CONFLICT(user_id,channel) DO UPDATE SET id=excluded.id,session_id=excluded.session_id,address_digest=excluded.address_digest,
        destination_version=excluded.destination_version,digest=excluded.digest,issued_at=excluded.issued_at,expires_at=excluded.expires_at,
        window_started_at=CASE WHEN notification_destination_challenge.window_started_at<=statement_timestamp()-interval '1 hour'
          THEN statement_timestamp() ELSE notification_destination_challenge.window_started_at END,
        sent_count=CASE WHEN notification_destination_challenge.window_started_at<=statement_timestamp()-interval '1 hour'
          THEN 1 ELSE notification_destination_challenge.sent_count+1 END,attempts=0,delivered=false,consumed=false
      WHERE notification_destination_challenge.issued_at<=statement_timestamp()-interval '60 seconds'
        AND (notification_destination_challenge.sent_count<5 OR notification_destination_challenge.window_started_at<=statement_timestamp()-interval '1 hour')
      RETURNING expires_at`;
    if (!issued) throw new HttpError(429,'DESTINATION_VERIFICATION_RATE_LIMITED');
    return issued.expires_at as Date;
  });
  const deliver = await db.begin(async tx => {
    const target = await resolve(tx);
    await destinationLock(tx,actor.id,channel);
    const session = await currentPaymentSession(tx,actor,request);
    if (!session) throw new HttpError(403,'DESTINATION_ACCESS_REVOKED');
    const [current] = await tx`SELECT 1 FROM notification_destination_challenge
      WHERE id=${id} AND user_id=${actor.id} AND session_id=${session} AND address_digest=${codeDigest(id,actor.id,target,'address')}
        AND destination_version IS NOT DISTINCT FROM ${target.version}::integer AND expires_at>statement_timestamp()
        AND NOT consumed`;
    if (!current) throw new HttpError(409,'DESTINATION_VERIFICATION_CHANGED');
    try { return await prepareDelivery(tx,db,actor,target,locale,transport); }
    catch { throw new HttpError(503,'DESTINATION_VERIFICATION_UNAVAILABLE'); }
  });
  try { await deliver(code); }
  catch { throw new HttpError(503,'DESTINATION_VERIFICATION_UNAVAILABLE'); }
  await db`UPDATE notification_destination_challenge SET delivered=true WHERE id=${id}`;
  return { expiresAt: expiry };
}

// The caller commits failed attempts before returning a client error.
export async function consumeDestinationChallenge(tx: Tx, userId: string, session: string, target: Target, code: string) {
  const [row] = await tx<{id:string;digest:Buffer}[]>`UPDATE notification_destination_challenge SET attempts=attempts+1
    WHERE user_id=${userId} AND channel=${target.channel} AND session_id=${session}
      AND destination_version IS NOT DISTINCT FROM ${target.version}::integer
      AND expires_at>statement_timestamp() AND delivered AND NOT consumed AND attempts<5 RETURNING id,digest`;
  if (!row || !timingSafeEqual(row.digest,codeDigest(row.id,userId,target,code))) return false;
  await tx`UPDATE notification_destination_challenge SET consumed=true WHERE id=${row.id}`;
  return true;
}
