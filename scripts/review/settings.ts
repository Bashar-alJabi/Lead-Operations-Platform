// Where the review environment keeps its files, which settings its processes get, and whether it is running.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { selfSignedCertificate } from './certificate.js';
import { mailServer } from './network.js';

export const reviewDatabase = 'lead_operations_review';
export const publicOrigin = 'https://review.example';
export const databaseUser = 'lead_operations_review';
export const settingsFormat = 'lead-operations review environment 1';

export type ReviewPorts = { app: number; http: number; smtp: number; scanner: number; database: number };
export type ReviewSettings = { format: string; ports: ReviewPorts; databasePassword: string; credentialKey: string; bootstrapToken: string; mailPassword: string };
export type ReviewStatus = { pid: number; state: 'PREPARING' | 'STARTING' | 'READY' | 'STOPPING' | 'STOPPED' | 'FAILED'; step?: string; at: string };

export const reviewRoot = resolve(process.env.REVIEW_ROOT ?? '.local/review-environment');
export const reviewFiles = { settings: join(reviewRoot, 'settings.json'), status: join(reviewRoot, 'status.json'), stop: join(reviewRoot, 'stop'), log: join(reviewRoot, 'environment.log'),
  accounts: join(reviewRoot, 'accounts.json'), cases: join(reviewRoot, 'cases.json'), ready: join(reviewRoot, 'prepared.json'), key: join(reviewRoot, 'mail.key'), certificate: join(reviewRoot, 'mail.crt'),
  data: join(reviewRoot, 'database'), media: join(reviewRoot, 'media'), simulator: join(reviewRoot, 'simulator') };
export const readRecord = <T>(file: string): T | null => { try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return null; } };
export function writeRecord(file: string, value: unknown): void { writeFileSync(`${file}.new`, `${JSON.stringify(value, null, 1)}\n`); renameSync(`${file}.new`, file); }

export function reviewSettings(): ReviewSettings {
  const known = readRecord<ReviewSettings>(reviewFiles.settings);
  if (known?.format === settingsFormat) return known;
  if (existsSync(reviewFiles.data)) throw new Error(`The settings in ${reviewRoot} are missing or unreadable. Run npm run review:reset to prepare the environment again.`);
  mkdirSync(reviewRoot, { recursive: true });
  const base = Number(process.env.REVIEW_PORT ?? 4200);
  if (!Number.isInteger(base) || base < 1024 || base > 65_000) throw new Error('REVIEW_PORT must be a port number from 1024 to 65000');
  const settings: ReviewSettings = { format: settingsFormat, ports: { app: base, http: base + 1, smtp: base + 2, scanner: base + 3, database: base + 4 },
    databasePassword: randomBytes(24).toString('hex'), credentialKey: randomBytes(32).toString('hex'), bootstrapToken: randomBytes(32).toString('hex'), mailPassword: randomBytes(18).toString('hex') };
  const { key, certificate } = selfSignedCertificate(mailServer.host);
  writeFileSync(reviewFiles.key, key); writeFileSync(reviewFiles.certificate, certificate);
  writeRecord(reviewFiles.settings, settings);
  return settings;
}

/** The whole environment of its processes. Only what the operating system needs is inherited: no setting and no credential of another installation. */
export function reviewEnvironment({ ports, ...secrets }: ReviewSettings): NodeJS.ProcessEnv {
  const system = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMDRIVE|PROGRAMFILES|PROGRAMFILES\(X86\)|LANG|REVIEW_ROOT|REVIEW_PORT)$/i;
  return { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => system.test(name))),
    // The same mode as in production, so nothing behaves differently here. The assistant's network switch is open because its network is simulated.
    NODE_ENV: 'production', AI_RUNTIME_EGRESS: 'approved', APP_ORIGIN: publicOrigin, HOST: '127.0.0.1', PORT: String(ports.app),
    DATABASE_URL: `postgres://${databaseUser}:${secrets.databasePassword}@127.0.0.1:${ports.database}/${reviewDatabase}`, CREDENTIAL_ENCRYPTION_KEY: secrets.credentialKey,
    MEDIA_STORAGE_BACKEND: 'local', MEDIA_LOCAL_ROOT: reviewFiles.media, CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: String(ports.scanner),
    SMTP_ALLOWED_DESTINATIONS: `${mailServer.host}:${mailServer.port}`, EMAIL_NOTIFICATION_SMTP_ENABLED: '1', NODE_EXTRA_CA_CERTS: reviewFiles.certificate,
    REVIEW_SIMULATOR: `http://127.0.0.1:${ports.http}`, REVIEW_SMTP_PORT: String(ports.smtp) };
}

export const reviewMailbox = (settings: ReviewSettings) => ({ key: readFileSync(reviewFiles.key, 'utf8'), certificate: readFileSync(reviewFiles.certificate, 'utf8'), username: 'review', password: settings.mailPassword });

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };
export function reviewStatus(): ReviewStatus | null {
  const status = readRecord<ReviewStatus>(reviewFiles.status);
  if (!status || ['STOPPED', 'FAILED'].includes(status.state) || alive(status.pid)) return status;
  return { ...status, state: 'STOPPED' };
}
export const running = (status: ReviewStatus | null): boolean => !!status && !['STOPPED', 'FAILED'].includes(status.state);
