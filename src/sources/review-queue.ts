import type { Database } from '../db.js';
import type { Principal } from '../security.js';

/** Requests from a connected form that this person may review. A Form grant alone never grants all submissions of an Organization connection. */
export function sourceReviewScope(db: Database, actor: Principal) {
  return db`c.organization_id=${actor.organizationId} AND s.organization_id=c.organization_id
    AND ((c.kind='META' AND c.provider='META_LEAD_ADS' AND s.source_kind='META')
      OR (c.kind='GENERIC_SOURCE' AND c.provider='SIGNED_WEBHOOK' AND s.source_kind='GENERIC_SOURCE' AND s.branch_id=c.branch_id))
    AND (${actor.role === 'SUPER_ADMIN'} OR c.branch_id=${actor.branchId} OR (c.branch_id IS NULL AND p.branch_id=${actor.branchId}
      AND EXISTS (SELECT 1 FROM source_resource_access a WHERE a.resource_id=p.resource_id AND a.branch_id=${actor.branchId} AND a.active)))`;
}

/** Customers added by hand whose identity a person must decide. */
export function manualReviewScope(db: Database, actor: Principal) {
  return db`s.organization_id = ${actor.organizationId} AND s.source_kind='MANUAL' AND s.state = 'NEEDS_ATTENTION'
    AND s.failure_code IN ('CONTACT_AMBIGUOUS','CONTACT_SCOPE_REVIEW') AND (${actor.role === 'SUPER_ADMIN'} OR s.branch_id = ${actor.branchId})`;
}

export interface RequestReview { campaignId: string | null; connectionId: string | null; name: string | null; waiting: string; waitingSince: Date }

/**
 * Requests that became no lead because somebody must decide first. Those held by a stopped campaign are left out: they wait
 * on purpose, they were announced once, and they come back here when the campaign runs again.
 */
export async function requestReviews(db: Database, actor: Principal, limit: number): Promise<RequestReview[]> {
  return db<RequestReview[]>`SELECT * FROM (
    SELECT p.campaign_id AS "campaignId",CASE WHEN p.campaign_id IS NULL THEN c.id END AS "connectionId",COALESCE(k.name,c.name) AS name,
      count(*)::text AS waiting,min(s.created_at) AS "waitingSince"
    FROM source_submission s JOIN source_processing p ON p.submission_id=s.id JOIN integration_connection c ON c.id=p.connection_id
    LEFT JOIN campaign k ON k.id=p.campaign_id
    WHERE ${sourceReviewScope(db, actor)} AND s.state='NEEDS_ATTENTION' AND p.state='NEEDS_ATTENTION' AND s.lead_id IS NULL
      AND NOT (p.error_code='SOURCE_CAMPAIGN_INACTIVE' AND k.status IS DISTINCT FROM 'ACTIVE')
    GROUP BY 1,2,3
    UNION ALL
    SELECT NULL,NULL,NULL,count(*)::text,min(s.created_at) FROM source_submission s WHERE ${manualReviewScope(db, actor)} HAVING count(*)>0
  ) waiting ORDER BY "waitingSince" LIMIT ${limit}`;
}
