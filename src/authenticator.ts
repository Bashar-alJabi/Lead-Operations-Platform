import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import type postgres from 'postgres';
import {openOpaque,sealOpaque} from './credentials.js';
import {HttpError,newToken,sha256} from './security.js';

type Tx=postgres.TransactionSql;
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
type SecretRow={ciphertext:Buffer;nonce:Buffer;auth_tag:Buffer;key_version:number;confirmed_at:Date|null;last_step:number|null};
const context=(userId:string)=>`user-authenticator:${userId}`;
export const authenticatorCodeSchema={type:'string',minLength:1,maxLength:40} as const;

export function encodeAuthenticatorSecret(value:Buffer) {
  let bits=0, pending=0, encoded='';
  for(const byte of value){
    pending=(pending<<8)|byte;
    bits+=8;
    while(bits>=5){bits-=5;encoded+=alphabet[(pending>>bits)&31];}
    pending&=(1<<bits)-1;
  }
  if(bits)encoded+=alphabet[(pending<<(5-bits))&31];
  return encoded;
}

export function matchAuthenticatorCode(secret:Buffer,code:string,time:number,lastStep:number|null):number|null {
  if(!/^\d{6}$/.test(code))return null;
  const step=Math.floor(time/30_000);
  const counter=Buffer.alloc(8),candidate=Buffer.from(code);
  for(const considered of [step,step-1,step+1]){
    if(considered<= (lastStep??-1))continue;
    counter.writeBigUInt64BE(BigInt(considered));
    const mac=createHmac('sha1',secret).update(counter).digest();
    const offset=mac[mac.length-1]!&15;
    const expected=String((mac.readUInt32BE(offset)&0x7fff_ffff)%1_000_000).padStart(6,'0');
    if(timingSafeEqual(candidate,Buffer.from(expected)))return considered;
  }
  return null;
}

function openAuthenticator(userId:string,factor:SecretRow) {
  return Buffer.from(openOpaque(context(userId),{
    ciphertext:factor.ciphertext,nonce:factor.nonce,authTag:factor.auth_tag,keyVersion:factor.key_version,
  }),'base64');
}

// All factor state changes and login verification serialize on the user_account row first.
export async function beginAuthenticator(tx:Tx,userId:string,sessionId:string|null) {
  const bytes=randomBytes(20);
  const secret=sealOpaque(context(userId),bytes.toString('base64'));
  const [pending]=await tx`INSERT INTO user_authenticator(user_id,ciphertext,nonce,auth_tag,key_version,setup_session_id,setup_expires_at)
    VALUES(${userId},${secret.ciphertext},${secret.nonce},${secret.authTag},${secret.keyVersion},${sessionId},clock_timestamp()+interval '10 minutes')
    ON CONFLICT(user_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,nonce=EXCLUDED.nonce,auth_tag=EXCLUDED.auth_tag,
      key_version=EXCLUDED.key_version,setup_session_id=EXCLUDED.setup_session_id,setup_expires_at=EXCLUDED.setup_expires_at
    WHERE user_authenticator.confirmed_at IS NULL RETURNING user_id`;
  if(!pending)throw new HttpError(409,'AUTHENTICATOR_ALREADY_ENABLED');
  return {secret:encodeAuthenticatorSecret(bytes)};
}

export async function confirmAuthenticator(tx:Tx,userId:string,sessionId:string|null,code:string) {
  const [pending]=await tx<SecretRow[]>`SELECT * FROM user_authenticator WHERE user_id=${userId} AND confirmed_at IS NULL
    AND setup_session_id IS NOT DISTINCT FROM ${sessionId}::uuid AND setup_expires_at>clock_timestamp() FOR UPDATE`;
  if(!pending)throw new HttpError(409,'AUTHENTICATOR_SETUP_EXPIRED');
  const step=matchAuthenticatorCode(openAuthenticator(userId,pending),code,Date.now(),null);
  if(step===null)throw new HttpError(401,'INVALID_AUTHENTICATOR_CODE');
  await tx`UPDATE user_authenticator SET confirmed_at=clock_timestamp(),last_step=${step},
    setup_session_id=NULL,setup_expires_at=NULL WHERE user_id=${userId}`;
  const codes=Array.from({length:10},()=>encodeAuthenticatorSecret(randomBytes(12)));
  const stored=codes.map(code=>({user_id:userId,code_hash:sha256(code)}));
  await tx`INSERT INTO user_authenticator_recovery ${tx(stored,'user_id','code_hash')}`;
  await tx`DELETE FROM user_authenticator_setup_grant WHERE user_id=${userId}`;
  await tx`UPDATE user_session SET revoked_at=clock_timestamp() WHERE user_id=${userId} AND revoked_at IS NULL
    AND id IS DISTINCT FROM ${sessionId}::uuid`;
  return {recoveryCodes:codes.map(code=>code.match(/.{1,5}/g)!.join('-'))};
}

export async function authenticatorRequired(tx:Tx,organizationId:string,role:string) {
  return (await tx`SELECT 1 FROM organization_authenticator_policy WHERE organization_id=${organizationId} AND role=${role}`).length>0;
}

export async function verifyAuthenticator(tx:Tx,userId:string,code:string|undefined,required:boolean) {
  const [factor]=await tx<SecretRow[]>`SELECT * FROM user_authenticator WHERE user_id=${userId} AND confirmed_at IS NOT NULL FOR UPDATE`;
  if(!factor){
    if(required)throw new HttpError(409,'AUTHENTICATOR_SETUP_REQUIRED');
    return false;
  }
  if(!code)throw new HttpError(409,'AUTHENTICATOR_REQUIRED');
  const normalized=code.trim().toUpperCase().replaceAll('-','');
  if(/^[A-Z2-7]{20}$/.test(normalized)){
    const [recovery]=await tx`UPDATE user_authenticator_recovery SET used_at=clock_timestamp()
      WHERE user_id=${userId} AND code_hash=${sha256(normalized)} AND used_at IS NULL RETURNING user_id`;
    if(recovery)return true;
  }
  const step=matchAuthenticatorCode(openAuthenticator(userId,factor),normalized,Date.now(),factor.last_step);
  if(step===null)throw new HttpError(401,'INVALID_AUTHENTICATOR_CODE');
  await tx`UPDATE user_authenticator SET last_step=${step} WHERE user_id=${userId}`;
  return false;
}

// Only called after consumption of the existing invitation or password-reset proof.
export async function issueAuthenticatorGrant(tx:Tx,userId:string,organizationId:string,role:string) {
  if(!await authenticatorRequired(tx,organizationId,role))return {};
  if((await tx`SELECT 1 FROM user_authenticator WHERE user_id=${userId} AND confirmed_at IS NOT NULL`).length)return {};
  await tx`DELETE FROM user_authenticator WHERE user_id=${userId} AND confirmed_at IS NULL`;
  const setupGrant=newToken();
  await tx`INSERT INTO user_authenticator_setup_grant(user_id,grant_hash,expires_at)
    VALUES(${userId},${sha256(setupGrant)},clock_timestamp()+interval '10 minutes')
    ON CONFLICT(user_id) DO UPDATE SET grant_hash=EXCLUDED.grant_hash,expires_at=EXCLUDED.expires_at`;
  return {setupGrant};
}
