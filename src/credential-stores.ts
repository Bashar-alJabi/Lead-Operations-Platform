import { credentialKeys, currentKeyVersion, keyFingerprint, openOpaque, sealOpaque } from './credentials.js';
import type { Database } from './db.js';

/**
 * Every table with sealed values. `live` ones hold a credential in use and are sealed again after the key changes.
 * The others are evidence, or are replaced from their own screen: they keep the version they were sealed with.
 */
export const credentialStores = [
  { table: 'connection_secret', id: 'connection_id', context: 'connection:', live: true },
  { table: 'source_resource_secret', id: 'resource_id', context: 'source-resource:', live: true },
  { table: 'user_authenticator', id: 'user_id', context: 'user-authenticator:', live: true },
  { table: 'google_picker_settings', id: 'connection_id', context: 'google-picker:', live: false },
  { table: 'bank_settlement_source', id: 'id', context: 'bank-source:', live: false },
  { table: 'payment_webhook', id: 'id', context: 'payment-webhook:', live: false },
  { table: 'payment_webhook_event', id: 'id', context: 'payment-event:', live: false },
  { table: 'payment_link_intent', id: 'id', context: 'payment-link:', live: false },
  { table: 'payment_checkout_ack', id: 'intent_id', context: 'payment-checkout:', live: false },
  { table: 'payment_receipt_credential', id: 'id', context: 'payment-receipt-repair:', live: false },
  { table: 'payment_independent_read_credential', id: 'id', context: 'payment-independent-repair:', live: false },
  { table: 'payment_independent_checkout_snapshot', id: 'proof_id', context: 'payment-independent-checkout:', live: false },
  { table: 'messaging_template_sample', id: 'id', context: 'template-sample:', live: false, prefix: 'handle_' },
] as const;
type Store = typeof credentialStores[number];
type Row = { id: string; ciphertext: Buffer; nonce: Buffer; authTag: Buffer; keyVersion: number };
const page = 500;

const columns = (db: Database, store: Store) => {
  const prefix = 'prefix' in store ? store.prefix : '';
  return { version: db(prefix + 'key_version'), sealed: db(prefix + 'ciphertext'),
    all: db`${db(store.id)} AS id, ${db(prefix + 'ciphertext')} AS ciphertext, ${db(prefix + 'nonce')} AS nonce,
      ${db(prefix + 'auth_tag')} AS "authTag", ${db(prefix + 'key_version')} AS "keyVersion"` };
};

/**
 * Refuses a key that does not match its version. Replacing the key without raising the version would leave
 * two keys under one number, and nobody could tell later which record needs which.
 */
export async function confirmCredentialKeys(db: Database): Promise<void> {
  for (const [version, key] of credentialKeys()) {
    const fingerprint = keyFingerprint(key);
    const [known] = await db`SELECT fingerprint FROM credential_key WHERE version=${version}`;
    if (!known) {
      const [sample] = await db<Row[]>`SELECT ${columns(db, credentialStores[0]).all} FROM connection_secret WHERE key_version=${version} LIMIT 1`;
      if (sample) try { openOpaque(credentialStores[0].context + sample.id, sample, key); }
      catch { throw new CredentialKeyMismatch(version); }
      await db`INSERT INTO credential_key(version,fingerprint) VALUES(${version},${fingerprint}) ON CONFLICT DO NOTHING`;
    }
    const [stored] = known ? [known] : await db`SELECT fingerprint FROM credential_key WHERE version=${version}`;
    if (!fingerprint.equals(stored!.fingerprint)) throw new CredentialKeyMismatch(version);
  }
}
export class CredentialKeyMismatch extends Error {
  constructor(version: number) {
    super(`The configured credential key is not version ${version} of this database. Restore the original key, or raise CREDENTIAL_KEY_VERSION and move the original to CREDENTIAL_PREVIOUS_KEYS.`);
  }
}

export type StoreReport = { table: string; live: boolean; versions: Record<string, number>; unreadable: number };

/** Opens every sealed record without showing anything from it. Use it after a restore and before an old key is put away. */
export async function checkCredentialStores(db: Database): Promise<StoreReport[]> {
  const keys = credentialKeys(), reports: StoreReport[] = [];
  for (const store of credentialStores) {
    const { all, sealed } = columns(db, store), report: StoreReport = { table: store.table, live: store.live, versions: {}, unreadable: 0 };
    for (let after = '00000000-0000-0000-0000-000000000000'; ;) {
      const rows = await db<Row[]>`SELECT ${all} FROM ${db(store.table)} WHERE ${db(store.id)} > ${after}::uuid AND ${sealed} IS NOT NULL
        ORDER BY ${db(store.id)} LIMIT ${page}`;
      for (const row of rows) {
        report.versions[row.keyVersion] = (report.versions[row.keyVersion] ?? 0) + 1;
        try { openOpaque(store.context + row.id, row, keys.get(row.keyVersion) ?? Buffer.alloc(32)); } catch { report.unreadable += 1; }
      }
      if (rows.length < page) break;
      after = rows.at(-1)!.id;
    }
    reports.push(report);
  }
  return reports;
}

/** Seals the credentials in use again with the current key, one record per transaction. Safe to stop and repeat. */
export async function resealCredentials(db: Database): Promise<{ table: string; resealed: number; unreadable: number }[]> {
  const current = currentKeyVersion(), results = [];
  for (const store of credentialStores.filter((entry) => entry.live)) {
    const { all } = columns(db, store), result = { table: store.table, resealed: 0, unreadable: 0 };
    for (const { id } of await db<{ id: string }[]>`SELECT ${db(store.id)} AS id FROM ${db(store.table)} WHERE key_version < ${current} ORDER BY 1`) {
      await db.begin(async (tx) => {
        const [row] = await tx<Row[]>`SELECT ${all} FROM ${tx(store.table)} WHERE ${tx(store.id)}=${id} AND key_version < ${current} FOR UPDATE`;
        if (!row) return;
        let plaintext: string;
        try { plaintext = openOpaque(store.context + id, row); } catch { result.unreadable += 1; return; }
        const sealed = sealOpaque(store.context + id, plaintext);
        await tx`INSERT INTO credential_reseal(source,record_id,from_version,to_version) VALUES(${store.table},${id},${row.keyVersion},${sealed.keyVersion})`;
        await tx`UPDATE ${tx(store.table)} SET ciphertext=${sealed.ciphertext},nonce=${sealed.nonce},auth_tag=${sealed.authTag},key_version=${sealed.keyVersion}
          WHERE ${tx(store.id)}=${id}`;
        result.resealed += 1;
      });
    }
    results.push(result);
  }
  return results;
}
