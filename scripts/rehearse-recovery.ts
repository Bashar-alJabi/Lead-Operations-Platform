import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {openSecret,sealSecret} from '../src/credentials.js';
import {localMediaStorage} from '../src/media/storage.js';

// No production inputs. Only the container created by this invocation can be targeted.
const docker=(args:string[],input?:Buffer|string)=>execFileSync('docker',args,{
  input,stdio:['pipe','pipe','pipe'],windowsHide:true,timeout:60000,
  env:{...process.env,POSTGRES_PASSWORD:randomBytes(32).toString('hex')}
});
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
async function rehearse(){
  const endpoint=docker(['context','inspect','--format','{{(index .Endpoints "docker").Host}}']).toString().trim();
  if(process.env.DOCKER_HOST||!/^npipe:\/\/\/\/\.\/pipe\/(docker_engine|dockerDesktopLinuxEngine)$/i.test(endpoint))
    throw Error('Use local Docker Desktop');
  const root=await mkdtemp(join(tmpdir(),'lop-recovery-'));
  const container=docker(['run','--rm','--detach','--pull=never','--network=none',
    '--tmpfs','/var/lib/postgresql','-e','POSTGRES_PASSWORD','postgres:18']).toString().trim();
  assert.match(container,/^[a-f0-9]{64}$/);
  const exec=(args:string[],input?:Buffer|string)=>docker(['exec','-i',container,...args],input);
  const sql=(db:string,query:string)=>exec(['psql','-XAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',db],query).toString().trim();
  try{
    for(let i=0;;i++){
      try{exec(['pg_isready','-h','127.0.0.1','-U','postgres']);break;}
      catch{if(i===59)throw Error('Database unavailable');await delay(1000);}
    }
    const originalKey=randomBytes(32),nextKey=randomBytes(32);
    const id=randomUUID(),secret=randomBytes(24).toString('hex');
    const sealed=sealSecret(id,secret,originalKey);
    const bytes=randomBytes(1024),key=randomUUID()+'-'+hash(bytes);
    await localMediaStorage(join(root,'media')).put(key,bytes);
    sql('postgres',`CREATE TABLE recovery_fixture (id uuid,object_key text,ciphertext bytea,nonce bytea,tag bytea,version int);
      INSERT INTO recovery_fixture VALUES ('${id}','${key}',decode('${sealed.ciphertext.toString('hex')}','hex'),
      decode('${sealed.nonce.toString('hex')}','hex'),decode('${sealed.authTag.toString('hex')}','hex'),${sealed.keyVersion});`);
    const dump=exec(['pg_dump','-Fc','-U','postgres','-d','postgres']);
    exec(['pg_restore','--exit-on-error','--file=/dev/null'],dump);
    await cp(join(root,'media'),join(root,'restored'),{recursive:true,errorOnExist:true,force:false});
    exec(['createdb','-U','postgres','restored']);
    exec(['pg_restore','--single-transaction','--exit-on-error','-U','postgres','-d','restored'],dump);
    const row=JSON.parse(sql('restored',`SELECT json_build_object('id',id,'key',object_key,'version',version,
      'ciphertext',encode(ciphertext,'hex'),'nonce',encode(nonce,'hex'),'tag',encode(tag,'hex')) FROM recovery_fixture`));
    const restored={ciphertext:Buffer.from(row.ciphertext,'hex'),nonce:Buffer.from(row.nonce,'hex'),
      authTag:Buffer.from(row.tag,'hex'),keyVersion:row.version};
    assert.equal(row.id,id);
    assert.equal(row.key,key);
    assert.equal(hash(await localMediaStorage(join(root,'restored')).get(row.key,bytes.length)),hash(bytes));
    assert.throws(()=>openSecret(row.id,restored,nextKey));
    const recovered=openSecret(row.id,restored,originalKey);
    assert(recovered===secret);
    const rotated=sealSecret(row.id,recovered,nextKey);
    assert(openSecret(row.id,rotated,nextKey)===secret);
    assert.throws(()=>openSecret(row.id,rotated,originalKey));
    assert(openSecret(row.id,restored,originalKey)===secret);
    console.log(JSON.stringify({event:'synthetic_recovery_verified',dumpSha256:hash(dump),
      files:1,credentials:1,wrongKeyRejected:true,rekeyRoundTrip:true}));
  }finally{
    try{docker(['stop',container]);}finally{await rm(root,{recursive:true});}
  }
}
try{await rehearse();}catch{console.error('Synthetic recovery failed. Check local Docker Desktop and postgres:18.');process.exitCode=1;}
