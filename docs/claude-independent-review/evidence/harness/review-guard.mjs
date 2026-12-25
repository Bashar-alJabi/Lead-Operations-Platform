// Independent Claude Review evidence archive - safety layer.
// Added while archiving. It was NOT part of the original experiments and changes no measurement.
// It refuses to run anywhere except a disposable workspace made by prepare-workspace.mjs, refuses any
// database that is not a cluster inside that workspace, and limits every delete to that workspace.
import fs from 'node:fs';import path from 'node:path';
export const MARKER='.claude-review-workspace',MARKER_TEXT='disposable review workspace\n';
const refuse=m=>{console.error('REVIEW GUARD: refused - '+m);process.exit(97);};
const real=p=>{try{return fs.realpathSync.native(p);}catch{return null;}};
const same=(a,b)=>process.platform==='win32'?a?.toLowerCase()===b?.toLowerCase():a===b;
const inside=(child,parent)=>{const r=path.relative(parent,child);return r!==''&&!r.startsWith('..')&&!path.isAbsolute(r);};

const given=process.env.REVIEW_WORKSPACE;
if(!given||!path.isAbsolute(given))refuse('set REVIEW_WORKSPACE to the absolute path of the disposable workspace');
export const WS=real(given);
if(!WS)refuse('REVIEW_WORKSPACE does not exist');
if((()=>{try{return fs.readFileSync(path.join(WS,MARKER),'utf8');}catch{return '';}})()!==MARKER_TEXT)refuse('the workspace has no marker file, so it was not made by prepare-workspace.mjs');
const REPO=path.join(WS,'repo'),PG=path.join(WS,'pg'),OUT=path.join(WS,'out');
if(!same(real(process.cwd()),real(REPO)))refuse('run from the "repo" folder of the workspace');
if(fs.existsSync(path.join(REPO,'.env')))refuse('the clone contains a .env file; a review clone must never hold real settings');

// Delete only below pg/, out/, or the scratch build folders of the clone. Never the roots, never through a link.
export function safeRemove(target,options={}){
  const full=path.resolve(target);const parent=real(path.dirname(full));
  if(!parent)return;                                   // nothing there
  const p=path.join(parent,path.basename(full));
  const roots=[PG,OUT,path.join(REPO,'mut')];
  const ok=roots.some(r=>inside(p,r))||same(p,path.join(REPO,'dist-fix'));
  if(!ok)refuse('delete outside the workspace scratch folders: '+full);
  let st;try{st=fs.lstatSync(p);}catch{return;}
  if(st.isSymbolicLink())refuse('delete through a link: '+full);
  // Two scripts may use the same cluster name; never delete a cluster whose server is still running.
  try{const pid=Number(fs.readFileSync(path.join(p,'postmaster.pid'),'utf8').split(/\r?\n/)[0]);if(pid>0){let live=true;try{process.kill(pid,0);}catch(e){live=e.code==='EPERM';}if(live)refuse('a database server seems to be running in '+full+' (process '+pid+'). Run stop-clusters.mjs. If that process is not PostgreSQL, delete postmaster.pid there by hand');}}catch{}
  fs.rmSync(p,options);
}

// A URL is accepted only if a cluster whose data folder is inside <workspace>/pg is running on that port now.
const ownPorts=()=>{const ports=new Set();let names=[];try{names=fs.readdirSync(PG);}catch{}
  for(const n of names){try{const l=fs.readFileSync(path.join(PG,n,'postmaster.pid'),'utf8').split(/\r?\n/);if(l[3])ports.add(l[3].trim());}catch{}}return ports;};
export function ownUrl(url){let u;try{u=new URL(String(url).trim());}catch{refuse('not a database URL');}
  if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname))refuse('database is not on this computer');
  if(u.username!=='lead_operations_test')refuse('database user is not the synthetic test user');
  if(!ownPorts().has(u.port))refuse('no running cluster of this workspace uses port '+(u.port||'(default)'));
  return String(url).trim();}
export const ownPg=o=>{ownUrl(o.url);return o;};
for(const k of ['DATABASE_URL','TEST_DATABASE_URL','Q_URL'])if(process.env[k])ownUrl(process.env[k]);
for(const a of process.argv.slice(2))if(/^postgres(ql)?:/i.test(a))ownUrl(a);

// Child processes get a short allow-list, never the whole environment of the person who runs the script.
const KEEP=['PATH','Path','SYSTEMROOT','SystemRoot','WINDIR','windir','COMSPEC','ComSpec','TEMP','TMP','HOME','USERPROFILE','LOCALAPPDATA','APPDATA','SYSTEMDRIVE','SystemDrive','REVIEW_WORKSPACE','REVIEW_PG_CTL'];
export const safeEnv=()=>Object.fromEntries(KEEP.filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));

// pg_ctl of the embedded-postgres package. Set REVIEW_PG_CTL on systems other than 64-bit Windows.
export const PG_CTL=process.env.REVIEW_PG_CTL||path.resolve('node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe');
// Matches only PostgreSQL processes started from this workspace (read-only CPU measurement).
export const PG_MATCH=WS.replace(/[\\.*+?^${}()|[\]]/g,'\\$&').replace(/'/g,"''");
