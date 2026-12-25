import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contentionError, infrastructureError, runWorkerSteps } from '../src/worker-isolation.js';

const coded = (code: string) => Object.assign(new Error('synthetic'), { code });
test('failure classes separate an unavailable database, a lost lock race and a faulty record', () => {
  for (const code of ['ECONNREFUSED','CONNECTION_CLOSED','08006','53300','57P01','57P03','58030']) assert.equal(infrastructureError(coded(code)), true, code);
  for (const code of ['40P01','40001','55P03']) { assert.equal(contentionError(coded(code)), true, code); assert.equal(infrastructureError(coded(code)), false, code); }
  // 57014 is one statement that ran too long: it belongs to its record, like a constraint violation.
  for (const code of ['57014','23505','22P02','P0001','42P01']) { assert.equal(infrastructureError(coded(code)), false, code); assert.equal(contentionError(coded(code)), false, code); }
  for (const value of [null, undefined, 'text', new Error('no code'), { code: 5 }]) { assert.equal(infrastructureError(value), false); assert.equal(contentionError(value), false); }
});
test('one failing worker step sits out its cycle while the others finish their work', async () => {
  const left = { a: 3, b: 5 }; let broken = 0;
  const steps = [['A', async () => left.a > 0 && !!left.a--], ['BROKEN', async () => { broken++; throw new Error('synthetic'); }],
    ['B', async () => left.b > 0 && !!left.b--]] as const;
  assert.equal(await runWorkerSteps(steps, 10, () => false), false); assert.deepEqual(left, { a: 0, b: 0 }); assert.equal(broken, 1);
});
test('worker steps take turns, respect their limit and stop at once for shutdown or a lost database', async () => {
  const order: string[] = []; const step = (name: string) => [name, async () => { order.push(name); return true; }] as const;
  assert.equal(await runWorkerSteps([step('A'), step('B')], 2, () => false), true); assert.deepEqual(order, ['A','B','A','B']);
  order.length = 0; await runWorkerSteps([step('A'), step('B')], 5, () => order.length >= 3); assert.deepEqual(order, ['A','B','A']);
  order.length = 0; const lost = ['LOST', async () => { throw coded('57P01'); }] as const;
  assert.equal(await runWorkerSteps([step('A'), lost, step('B')], 5, () => false), false); assert.deepEqual(order, ['A']);
});
