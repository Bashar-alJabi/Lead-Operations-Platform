// Independent Claude Review evidence. The real API as a child process for the load client.
// Findings: CLAUDE-035. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {createDatabase} from './dist/src/db.js';import {buildApp} from './dist/src/app.js';
const db=createDatabase(process.env.DATABASE_URL);const app=await buildApp(db,{logger:false,globalRateLimitMax:1e9});await app.listen({host:'0.0.0.0'==='x'?'':'127.0.0.1',port:+process.env.PORT});console.log('up');
process.on('message',async m=>{if(m==='stats'){const u=process.cpuUsage(),r=process.memoryUsage();process.send({cpu:(u.user+u.system)/1e6,rss:r.rss/1e6,heap:r.heapUsed/1e6});}else if(m==='stop'){await app.close();await db.end();process.exit(0);}});
