// Independent Claude Review evidence. The project's own messaging load function on a private cluster.
// Findings: CLAUDE-033. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
// Review-only: the project's own messaging load function, on a private scratch cluster
import {cluster} from './pgx.mjs';import {appendFileSync} from 'node:fs';import {runMessagingLoad} from './dist/test-integration/support/messaging-load.js';
const [tag,json]=process.argv.slice(2);const c=await cluster('template','mb-'+tag,'max_connections=120\nshared_buffers=512MB');let r;
try{r=await runMessagingLoad(c.url('lead_operations_test'),true,JSON.parse(json));}catch(e){r={error:String(e?.stack??e).slice(0,600)};}
appendFileSync('../out/msgbench.txt',JSON.stringify({tag,opt:JSON.parse(json),r})+'\n');console.log(tag,JSON.stringify(r).slice(0,1800));c.stop();process.exit(0);
