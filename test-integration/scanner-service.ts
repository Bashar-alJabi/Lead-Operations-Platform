import type { TestContext } from 'node:test';
import { simulatedScanner } from '../scripts/review/scanner.js';

/**
 * A scanner on this computer that speaks the clamd protocol and recognises the harmless antivirus test text.
 * Set TEST_CLAMAV_PORT to run the same tests against a real ClamAV. check-media-scanner.ts verifies a real installation.
 */
export async function scannerService(t: TestContext): Promise<number> {
  if (process.env.TEST_CLAMAV_PORT) return Number(process.env.TEST_CLAMAV_PORT);
  const server = simulatedScanner();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  return (server.address() as { port: number }).port;
}
