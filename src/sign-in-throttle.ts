import { clientAddress } from './client-address.js';
import type { Database } from './db.js';
import { sha256 } from './hash.js';

/**
 * Wrong sign-in attempts make the next one wait longer. Nobody is locked out for good, so an attacker cannot shut a colleague out:
 * - `pair`: one computer guessing one account. The owner, on another computer, is not affected.
 * - `account`: one account guessed from many computers. The wait stays short, because the owner has it too.
 * - `address`: one computer trying many accounts.
 * An unknown address is treated like a known one, so the wait says nothing about whether an account exists.
 */
const scopes = {
  pair: { free: 4, longest: 15 * 60 },
  account: { free: 19, longest: 30 },
  address: { free: 19, longest: 15 * 60 },
} as const;
type Scope = keyof typeof scopes;
const forgottenAfter = 60 * 60;
const firstWait = 5;

export function signInWait(scope: Scope, failures: number): number {
  const { free, longest } = scopes[scope];
  return failures <= free ? 0 : Math.min(longest, firstWait * 2 ** Math.min(20, failures - free - 1));
}

export type SignInAttempt = { pair: Buffer; account: Buffer; address: Buffer };

/** Counts the attempt before the password is checked, so that many at once cannot slip through. Returns the seconds to wait instead. */
export async function openSignIn(db: Database, email: string, ip: string): Promise<{ attempt: SignInAttempt; wait: number }> {
  const address = clientAddress(ip);
  const attempt = { pair: sha256(`pair|${email}|${address}`), account: sha256(`account|${email}`), address: sha256(`address|${address}`) };
  const wait = await db.begin(async (tx) => {
    await tx`DELETE FROM sign_in_throttle WHERE key IN (SELECT key FROM sign_in_throttle
      WHERE changed_at < clock_timestamp() - interval '1 day' ORDER BY changed_at LIMIT 50 FOR UPDATE SKIP LOCKED)`;
    await tx`INSERT INTO sign_in_throttle(key) SELECT key FROM unnest(${tx.array([attempt.pair, attempt.account])}::bytea[]) AS key ORDER BY key
      ON CONFLICT DO NOTHING`;
    const rows = await tx<{ key: Buffer; failures: number; wait: number }[]>`SELECT key,
        CASE WHEN changed_at < clock_timestamp() - make_interval(secs => ${forgottenAfter}) THEN 0 ELSE failures END AS failures,
        greatest(0, ceil(extract(epoch FROM blocked_until - clock_timestamp())))::int AS wait
      FROM sign_in_throttle WHERE key = ANY(${tx.array(Object.values(attempt))}::bytea[]) ORDER BY key FOR UPDATE`;
    const longest = Math.max(0, ...rows.map((row) => row.wait));
    if (longest) return longest;
    for (const scope of ['pair', 'account'] as const) {
      const failures = (rows.find((row) => row.key.equals(attempt[scope]))?.failures ?? 0) + 1;
      await tx`UPDATE sign_in_throttle SET failures = ${failures}, changed_at = clock_timestamp(),
        blocked_until = clock_timestamp() + make_interval(secs => ${signInWait(scope, failures)}) WHERE key = ${attempt[scope]}`;
    }
    return 0;
  });
  return { attempt, wait };
}

/** The password or the authenticator code was wrong. The attempt itself is already counted; this adds the computer it came from. */
export async function signInFailed(db: Database, attempt: SignInAttempt): Promise<void> {
  await db.begin(async (tx) => {
    const [row] = await tx<{ failures: number }[]>`INSERT INTO sign_in_throttle(key, failures) VALUES(${attempt.address}, 1)
      ON CONFLICT(key) DO UPDATE SET changed_at = clock_timestamp(), failures = CASE
        WHEN sign_in_throttle.changed_at < clock_timestamp() - make_interval(secs => ${forgottenAfter}) THEN 1 ELSE sign_in_throttle.failures + 1 END
      RETURNING failures`;
    await tx`UPDATE sign_in_throttle SET blocked_until = clock_timestamp() + make_interval(secs => ${signInWait('address', row!.failures)})
      WHERE key = ${attempt.address}`;
  });
}

/** The password was right and a second step is still missing: take this attempt back, and keep the earlier wrong ones. */
export async function signInUndecided(db: Database, attempt: SignInAttempt): Promise<void> {
  await db`UPDATE sign_in_throttle SET failures = greatest(0, failures - 1), blocked_until = clock_timestamp()
    WHERE key = ANY(${db.array([attempt.pair, attempt.account])}::bytea[])`;
}

export async function signInSucceeded(db: Database, attempt: SignInAttempt): Promise<void> {
  await db`DELETE FROM sign_in_throttle WHERE key = ANY(${db.array([attempt.pair, attempt.account])}::bytea[])`;
}
