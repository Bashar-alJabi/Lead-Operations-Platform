// Independent Claude Review evidence. Renews the synthetic sessions of the load database.
// Findings: -. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {ownPg} from './review-guard.mjs';
import postgres from 'postgres';import {readFileSync} from 'node:fs';import {sha256} from './dist/src/security.js';const {url}=ownPg(JSON.parse(readFileSync('../out/load-pg.json','utf8')));const x=JSON.parse(readFileSync('../out/load-ctx.json'));const db=postgres(url,{max:1});
await db`DELETE FROM user_session`;for(const u of x.users)await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${u.id},${sha256(u.t)},now()+interval '2 days')`;console.log('sessions',x.users.length);await db.end();
