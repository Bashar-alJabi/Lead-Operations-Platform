import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function sourceRevision(root = process.cwd()) {
  const hash = createHash('sha256');
  const files = ['package.json','package-lock.json','tsconfig.json','compose.yaml','infra/clamd.conf','web/index.html','web/tsconfig.json',
    'web/vite.config.ts','scripts/local-platform.cmd','scripts/local-platform-runtime.mjs','scripts/local-platform.mjs',
    'scripts/local-platform-revision.mjs','scripts/local-platform-ports.mjs','scripts/preview-port.compose.yaml',
    'scripts/migrate.ts','start-preview.cmd','stop-preview.cmd','start-development.cmd','stop-development.cmd'];
  for (const dir of ['src','migrations','web/src','web/public']) {
    if (existsSync(join(root,dir))) files.push(...readdirSync(join(root,dir),{recursive:true}).map(path=>join(dir,path)));
  }
  for (const file of files.sort()) {
    const path=join(root,file);
    if (statSync(path).isFile()) hash.update(file.replaceAll('\\','/')+'\0').update(readFileSync(path)).update('\0');
  }
  return hash.digest('hex');
}
