// Independent Claude Review evidence. Preloaded into worker processes: blocks all external traffic and simulates the WhatsApp answer.
// Findings: -. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
// Preloaded into every soak process: no external traffic is possible; the provider is simulated.
import {randomUUID} from 'node:crypto';const real=globalThis.fetch;
globalThis.fetch=async(u,o)=>{const h=new URL(typeof u==='string'?u:u.url??String(u)).hostname;if(h==='127.0.0.1')return real(u,o);if(h==='graph.facebook.com'){await new Promise(r=>setTimeout(r,120));return new Response(JSON.stringify({messages:[{id:'wamid.'+randomUUID()}]}),{status:200,headers:{'content-type':'application/json'}});}throw new TypeError('external traffic blocked');};
process.on('message',m=>{if(m==='term'){process.emit('SIGTERM');process.disconnect?.();}});
