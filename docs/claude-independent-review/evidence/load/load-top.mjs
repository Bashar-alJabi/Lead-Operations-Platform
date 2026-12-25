// Independent Claude Review evidence. Resets and shows the most expensive database statements.
// Findings: CLAUDE-021, 035. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {ownPg} from './review-guard.mjs';
import postgres from 'postgres';import {readFileSync,appendFileSync} from 'node:fs';const {url}=ownPg(JSON.parse(readFileSync('../out/load-pg.json','utf8')));const db=postgres(url,{max:1,onnotice(){}});
await db`CREATE EXTENSION IF NOT EXISTS pg_stat_statements`;if(process.argv[2]==='show'){const r=await db`SELECT calls::int c,round(mean_exec_time::numeric,1)::text m,round(total_exec_time::numeric/1000,1)::text t,left(regexp_replace(query,'\s+',' ','g'),170) q FROM pg_stat_statements WHERE query NOT ILIKE '%pg_stat%' ORDER BY total_exec_time DESC LIMIT 6`;const s=r.map(x=>`   top: ${x.t}s total, mean ${x.m}ms x${x.c}: ${x.q}`).join('\n');console.log(s);appendFileSync('../out/load-results.txt',s+'\n');}
await db`SELECT pg_stat_statements_reset()`;await db.end();
