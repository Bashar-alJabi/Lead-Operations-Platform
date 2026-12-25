// Independent Claude Review evidence archive. Findings: CLAUDE-036. Tested at b43b29d.
// Makes dist-fix/, a scratch copy of the build in which ONE query locks the connection before the sender.
// This is a measurement aid, not a proposed patch. The original was these two shell commands:
//   rm -rf dist-fix && cp -r dist dist-fix
//   sed -i 's/FOR SHARE OF s,ic/FOR SHARE OF ic,s/' dist-fix/src/messaging/inbound-events.js
import {safeRemove} from './review-guard.mjs';import {cpSync,readFileSync,writeFileSync} from 'node:fs';
const f='dist-fix/src/messaging/inbound-events.js',from='FOR SHARE OF s,ic',to='FOR SHARE OF ic,s';
safeRemove('dist-fix',{recursive:true,force:true});cpSync('dist','dist-fix',{recursive:true});
const s=readFileSync(f,'utf8'),n=s.split(from).length-1;if(n!==1){console.error('expected the query once, found '+n+' times; this revision needs a fresh look');process.exit(1);}
writeFileSync(f,s.replace(from,to));console.log('dist-fix ready, 1 query changed');
