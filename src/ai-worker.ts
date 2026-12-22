import {recordWorkerPulse} from './worker-health.js';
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
 await expireRuntimeInference(db);
 for(const [kind,sweep] of legacy)if(!sweep.done&&!stopping)legacy.set(kind,await admitLegacyLocalAIActions(db,kind,sweep.nextCursor));
 for(let i=0;i<5 && !stopping;i++){ const initial=await processOneAIInitialContact(db,runtime),followup=await processOneAIFollowupSchedule(db),followupSend=await processOneAIFollowupSend(db,runtime),followupFinal=await processOneAIFollowupFinalization(db),customer=await processOneAICustomerProposal(db,{runtime}),action=await processOneAIQualificationAction(db,runtime),handoff=await processOneAIHumanHandoff(db,runtime),send=await processOneAICustomerSend(db,runtime),summary=await processOneAIHandoffSummary(db,{runtime}),a=await processOneAISimulation(db,{runtime}),b=await processOneAICopilotSummary(db,{runtime});if(!initial && !followup && !followupSend && !followupFinal && !customer && !action && !handoff && !send && !summary && !a && !b)break; }
    await recordWorkerPulse(db,'ai-worker',true);
  }catch {
    await recordWorkerPulse(db,'ai-worker',false);
     process.stderr.write('AI worker cycle failed; retrying.\n'); }finally { running=false; } }
await tick();process.stdout.write(JSON.stringify({event:'ai_worker_started',batch:5,legacyBatch:25,pollMs:2000})+'\n');const timer=setInterval(()=>void tick(),2000);
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,async()=>{ stopping=true;clearInterval(timer);while(running)await new Promise(resolve=>setTimeout(resolve,50));await db.end(); });
