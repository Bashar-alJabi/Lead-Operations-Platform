import {recordWorkerPulse} from './worker-health.js';
import {runWorkerSteps} from './worker-isolation.js';
import { createDatabase } from './db.js';
import { processOneAISimulation,processOneAICopilotSummary } from './ai/simulation-worker.js';
import { processOneAICustomerProposal } from './ai/customer-worker.js';
import { processOneAIQualificationAction } from './ai/customer-qualification.js';
import { processOneAIHumanHandoff } from './ai/customer-handoff.js';
import { processOneAIHandoffSummary } from './ai/handoff-summary.js';
import { processOneAICustomerSend } from './ai/customer-send.js';
import { processOneAIFollowupSchedule, processOneAIFollowupFinalization } from './ai/followup-schedule.js';
import { processOneAIFollowupSend } from './ai/followup-send.js';
import {processOneAIInitialContact} from './ai/initial-contact.js';
import { admitLegacyLocalAIActions, type LocalAIActionKind } from './ai/local-action-queue.js';
import { configuredAIRuntime,expireRuntimeInference } from './ai/runtime-authorization.js';
const db=createDatabase();let running=false,stopping=false;
const runtime=await configuredAIRuntime(db);
const legacy = new Map<LocalAIActionKind, { done: boolean; nextCursor: { createdAt: string; proposalId: string } | null }>([['QUALIFICATION',{done:false,nextCursor:null}],['HANDOFF',{done:false,nextCursor:null}]]);
async function tick(){ if(running || stopping)return;running=true;try {
 const prepared=await runWorkerSteps([['RUNTIME_EXPIRY',async()=>{await expireRuntimeInference(db);return false;}],
  ...[...legacy].filter(([,sweep])=>!sweep.done).map(([kind,sweep])=>['LEGACY_'+kind,async()=>{legacy.set(kind,await admitLegacyLocalAIActions(db,kind,sweep.nextCursor));return false;}] as const)],1,()=>stopping);
 // Each step fails on its own: a broken follow-up must not stop customer replies.
 const worked=await runWorkerSteps([
  ['INITIAL_CONTACT',()=>processOneAIInitialContact(db,runtime)],
  ['FOLLOWUP_SCHEDULE',()=>processOneAIFollowupSchedule(db)],
  ['FOLLOWUP_SEND',()=>processOneAIFollowupSend(db,runtime)],
  ['FOLLOWUP_FINALIZATION',()=>processOneAIFollowupFinalization(db)],
  ['CUSTOMER_PROPOSAL',()=>processOneAICustomerProposal(db,{runtime})],
  ['QUALIFICATION',()=>processOneAIQualificationAction(db,runtime)],
  ['HANDOFF',()=>processOneAIHumanHandoff(db,runtime)],
  ['CUSTOMER_SEND',()=>processOneAICustomerSend(db,runtime)],
  ['HANDOFF_SUMMARY',()=>processOneAIHandoffSummary(db,{runtime})],
  ['SIMULATION',()=>processOneAISimulation(db,{runtime})],
  ['COPILOT_SUMMARY',()=>processOneAICopilotSummary(db,{runtime})],
 ],5,()=>stopping);
    await recordWorkerPulse(db,'ai-worker',prepared&&worked);
  }catch {
    await recordWorkerPulse(db,'ai-worker',false);
     process.stderr.write('AI worker cycle failed; retrying.\n'); }finally { running=false; } }
await tick();process.stdout.write(JSON.stringify({event:'ai_worker_started',batch:5,legacyBatch:25,pollMs:2000})+'\n');const timer=setInterval(()=>void tick(),2000);
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,async()=>{ stopping=true;clearInterval(timer);while(running)await new Promise(resolve=>setTimeout(resolve,50));await db.end(); });
