import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// The automatic check on GitHub reads only the exit code, so a failed scenario must never end as a success.
test('the isolated runner ends with a failure when a scenario fails, and with success when it passes', { timeout: 300_000 }, (t) => {
  const file = join('dist', 'test-integration', `runner-probe-${process.pid}.test.js`);
  t.after(() => rmSync(file, { force: true }));
  for (const [body, code, line] of [["throw new Error('planned')", 1, 'FAIL'], ['', 0, 'ok']] as const) {
    writeFileSync(file, `import { test } from 'node:test'; test('probe', () => { ${body} });\n`);
    const run = spawnSync(process.execPath, ['scripts/test-isolated.mjs', '--jobs', '1', `runner-probe-${process.pid}`], { encoding: 'utf8', windowsHide: true });
    assert.equal(run.status, code, run.stdout + run.stderr); assert.match(run.stdout, new RegExp(`^${line}`, 'm'));
  }
});
