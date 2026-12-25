// Independent Claude Review evidence archive - makes one disposable workspace. Added while archiving.
// usage: node prepare-workspace.mjs <absolute path of a folder that does not exist yet> <path of the platform repository> [revision]
// It only reads the repository (git clone without hard links). It installs nothing and starts nothing.
import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const [,,target,source,revision='b43b29d0b2eab0115e861c515fc0906cf7ecfaee']=process.argv;const stop=m=>{console.error('refused: '+m);process.exit(97);};
if(!target||!source||!path.isAbsolute(target))stop('usage: node prepare-workspace.mjs <absolute new folder> <repository> [revision]');
if(fs.existsSync(target))stop('the target already exists; choose a new folder name');
const src=fs.realpathSync.native(source);const rel=path.relative(src,path.resolve(target));if(rel===''||(!rel.startsWith('..')&&!path.isAbsolute(rel)))stop('the workspace must be outside the repository');
const evidence=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
for(const d of ['pg','out','out/ui','out/shots'])fs.mkdirSync(path.join(target,d),{recursive:true});
fs.writeFileSync(path.join(target,'.claude-review-workspace'),'disposable review workspace\n');
const repo=path.join(target,'repo');const git=(...a)=>execFileSync('git',a,{stdio:['ignore','inherit','inherit'],env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});
git('clone','--quiet','--no-hardlinks','--no-checkout',src,repo);git('-C',repo,'checkout','--quiet','--detach',revision);git('-C',repo,'remote','remove','origin');
let n=0;for(const dir of fs.readdirSync(evidence,{withFileTypes:true}))if(dir.isDirectory())for(const f of fs.readdirSync(path.join(evidence,dir.name))){
  if(!/\.(mjs|sh|spec\.ts)$/.test(f)||f==='prepare-workspace.mjs')continue;
  const to=path.join(repo,f.endsWith('.spec.ts')?'test-e2e':'',f);if(fs.existsSync(to))stop('name already used in the clone: '+f);fs.copyFileSync(path.join(evidence,dir.name,f),to);n++;}
console.log(n+' scripts copied. Next, inside '+repo+': install the locked dependencies, build, then run mktemplate.mjs. See evidence/README.md.');
