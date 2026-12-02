import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import type postgres from 'postgres';
import type { Database } from './db.js';
import { openOpaque, openSecret, sealOpaque, type SealedSecret } from './credentials.js';
import { newToken, sha256 } from './security.js';
import { requireIsolatedSmtpTestAdapter, resolveSmtpDestination } from './smtp-destination.js';

export type EmailSettings = { host: string; port: number; secure: boolean; username: string; fromAddress: string };
export type IdentityEmailAdapter = {
  verify(settings: EmailSettings, password: string): Promise<void>;
  send(settings: EmailSettings, password: string, message: { to: string; subject: string; text: string }): Promise<void>;
};

async function transport(settings: EmailSettings, password: string) {
  const { address, hostname } = await resolveSmtpDestination(settings);
  return nodemailer.createTransport({
    host: address, port: settings.port, secure: settings.secure, requireTLS: !settings.secure,
    auth: { user: settings.username, pass: password },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    tls: { servername: hostname, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    disableFileAccess: true, disableUrlAccess: true,
  });
}

export type NotificationSmtpSend = (
  settings: EmailSettings,
  password: string,
  message: { to: string; subject: string; text: string },
) => Promise<void>;

export const sendNotificationSmtp: NotificationSmtpSend = async (settings, password, message) => {
  await sendToOneMailbox(await transport(settings, password), settings, message);
};

async function sendToOneMailbox(smtp: Awaited<ReturnType<typeof transport>>,settings:EmailSettings,
  message:Parameters<NotificationSmtpSend>[2]) {
  const info = await smtp.sendMail({
    from: { name: '', address: settings.fromAddress },
    to: { name: '', address: message.to },
    envelope: { from: settings.fromAddress, to: [message.to] },
    subject: message.subject,
    text: message.text,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  if (info.accepted?.length !== 1 || info.accepted[0] !== message.to || info.rejected?.length) {
    throw new Error('SMTP acceptance could not be established');
  }
}

export const smtpEmailAdapter: IdentityEmailAdapter = {
  async verify(settings, password) { await (await transport(settings, password)).verify(); },
  send: sendNotificationSmtp,
};

export type IdentityPurpose = 'INVITATION' | 'RESET';

export async function identityEmailConnection(db: Database | postgres.TransactionSql, organizationId: string) {
  const rows = await db`SELECT c.id, c.name, c.status, c.version, c.config, s.ciphertext, s.nonce, s.auth_tag, s.key_version
    FROM identity_email_connection i JOIN integration_connection c ON c.id = i.connection_id
    LEFT JOIN connection_secret s ON s.connection_id = c.id
    WHERE i.organization_id = ${organizationId} AND c.organization_id = ${organizationId} AND c.kind = 'EMAIL' LIMIT 1`;
  return rows[0] ?? null;
}

export async function enqueueIdentityEmail(tx: postgres.TransactionSql, input: {
  userId: string; recipient: string; purpose: IdentityPurpose; connectionId: string;
}): Promise<void> {
  const token = newToken();
  const tokenRows = await tx`INSERT INTO credential_token (user_id, token_hash, purpose, expires_at)
    VALUES (${input.userId}, ${sha256(token)}, ${input.purpose}, now() + ${input.purpose === 'INVITATION' ? '48 hours' : '30 minutes'}::interval)
    RETURNING id`;
  const tokenId = String(tokenRows[0]!.id);
  const jobId = randomUUID();
  const sealed = sealOpaque(`identity-email:${jobId}`, token);
  const payload = {
    tokenId, userId: input.userId, connectionId: input.connectionId, recipient: input.recipient,
    purpose: input.purpose, ciphertext: sealed.ciphertext.toString('base64'),
    nonce: sealed.nonce.toString('base64'), authTag: sealed.authTag.toString('base64'), keyVersion: sealed.keyVersion,
  };
  await tx`INSERT INTO background_job (id, queue, kind, payload, idempotency_key)
    VALUES (${jobId}, 'identity_email', ${input.purpose}, ${tx.json(payload)}, ${`identity-token:${tokenId}`})`;
}

type IdentityJobPayload = {
  tokenId: string; userId: string; connectionId: string; recipient: string; purpose: IdentityPurpose;
  ciphertext: string; nonce: string; authTag: string; keyVersion: number;
};

type Claim={id:string;attemptId:string;payload:IdentityJobPayload};
type CurrentConnection=SealedSecret&{version:number;config:EmailSettings};
type Counts={attempts:number;max_attempts:number};
type Outcome='ACCEPTED'|'FAILED'|'UNKNOWN'|'SUPPRESSED';

async function claimIdentityJob(db:Database):Promise<Claim|boolean>{
 return db.begin(async tx=>{
  const [row]=await tx`SELECT id,payload,status,attempts,max_attempts FROM background_job
   WHERE queue='identity_email' AND (status='QUEUED' AND run_after<=clock_timestamp()
    OR status='RUNNING' AND (locked_until IS NULL OR locked_until<=clock_timestamp()))
   ORDER BY (status='RUNNING') DESC,run_after,created_at FOR UPDATE SKIP LOCKED LIMIT 1`;
  if(!row)return false;
  if(row.status==='RUNNING'){
   const [attempt]=await tx`SELECT id,state FROM identity_email_attempt WHERE job_id=${row.id} AND completed_at IS NULL`;
   const neverDispatched=attempt?.state==='CLAIMED';
   const code=neverDispatched?'EMAIL_DELIVERY_CLAIM_EXPIRED':'EMAIL_DELIVERY_UNKNOWN';
   if(attempt)await tx`UPDATE identity_email_attempt SET state=${neverDispatched?'ABANDONED':'UNKNOWN'},
     completed_at=clock_timestamp(),error_code=${code} WHERE id=${attempt.id}`;
   await tx`UPDATE background_job SET status=${neverDispatched&&row.attempts<row.max_attempts?'QUEUED':'DEAD'},
     locked_until=NULL,last_error_code=${code},run_after=clock_timestamp(),updated_at=clock_timestamp() WHERE id=${row.id}`;
   return true;
  }
  const [attempt]=await tx`WITH claim AS (
   UPDATE background_job SET status='RUNNING',attempts=attempts+1,
    locked_until=clock_timestamp()+interval '60 seconds',updated_at=clock_timestamp()
   WHERE id=${row.id} RETURNING id,locked_until
  ) INSERT INTO identity_email_attempt(job_id,lease_until) SELECT id,locked_until FROM claim RETURNING id`;
  return {id:row.id as string,attemptId:attempt!.id as string,payload:row.payload as IdentityJobPayload};
 });
}

async function lockIdentityJob(tx:postgres.TransactionSql,claim:Claim,state:'CLAIMED'|'DISPATCHING'){
 const [row]=await tx`SELECT j.attempts,j.max_attempts FROM background_job j JOIN identity_email_attempt a ON a.job_id=j.id
   WHERE j.id=${claim.id} AND j.status='RUNNING' AND j.locked_until>clock_timestamp() AND a.lease_until>clock_timestamp()
    AND a.id=${claim.attemptId} AND a.state=${state} FOR UPDATE OF j,a`;
 return row as Counts|undefined;
}

async function finishIdentityAttempt(tx:postgres.TransactionSql,claim:Claim,job:Counts,outcome:Outcome,code:string|null){
 await tx`UPDATE identity_email_attempt SET state=${outcome},error_code=${code},completed_at=clock_timestamp() WHERE id=${claim.attemptId}`;
 const state=outcome==='ACCEPTED'||outcome==='SUPPRESSED'&&code!=='TOKEN_EXPIRED'?'SUCCEEDED':
  outcome==='FAILED'&&job.attempts<job.max_attempts?'QUEUED':'DEAD';
 const delay=Math.min(3600,30*2**Math.min(job.attempts,7));
 await tx`UPDATE background_job SET status=${state},locked_until=NULL,last_error_code=${code},updated_at=clock_timestamp(),
   run_after=clock_timestamp()+${state==='QUEUED'?delay:0}*interval '1 second' WHERE id=${claim.id}`;
}

async function identityAdmission(tx:postgres.TransactionSql,claim:Claim,version?:number):Promise<CurrentConnection|null>{
 await tx`SET LOCAL lock_timeout='750ms'`;
 const p=claim.payload;
 const [connection]=await tx`SELECT c.version,c.config,s.ciphertext,s.nonce,s.auth_tag AS "authTag",s.key_version AS "keyVersion"
  FROM integration_connection c JOIN identity_email_connection i ON i.connection_id=c.id AND i.organization_id=c.organization_id
  JOIN connection_secret s ON s.connection_id=c.id JOIN user_account u ON u.organization_id=c.organization_id AND u.id=${p.userId}
  WHERE c.id=${p.connectionId} AND c.kind='EMAIL' AND c.provider='SMTP' AND c.status IN ('CONNECTED','WARNING') FOR SHARE OF c,i,s`;
 const job=await lockIdentityJob(tx,claim,'CLAIMED');
 if(!job)return null;
 const [user]=await tx`SELECT email,active,credential_state FROM user_account WHERE id=${p.userId} FOR SHARE`;
 const [token]=await tx`SELECT used_at,expires_at<=clock_timestamp() AS expired FROM credential_token
  WHERE id=${p.tokenId} AND user_id=${p.userId} AND purpose=${p.purpose} FOR SHARE`;
 const changed=!user?.active||user.email!==p.recipient||!token||token.used_at||
  user.credential_state!==(p.purpose==='INVITATION'?'INVITED':'READY');
 if(changed||token?.expired){
  await finishIdentityAttempt(tx,claim,job,'SUPPRESSED',changed?'TOKEN_SUPERSEDED':'TOKEN_EXPIRED');
  return null;
 }
 if(!connection || version!==undefined&&connection.version!==version){
  await finishIdentityAttempt(tx,claim,job,'FAILED','EMAIL_CONNECTION_UNAVAILABLE');
  return null;
 }
 if(version!==undefined)await tx`UPDATE identity_email_attempt SET state='DISPATCHING',connection_version=${version}
   WHERE id=${claim.attemptId}`;
 return connection as CurrentConnection;
}

function identityMessage(claim:Claim,connection:CurrentConnection){
 const {payload:p}=claim;
 const sealed:SealedSecret={ciphertext:Buffer.from(p.ciphertext,'base64'),nonce:Buffer.from(p.nonce,'base64'),
  authTag:Buffer.from(p.authTag,'base64'),keyVersion:p.keyVersion};
 const token=openOpaque(`identity-email:${claim.id}`,sealed);
 const password=openSecret(p.connectionId,connection);
 const origin=process.env.APP_ORIGIN;
 if(!origin)throw new Error('APP_ORIGIN is required');
 const url=new URL('/',origin),invitation=p.purpose==='INVITATION';
 url.hash=new URLSearchParams({[invitation?'invite':'reset']:token}).toString();
 const subject=invitation?'Your Lead Operations invitation':'Reset your Lead Operations password';
 const text=invitation
  ? `You were invited to Lead Operations. Set your password within 48 hours: ${url}\n\nدعوة إلى منصة إدارة العملاء. أنشئ كلمة المرور خلال 48 ساعة.`
  : `Reset your Lead Operations password within 30 minutes: ${url}\n\nرابط استعادة كلمة المرور صالح لمدة 30 دقيقة.`;
 return {settings:connection.config,password,message:{to:p.recipient,subject,text}};
}

export function knownSmtpRejection(error:unknown):boolean{
 if(!error||typeof error!=='object')return false;
 const {command,responseCode}=error as {command?:unknown;responseCode?:unknown};
 // A socket error may be tagged CONN even after DATA. Require an explicit SMTP negative reply.
 return typeof responseCode==='number'&&responseCode>=400&&responseCode<=599&&typeof command==='string'
  &&/^(?:CONN|EHLO|HELO|STARTTLS|AUTH(?: [A-Z0-9_-]+)?|MAIL FROM|RCPT TO|DATA)$/.test(command);
}

async function recordIdentityOutcome(db:Database,claim:Claim,phase:'CLAIMED'|'DISPATCHING',
 outcome:Outcome,code:string|null,version?:number){
 await db.begin(async tx=>{
  await tx`SET LOCAL lock_timeout='750ms'`;
  if(version!==undefined)await tx`SELECT id FROM integration_connection WHERE id=${claim.payload.connectionId} FOR UPDATE`;
  const job=await lockIdentityJob(tx,claim,phase);
  if(!job)return;
  await finishIdentityAttempt(tx,claim,job,outcome,code);
  if(version===undefined)return;
  await tx`UPDATE integration_connection SET
    last_success_at=CASE WHEN ${outcome}='ACCEPTED' THEN clock_timestamp() ELSE last_success_at END,
    last_failure_at=CASE WHEN ${outcome}<>'ACCEPTED' THEN clock_timestamp() ELSE last_failure_at END,
    last_error_code=${code},status=CASE WHEN ${outcome}<>'ACCEPTED' AND status='CONNECTED' THEN 'WARNING' ELSE status END
    WHERE id=${claim.payload.connectionId} AND version=${version} AND status IN ('CONNECTED','WARNING')`;
 });
}

export async function processOneIdentityEmailJob(db:Database,adapter:IdentityEmailAdapter=smtpEmailAdapter):Promise<boolean>{
 if(adapter!==smtpEmailAdapter)await requireIsolatedSmtpTestAdapter(db);
 const job=await claimIdentityJob(db);
 if(typeof job==='boolean')return job;
 const prepared=await db.begin(tx=>identityAdmission(tx,job));
 if(!prepared)return true;
 let submit:()=>Promise<void>;
 try{
  const {settings,password,message}=identityMessage(job,prepared);
  // DNS preflight does not create an SMTP connection. Recheck the version and token after it.
  if(adapter===smtpEmailAdapter){
   const smtp=await transport(settings,password);
   submit=()=>sendToOneMailbox(smtp,settings,message);
  }else{
   submit=()=>adapter.send(settings,password,message);
  }
 }catch{
  await recordIdentityOutcome(db,job,'CLAIMED','FAILED','EMAIL_DELIVERY_FAILED',prepared.version);
  return true;
 }
 if(!await db.begin(tx=>identityAdmission(tx,job,prepared.version)))return true;
 let outcome:'ACCEPTED'|'FAILED'|'UNKNOWN';
 try{await submit();outcome='ACCEPTED';}
 catch(error){outcome=knownSmtpRejection(error)?'FAILED':'UNKNOWN';}
 const code=outcome==='ACCEPTED'?null:outcome==='FAILED'?'EMAIL_DELIVERY_FAILED':'EMAIL_DELIVERY_UNKNOWN';
 // Persistence errors cannot turn an already dispatched attempt into a retryable failure.
 await recordIdentityOutcome(db,job,'DISPATCHING',outcome,code,prepared.version);
 return true;
}
