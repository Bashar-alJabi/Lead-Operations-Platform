import { checkCredentialStores, confirmCredentialKeys, resealCredentials } from '../src/credential-stores.js';
import { currentKeyVersion } from '../src/credentials.js';
import { createDatabase } from '../src/db.js';

// npm run credentials:check   which key version seals what, and whether every record can be opened
// npm run credentials:reseal  seal the credentials in use again after CREDENTIAL_ENCRYPTION_KEY was replaced
const [command, ...rest] = process.argv.slice(2);
if (!['check', 'reseal'].includes(command ?? '') || rest.length) { console.error('Use: check | reseal'); process.exit(1); }
const db = createDatabase();
try {
  await confirmCredentialKeys(db);
  const stores = command === 'check' ? await checkCredentialStores(db) : await resealCredentials(db);
  const unreadable = stores.reduce((sum, store) => sum + store.unreadable, 0);
  console.log(JSON.stringify({ event: `credentials_${command}`, currentVersion: currentKeyVersion(), unreadable, stores }, null, 1));
  if (unreadable) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ event: `credentials_${command}_failed`, message: error instanceof Error ? error.message : 'unknown' }));
  process.exitCode = 1;
} finally { await db.end(); }
