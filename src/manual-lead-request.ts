import type postgres from 'postgres';
import { HttpError, type Principal } from './security.js';

type Outcome = {id:string} | {reviewId:string};

export async function manualLeadRequest(tx:postgres.TransactionSql, actor:Principal,
  input:{requestId?:string;branchId:string;campaignId:string}) {
  const requestId=input.requestId;
  // Older API clients without a key explicitly retain one application per call.
  if (!requestId) return {prior:null,record:async (result:Outcome)=>result};
  const key=actor.id+':'+requestId.toLowerCase();
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${key},1))`;
  // jsonb normalizes property order, including nested field values. Store no raw PII here.
  const [hash]=await tx`SELECT sha256(convert_to(${tx.json(input)}::jsonb::text,'UTF8')) AS digest`;
  const [receipt]=await tx`SELECT payload_hash=${hash!.digest} AS same,lead_id,review_id
    FROM manual_lead_request WHERE actor_id=${actor.id} AND request_id=${requestId}`;
  let prior:Outcome|null=null;
  if (receipt) {
    if (!receipt.same) throw new HttpError(409,'LEAD_REQUEST_CONFLICT');
    // A transfer can invalidate the original branch's access after a lost response.
    const allowed = receipt.lead_id
      ? await tx`SELECT 1 FROM lead WHERE id=${receipt.lead_id} AND organization_id=${actor.organizationId}
          AND branch_id=${input.branchId} AND campaign_id=${input.campaignId} FOR SHARE`
      : await tx`SELECT 1 FROM source_submission WHERE id=${receipt.review_id} AND organization_id=${actor.organizationId}
          AND branch_id=${input.branchId} AND campaign_id=${input.campaignId} FOR SHARE`;
    if (!allowed.length) throw new HttpError(403,'LEAD_INTAKE_ACCESS_REVOKED');
    prior=receipt.lead_id ? {id:receipt.lead_id} : {reviewId:receipt.review_id};
  }
  const record = async (result:Outcome) => {
    await tx`INSERT INTO manual_lead_request(actor_id,request_id,payload_hash,lead_id,review_id)
      VALUES(${actor.id},${requestId},${hash!.digest},${'id' in result?result.id:null},${'reviewId' in result?result.reviewId:null})`;
    return result;
  };
  return {prior,record};
}
