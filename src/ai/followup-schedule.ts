import type { Database } from '../db.js';
import { isolatedStep, notHeldBack } from '../worker-isolation.js';

export async function processOneAIFollowupSchedule(db: Database): Promise<boolean> {
  return isolatedStep(db, 'AI_FOLLOWUP_SCHEDULE', mark => db.begin(async tx => {
    const [candidate] = await tx`SELECT s.id,s.lead_id,s.conversation_id FROM ai_followup_schedule s
      JOIN branch b ON b.id=s.branch_id WHERE s.state='WAITING' AND s.due_at<=clock_timestamp()
        AND ${notHeldBack(tx, 'AI_FOLLOWUP_SCHEDULE', tx`s.id`)}
      ORDER BY s.due_at,s.id LIMIT 1 FOR UPDATE OF b SKIP LOCKED`;
    if (!candidate) return false;
    mark(candidate.id);
    // Inbound and human takeover lock the Lead and Conversation before changing the schedule.
    await tx`SELECT id FROM lead WHERE id=${candidate.lead_id} FOR UPDATE`;
    await tx`SELECT id FROM operational_conversation WHERE id=${candidate.conversation_id} FOR UPDATE`;
    const updated = await tx`UPDATE ai_followup_schedule SET state='READY'
      WHERE id=${candidate.id} AND state='WAITING' AND due_at<=clock_timestamp() RETURNING id`;
    return updated.length>0;
  }));
}

export async function processOneAIFollowupFinalization(db: Database): Promise<boolean> {
  return isolatedStep(db, 'AI_FOLLOWUP_FINALIZATION', mark => db.begin(async tx => {
    const [candidate]=await tx`SELECT f.schedule_id FROM ai_followup_final_action f
      JOIN ai_followup_schedule s ON s.id=f.schedule_id JOIN branch b ON b.id=s.branch_id
      WHERE f.state='PENDING' AND ${notHeldBack(tx, 'AI_FOLLOWUP_FINALIZATION', tx`f.schedule_id`)}
      ORDER BY f.updated_at,f.schedule_id LIMIT 1 FOR UPDATE OF b SKIP LOCKED`;
    if (!candidate) return false;
    mark(candidate.schedule_id);
    const updated=await tx`UPDATE ai_followup_final_action SET state='COMPLETE'
      WHERE schedule_id=${candidate.schedule_id} AND state='PENDING' RETURNING schedule_id`;
    return updated.length>0;
  }));
}
