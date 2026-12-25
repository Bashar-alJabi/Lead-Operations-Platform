import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

export type SealedSecret = { ciphertext: Buffer; nonce: Buffer; authTag: Buffer; keyVersion: number };

function keyBytes(name: string, hex: string | undefined): Buffer {
  if (!hex || !/^[a-f\d]{64}$/i.test(hex)) throw new Error(`${name} must be 32 random bytes encoded as hex`);
  return Buffer.from(hex, 'hex');
}

/** The version new records are sealed with. It goes up by one each time CREDENTIAL_ENCRYPTION_KEY is replaced. */
export function currentKeyVersion(): number {
  const value = process.env.CREDENTIAL_KEY_VERSION || '1';
  if (!/^[1-9]\d{0,5}$/.test(value)) throw new Error('CREDENTIAL_KEY_VERSION must be a whole number from 1');
  return Number(value);
}

/**
 * Every key this process can use. CREDENTIAL_ENCRYPTION_KEY seals and opens; CREDENTIAL_PREVIOUS_KEYS only opens.
 * Earlier keys stay needed: payment evidence is never rewritten, and old backups contain records sealed with them.
 */
export function credentialKeys(): Map<number, Buffer> {
  const current = currentKeyVersion();
  const keys = new Map([[current, keyBytes('CREDENTIAL_ENCRYPTION_KEY', process.env.CREDENTIAL_ENCRYPTION_KEY)]]);
  for (const entry of (process.env.CREDENTIAL_PREVIOUS_KEYS ?? '').split(',').map((part) => part.trim()).filter(Boolean)) {
    const [version = '', hex, rest] = entry.split(':');
    if (!/^[1-9]\d{0,5}$/.test(version) || rest !== undefined || Number(version) >= current || keys.has(Number(version)))
      throw new Error('CREDENTIAL_PREVIOUS_KEYS must list version:key pairs, each version once and lower than CREDENTIAL_KEY_VERSION');
    keys.set(Number(version), keyBytes('CREDENTIAL_PREVIOUS_KEYS', hex));
  }
  return keys;
}

export function credentialKey(version = currentKeyVersion()): Buffer {
  const key = credentialKeys().get(version);
  if (!key) throw new Error(`Credential key version ${version} is not configured`);
  return key;
}

/** Recognises a key without revealing it. */
export function keyFingerprint(key: Buffer): Buffer {
  return createHmac('sha256', key).update('lead-operations credential key').digest();
}

export function sealOpaque(context: string, plaintext: string, key = credentialKey()): SealedSecret {
  if (!plaintext || plaintext.length > 65536) throw new Error('Invalid credential length');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { ciphertext, nonce, authTag: cipher.getAuthTag(), keyVersion: currentKeyVersion() };
}

export function openOpaque(context: string, sealed: SealedSecret, key = credentialKey(sealed.keyVersion)): string {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.nonce);
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(sealed.authTag);
  return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8');
}

export function sealSecret(connectionId: string, plaintext: string, key = credentialKey()): SealedSecret {
  return sealOpaque(`connection:${connectionId}`, plaintext, key);
}

export function openSecret(connectionId: string, sealed: SealedSecret, key = credentialKey(sealed.keyVersion)): string {
  return openOpaque(`connection:${connectionId}`, sealed, key);
}
