import type postgres from 'postgres';
import type { FastifyRequest } from 'fastify';
import type { Database } from './db.js';
import { decideLeadRouting } from './routing.js';
import { HttpError, lockCurrentSession, type Principal } from './security.js';

export type WorkPlan = { strategy: 'REVIEW' | 'ROUTING' | 'TARGET'; targetId?: string; reason: string; scopeVersion: number };
type Account = { id: string; role: Principal['role']; branch_id: string | null; active: boolean; scope_version: number };

function authorizedTarget(target: Account | undefined, actor: Principal) {
  if (!target) throw new HttpError(404, 'USER_NOT_FOUND');
  if (actor.role === 'MANAGER' && (target.role !== 'AGENT' || target.branch_id !== actor.branchId))
    throw new HttpError(403, 'FORBIDDEN');
  return target;
}

async function readAccount(tx: postgres.TransactionSql, id: string, actor: Principal) {
  const [target] = await tx<Account[]>`SELECT id,role,branch_id,active,operational_scope_version AS scope_version
    FROM user_account WHERE id=${id} AND organization_id=${actor.organizationId}`;
  return authorizedTarget(target, actor);
}

export async function previewStaffDeactivation(db: Database, actor: Principal, request: FastifyRequest, id: string, after: string | null) {
  return db.begin(async tx => {
    const scope = await readAccount(tx, id, actor);
    const [target] = await tx<Account[]>`SELECT id,role,branch_id,active,operational_scope_version AS scope_version
      FROM user_account WHERE id=${id} AND organization_id=${actor.organizationId} FOR SHARE`;
    authorizedTarget(target, actor);
    if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'STAFF_SCOPE_ACCESS_REVOKED');
    if (scope.scope_version !== target!.scope_version || target!.role !== 'AGENT' || id === actor.id)
      throw new HttpError(409, 'STAFF_DEACTIVATION_SCOPE_CHANGED');
    const [counts] = await tx`SELECT count(*) FILTER(WHERE owned)::int AS leads,
      COALESCE(sum(followups),0)::int AS followups,COALESCE(sum(conversations),0)::int AS conversations
      FROM staff_active_work(${id})`;
    const agents = await tx`SELECT u.id,u.name FROM user_account u
      WHERE u.active AND u.credential_state='READY' AND u.role='AGENT' AND u.organization_id=${actor.organizationId}
        AND u.branch_id=${target!.branch_id} AND u.id<>${id}
        AND (${after}::uuid IS NULL OR u.id>${after}::uuid)
        AND EXISTS(SELECT 1 FROM campaign_agent ca JOIN staff_active_work(${id}) w ON w.owned
          JOIN lead l ON l.id=w.lead_id AND l.campaign_id=ca.campaign_id
          WHERE ca.agent_id=u.id AND ca.active AND l.branch_id=u.branch_id)
      ORDER BY u.id LIMIT 51`;
    return { scopeVersion: target!.scope_version, counts: counts!, agents: agents.slice(0, 50),
      nextAfter: agents.length > 50 ? agents[49]!.id : null };
  });
}

async function releaseOtherWork(tx: postgres.TransactionSql, leads: string[], target: Account, actor: Principal) {
  if (!leads.length) return;
  await tx`WITH moved AS (
    UPDATE follow_up SET owner_user_id=NULL,version=version+1,updated_at=now()
     WHERE lead_id IN ${tx(leads)} AND owner_user_id=${target.id} AND status='OPEN' RETURNING id,lead_id
  ), history AS (
    INSERT INTO follow_up_history(follow_up_id,actor_user_id,event_type,detail)
     SELECT id,${actor.id},'OWNER_CHANGED_BY_REASSIGNMENT',jsonb_build_object('from',${target.id}::uuid,'to',NULL,'reason','STAFF_DEACTIVATED')
     FROM moved
  ), reviewed AS (
    UPDATE conversation SET controller_type='NONE',controller_user_id=NULL,state='WAITING_FOR_HUMAN',
      needs_attention_reason=COALESCE(needs_attention_reason,'NO_HUMAN_CONTROLLER'),version=version+1
     WHERE lead_id IN ${tx(leads)} AND archived_transfer_version IS NULL AND state='HUMAN_ACTIVE'
       AND controller_user_id=${target.id} RETURNING id,lead_id
  ), handoff AS (
    INSERT INTO conversation_handoff(conversation_id,from_controller,from_user_id,to_controller,reason,requested_by)
     SELECT id,'HUMAN',${target.id},'NONE','STAFF_DEACTIVATED',${actor.id} FROM reviewed
  )
  UPDATE lead SET needs_attention_reason='REVIEW_REQUIRED',version=version+1,updated_at=now()
   WHERE id IN (SELECT lead_id FROM moved UNION SELECT lead_id FROM reviewed)
     AND lifecycle='OPEN' AND needs_attention_reason IS NULL`;
}

async function applyStatus(db: Database, actor: Principal, request: FastifyRequest, id: string, active: boolean, plan?: WorkPlan) {
  return db.begin(async tx => {
    const initial = await readAccount(tx, id, actor);
    if (actor.id === id && !active) throw new HttpError(409, 'CANNOT_DISABLE_SELF');
    const offboarding = !active && initial.role !== 'SUPER_ADMIN';
    if (plan && (active || initial.role !== 'AGENT')) throw new HttpError(400, 'STAFF_DEACTIVATION_PLAN_INVALID');
    const strategy = plan?.strategy ?? 'REVIEW', reason = plan?.reason.trim() ?? 'Account disabled';
    if (reason.length < 3 || (strategy === 'TARGET') !== Boolean(plan?.targetId) || plan?.targetId === id)
      throw new HttpError(400, 'STAFF_DEACTIVATION_PLAN_INVALID');

    // Serialize with intake/automatic routing and acquire Lead locks before the authority locks.
    const [branch] = offboarding ? await tx`SELECT id,active,timezone FROM branch
      WHERE organization_id=${actor.organizationId} AND id=${initial.branch_id} FOR NO KEY UPDATE` : [];
    const work = offboarding ? await tx`SELECT l.id,l.version,l.lifecycle,l.assigned_agent_id,l.campaign_id
      FROM lead l JOIN staff_active_work(${id}) w ON w.lead_id=l.id
      WHERE l.organization_id=${actor.organizationId} AND l.branch_id=${initial.branch_id}
      ORDER BY l.id FOR UPDATE OF l` : [];
    const accounts = await tx<Account[]>`SELECT id,role,branch_id,active,operational_scope_version AS scope_version
      FROM user_account WHERE id IN ${tx([...new Set([actor.id,id,...(plan?.targetId ? [plan.targetId] : [])])])}
        AND organization_id=${actor.organizationId} ORDER BY id FOR NO KEY UPDATE`;
    const target = authorizedTarget(accounts.find(account => account.id === id), actor);
    if (initial.scope_version !== target.scope_version || (plan && plan.scopeVersion !== target.scope_version))
      throw new HttpError(409, 'STAFF_DEACTIVATION_SCOPE_CHANGED');
    let session = await lockCurrentSession(tx, actor, request);
    if (!session) throw new HttpError(403, 'STAFF_SCOPE_ACCESS_REVOKED');
    if (plan?.targetId && !accounts.some(account => account.id === plan.targetId && account.active
      && account.role === 'AGENT' && account.branch_id === target.branch_id))
      throw new HttpError(409, 'STAFF_DEACTIVATION_TARGET_INELIGIBLE');

    let reassigned = 0, review = 0;
    if (offboarding) {
      for (const lead of work) {
        if (lead.lifecycle !== 'OPEN' || lead.assigned_agent_id !== target.id) continue;
        const [campaign] = await tx`SELECT status,routing_method FROM campaign WHERE id=${lead.campaign_id}`;
        const decision = strategy !== 'REVIEW' && branch?.active && campaign?.status === 'ACTIVE'
          ? await decideLeadRouting(tx, lead.campaign_id, branch.id, campaign.routing_method, branch.timezone, id, plan?.targetId)
          : { agentId: null, reason: 'MANAGEMENT_REVIEW' };
        await tx`SELECT apply_human_lead_assignment(${lead.id},${lead.version},${decision.agentId},${actor.id},${session},
          ${'STAFF_DEACTIVATED ' + decision.reason + ': ' + reason})`;
        if (decision.agentId) reassigned++;
        else review++;
      }
      await releaseOtherWork(tx, work.map(row => row.id), target, actor);
      // A writer that completed before the account lock may have touched a different Lead.
      const [remaining] = await tx`SELECT 1 FROM staff_active_work(${id}) LIMIT 1`;
      if (remaining) throw new HttpError(409, 'STAFF_WORKLOAD_CHANGED');
    }
    session = await lockCurrentSession(tx, actor, request);
    if (!session) throw new HttpError(403, 'STAFF_SCOPE_ACCESS_REVOKED');
    if (target.active !== active || offboarding && work.length) {
      await tx`UPDATE user_account SET active=${active},updated_at=now() WHERE id=${id}`;
      if (!active) await tx`UPDATE user_session SET revoked_at=clock_timestamp() WHERE user_id=${id} AND revoked_at IS NULL`;
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${target.branch_id},${actor.id},${active ? 'USER_ACTIVATED' : 'USER_DISABLED'},'USER',${id},
          ${tx.json(active ? {} : { strategy, reason, targetId: plan?.targetId ?? null, reassigned, review })})`;
    }
    return { ok: true, reassigned, review };
  });
}

export async function changeStaffStatus(db: Database, actor: Principal, request: FastifyRequest, id: string, active: boolean, plan?: WorkPlan) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await applyStatus(db, actor, request, id, active, plan);
    } catch (failure) {
      const code = failure instanceof Error && 'code' in failure ? failure.code : undefined;
      if (code === 'P0001' && (failure as Error).message === 'LEAD_ASSIGNMENT_ACCESS_REVOKED')
        throw new HttpError(403, 'STAFF_SCOPE_ACCESS_REVOKED');
      if (attempt >= 3 || !(code === '40P01' || failure instanceof HttpError && failure.message === 'STAFF_WORKLOAD_CHANGED'))
        throw failure;
    }
  }
}
