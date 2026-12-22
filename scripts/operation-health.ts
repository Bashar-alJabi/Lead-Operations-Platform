import {createDatabase} from '../src/db.js';
import {configuredMediaScanner} from '../src/media/scanner.js';
import {workerHealth} from '../src/worker-health.js';

try {
  const db=createDatabase();
  try {
    const result=await workerHealth(db,Number(process.env.WORKER_ALERT_SECONDS??300));
    console.log(JSON.stringify({event:'worker_health',...result}));
    if(!result.ok)process.exitCode=1;
  } finally {await db.end();}
} catch {
  console.error(JSON.stringify({event:'worker_health_unavailable'}));
  process.exitCode=1;
}
try {
  const result=await configuredMediaScanner().scan(Buffer.from('Synthetic monitoring probe'));
  console.log(JSON.stringify({event:'scanner_health',ok:result.clean}));
  if(!result.clean)process.exitCode=1;
} catch {
  console.error(JSON.stringify({event:'scanner_health',ok:false}));
  process.exitCode=1;
}
