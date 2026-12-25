import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Algorithm, hash, verify } from '@node-rs/argon2';
import type { FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import { isIsolatedTestDatabase, type Database } from './db.js';
import { sessionCookie } from './config.js';
import { rememberSession } from './client-address.js';
import { sha256 } from './hash.js';

export { sha256 };

export type Role = 'SUPER_ADMIN' | 'MANAGER' | 'AGENT';
export type Principal = { id: string; organizationId: string; branchId: string | null; role: Role; name: string; email: string; testFinancialVisibility?: true };

export class HttpError extends Error {
  /** `retryAfter` is a number of seconds, sent as the Retry-After header. */
  constructor(public statusCode: number, public code: string, message = code, public retryAfter?: number) { super(message); }
}

export function newToken(): string { return randomBytes(32).toString('base64url'); }
export function safeTokenEqual(left: string, right: string): boolean {
  const a = sha256(left);
  const b = sha256(right);
  return timingSafeEqual(a, b);
}

const passwordOptions = { algorithm: Algorithm.Argon2id, memoryCost: 65536, timeCost: 3, outputLen: 32, parallelism: 1 };
// Matches passwordOptions. The input was randomly generated and discarded.
const dummyLoginHash = '$argon2id$v=19$m=65536,t=3,p=1$RRGmGo75ZpvRdQ3ytSgf1g$voHlsoWEyDKFFELrHyOkBBTDLLdGqdTRjkSA+OUPsNo';
const passwordWorkLimit = 4;
const passwordQueueLimit = 16;
let passwordWorkInFlight = 0;
const passwordQueue: (() => void)[] = [];

async function runPasswordWork<T>(operation: () => Promise<T>): Promise<T> {
  // Each operation uses 64 MiB. Share admission across login, reset and other password operations.
  // A team signing in at the same minute waits a moment in a short line. Beyond it, refuse at once instead of piling up memory.
  if (passwordWorkInFlight >= passwordWorkLimit) {
    if (passwordQueue.length >= passwordQueueLimit) throw new HttpError(429, 'RATE_LIMITED', 'RATE_LIMITED', 5);
    await new Promise<void>((resolve) => { passwordQueue.push(resolve); });
  } else passwordWorkInFlight += 1;
  try { return await operation(); }
  finally {
    const next = passwordQueue.shift();
    if (next) next(); else passwordWorkInFlight -= 1;
  }
}

export async function passwordHash(password: string): Promise<string> {
  if (password.length < 12 || password.length > 256) throw new HttpError(400, 'PASSWORD_LENGTH');
  return runPasswordWork(() => hash(password, passwordOptions));
}
export async function passwordVerify(encoded: string, password: string): Promise<boolean> {
  return runPasswordWork(() => verify(encoded, password));
}
export async function verifyLoginPassword(encoded: string | null, password: string): Promise<boolean> {
  const matched = await passwordVerify(encoded ?? dummyLoginHash, password);
  return encoded !== null && matched;
}

export async function principalFromRequest(request: FastifyRequest, db: Database): Promise<Principal> {
  const token = request.cookies[sessionCookie];
  if (!token || token.length > 128) throw new HttpError(401, 'AUTH_REQUIRED');
  const rows = await db`
    SELECT u.id, u.organization_id, u.branch_id, u.role, u.name, u.email
    FROM user_session s JOIN user_account u ON u.id = s.user_id
    WHERE s.token_hash = ${sha256(token)} AND s.revoked_at IS NULL
      AND s.expires_at > now() AND u.active = true LIMIT 1`;
  const user = rows[0];
  if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
  rememberSession(token, user.id);
  return { id: user.id, organizationId: user.organization_id, branchId: user.branch_id,
    role: user.role, name: user.name, email: user.email,
    ...(isIsolatedTestDatabase(db) ? { testFinancialVisibility: true } : {}) };
}

export async function lockCurrentSession(tx: postgres.TransactionSql, actor: Principal, request: FastifyRequest): Promise<string | null> {
  const token = request.cookies[sessionCookie];
  if (!token || token.length > 128) return null;
  // Follow credential/scope writers: account, then session. Check wall-clock expiry after both locks.
  const [session] = await tx`WITH locked_actor AS MATERIALIZED (
    SELECT id FROM user_account WHERE id=${actor.id} AND active AND organization_id=${actor.organizationId}
      AND role=${actor.role} AND branch_id IS NOT DISTINCT FROM ${actor.branchId}::uuid FOR SHARE
  ), locked_session AS MATERIALIZED (
    SELECT ss.id,ss.expires_at FROM locked_actor u JOIN user_session ss ON ss.user_id=u.id
    WHERE ss.token_hash=${sha256(token)} AND ss.revoked_at IS NULL FOR SHARE OF ss
  ) SELECT id FROM locked_session WHERE expires_at>clock_timestamp()`;
  return session?.id ?? null;
}

export function requireRole(principal: Principal, ...roles: Role[]): void {
  if (!roles.includes(principal.role)) throw new HttpError(403, 'FORBIDDEN');
}
export function requireBranch(principal: Principal, branchId: string): void {
  if (principal.role !== 'SUPER_ADMIN' && principal.branchId !== branchId) throw new HttpError(403, 'FORBIDDEN');
}

export async function requireLead(db: Database | postgres.TransactionSql, principal: Principal, leadId: string, lock = false) {
  const rows = await db`
    SELECT l.id, l.branch_id, l.campaign_id, l.contact_id, l.assigned_agent_id, l.lifecycle, l.version,
      l.source_kind, l.needs_attention_reason, l.created_at, l.updated_at,
      c.name AS contact_name, c.phone, c.email
    FROM lead l LEFT JOIN contact c ON c.id = l.contact_id
    WHERE l.id = ${leadId} AND l.organization_id = ${principal.organizationId}
      AND (${principal.role === 'SUPER_ADMIN'} OR
        (${principal.role === 'MANAGER'} AND l.branch_id = ${principal.branchId}) OR
        (${principal.role === 'AGENT'} AND l.assigned_agent_id = ${principal.id} AND l.branch_id = ${principal.branchId}))
    LIMIT 1 ${lock ? db`FOR SHARE OF l` : db``}`;
  if (!rows[0]) throw new HttpError(404, 'LEAD_NOT_FOUND');
  return rows[0];
}
