import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { processOneOperationalNotification } from '../src/operational-notifications.js';
import { processOneBankSettlement } from '../src/payments/bank-worker.js';
import { requireWarningsRead } from '../src/payments/request-warnings.js';
import { bankFixture } from './bank-fixture.js';

type Fixture = Awaited<ReturnType<typeof bankFixture>>;
const secret = 'SyntheticBankFeedOnly'.repeat(3);
const after = (time: string, ms = 1) => new Date(Date.parse(time) + ms).toISOString();

/** Asks for a transfer and answers what the person is told: the status and the codes they have to read. */
const ask = async (f: Fixture, lead: string, input: object = {}, actor = 'agent') => {
  const response = await f.api('POST', `/api/leads/${lead}/bank-transfers`, { ...f.requestInput(), ...input }, actor);
  return { status: response.statusCode, body: response.json(), told: response.statusCode === 409 ? response.json().message.split(',') : [] };
};
const confirm = async (f: Fixture, lead: string, request: { id: string; reference: string; created_at: string; amount: string; currency: string }, input: object = {}, actor = 'admin') => {
  const response = await f.api('POST', `/api/leads/${lead}/bank-transfers/${request.id}/confirm`,
    { ...f.approval(request), amount: request.amount, currency: request.currency, ...input }, actor);
  return { status: response.statusCode, body: response.json() };
};
async function feed(f: Fixture) {
  const source = await f.api('POST', `/api/payments/bank-accounts/${f.accountId}/sources`, { description: 'Synthetic statement connector', secret, trustedSourceApproved: true });
  assert.equal(source.statusCode, 201, source.body);
  return async (event: { reference: string; amount: string; currency: string; settledAt: string; transactionId?: string }) => {
    const raw = JSON.stringify({ eventId: randomUUID(), transactionId: 'FEED-' + randomUUID(), mode: 'TEST', accountIdentifier: f.accountInput.accountIdentifier, status: 'SETTLED', ...event });
    const stamp = Math.floor(Date.now() / 1000).toString();
    const response = await f.app.inject({ method: 'POST', url: '/api/webhooks/bank-settlements/' + source.json().id, payload: raw, headers: { 'content-type': 'application/json',
      'x-bank-signature': `t=${stamp},v1=${createHmac('sha256', secret).update(stamp + '.' + raw).digest('hex')}` } });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(await processOneBankSettlement(f.db), true);
    return JSON.parse(raw) as { transactionId: string };
  };
}
/** Moves the lead to a campaign of the other branch, which protects everything the first branch recorded. */
async function move(f: Fixture, lead: string) {
  const current = (await f.api('GET', '/api/leads/' + lead)).json().lead;
  const [status] = await f.db`SELECT status FROM campaign WHERE id=${current.campaign_id}`;
  if (status!.status !== 'ACTIVE') assert.equal((await f.api('POST', `/api/campaigns/${current.campaign_id}/activate`)).statusCode, 200);
  const [destination] = await f.db`INSERT INTO campaign(organization_id,branch_id,name,status) VALUES(${f.org},${f.otherBranch},${'Destination ' + randomUUID()},'ACTIVE') RETURNING id`;
  const moved = await f.api('POST', `/api/leads/${lead}/branch-transfers`, { version: current.version, branchId: f.otherBranch, campaignId: destination!.id, agentId: null, reason: 'Customer moved city' }, 'admin');
  assert.equal(moved.statusCode, 200, moved.body);
}
const get = async (f: Fixture, path: string, actor = 'manager') => { const response = await f.api('GET', path, undefined, actor); assert.equal(response.statusCode, 200, response.body); return response.json(); };

test('Asking for the same money again stops once, says why, and goes through when the person has read it', async (t) => {
  const f = await bankFixture(t); const { db, lead, lead2 } = f; const rows = async () => (await db`SELECT count(*)::int AS n FROM bank_transfer_request`)[0]!.n;
  const input = f.requestInput(); const first = await ask(f, lead, input); assert.equal(first.status, 201);

  const again = await ask(f, lead); assert.equal(again.status, 409); assert.deepEqual(again.told, ['PAYMENT_SAME_AMOUNT_OPEN']); assert.equal(await rows(), 1, 'a warning creates nothing');
  assert.equal((await ask(f, lead, { acknowledged: ['PAYMENT_SAME_AMOUNT_PAID'] })).status, 409, 'reading another warning is not reading this one');
  assert.equal((await ask(f, lead, { acknowledged: ['ANYTHING'] })).status, 400);
  const replay = await ask(f, lead, input); assert.equal(replay.status, 200, 'the same request sent twice is one request, not a second one'); assert.equal(replay.body.id, first.body.id);
  for (const different of [{ amount: '26.00' }, { amount: '25', currency: 'JPY' }]) assert.equal((await ask(f, lead, different)).status, 201, 'other money is no repetition');
  const second = await ask(f, lead, { acknowledged: ['PAYMENT_SAME_AMOUNT_OPEN'] }); assert.equal(second.status, 201, JSON.stringify(second.body)); assert.equal(await rows(), 4);
  const [kept] = await db`SELECT detail FROM audit_log WHERE action='BANK_TRANSFER_REQUESTED' AND target_id=${second.body.id}`;
  assert.deepEqual(kept!.detail.warnings, ['PAYMENT_SAME_AMOUNT_OPEN'], 'the record shows the person was told');

  assert.equal((await confirm(f, lead, first.body)).status, 200);
  assert.deepEqual((await ask(f, lead)).told, ['PAYMENT_SAME_AMOUNT_PAID', 'PAYMENT_SAME_AMOUNT_OPEN'], 'both reasons arrive together');
  assert.deepEqual((await ask(f, lead, { acknowledged: ['PAYMENT_SAME_AMOUNT_OPEN'] })).told, ['PAYMENT_SAME_AMOUNT_PAID']);
  assert.equal((await confirm(f, lead, second.body)).status, 200);
  assert.deepEqual((await ask(f, lead)).told, ['PAYMENT_SAME_AMOUNT_PAID'], 'nothing with this amount is open any more');
  assert.equal((await ask(f, lead, { amount: '25.00', acknowledged: ['PAYMENT_SAME_AMOUNT_PAID'] })).status, 201, 'a second instalment stays possible');

  // Five people press at the same moment. Without the shared turn, each would find nothing open.
  const together = await Promise.all(Array.from({ length: 5 }, () => ask(f, lead2)));
  assert.deepEqual(together.map((item) => item.status).sort(), [201, 409, 409, 409, 409]);
  assert.equal((await db`SELECT count(*)::int AS n FROM bank_transfer_request WHERE lead_id=${lead2}`)[0]!.n, 1);
});

test('A protected record from another branch is announced without a single detail of it', async (t) => {
  const f = await bankFixture(t); const { db, lead, lead2, otherBranch, api } = f;
  const paid = await ask(f, lead); assert.equal((await confirm(f, lead, paid.body)).status, 200); await move(f, lead);
  const account = await api('POST', '/api/payments/bank-accounts', { ...f.accountInput, branchId: otherBranch, accountIdentifier: 'SYNTHETIC-ACCOUNT-B' }, 'other'); assert.equal(account.statusCode, 201, account.body);
  const method = await api('POST', '/api/payments/methods', { ...f.methodInput, branchId: otherBranch, connectionId: account.json().id }, 'other'); assert.equal(method.statusCode, 201, method.body);
  const elsewhere = { methodId: method.json().id };

  const told = await ask(f, lead, { ...elsewhere, amount: '99.00' }, 'other');
  assert.equal(told.status, 409); assert.deepEqual(told.body, { error: 'PAYMENT_PROTECTED_HISTORY', message: 'PAYMENT_PROTECTED_HISTORY' }, 'only that a record exists');
  assert.deepEqual((await ask(f, lead, { ...elsewhere, amount: '25.00' }, 'other')).body, told.body, 'the answer does not change when the amount happens to be the same');
  assert.equal((await ask(f, lead, elsewhere, 'manager')).status, 404, 'the first branch no longer reaches the lead, and gets no hint either');
  const created = await ask(f, lead, { ...elsewhere, amount: '99.00', acknowledged: ['PAYMENT_PROTECTED_HISTORY'] }, 'other'); assert.equal(created.status, 201, JSON.stringify(created.body));
  const [kept] = await db`SELECT detail FROM audit_log WHERE action='BANK_TRANSFER_REQUESTED' AND target_id=${created.body.id}`;
  assert.deepEqual(Object.keys(kept!.detail).sort(), ['reference', 'warnings']); assert.deepEqual(kept!.detail.warnings, ['PAYMENT_PROTECTED_HISTORY']);
  assert.equal((await ask(f, lead2)).status, 201, 'a lead without such a record is not affected');

  // Test records say nothing about real money, and the other way round.
  assert.deepEqual(await db.begin((tx) => requireWarningsRead(tx, lead, 'LIVE', '25.00', 'EUR')), []);
  await assert.rejects(db.begin((tx) => requireWarningsRead(tx, lead, 'TEST', '25.00', 'EUR')), { code: 'PAYMENT_PROTECTED_HISTORY' });
});

test('A transfer with another amount is kept with its real amount, tells finance, and confirms nothing', async (t) => {
  const f = await bankFixture(t); const { db, lead, api } = f; const request = (await ask(f, lead)).body; const send = await feed(f);
  const untouched = async () => { for (const table of ['bank_transfer_confirmation', 'payment_record', 'enrollment']) assert.equal((await db.unsafe('SELECT count(*)::int AS n FROM ' + table))[0]!.n, 0, table); };
  const seen = { transactionId: 'BANK-SHOWS-24', amount: '24.00' };
  assert.equal((await confirm(f, lead, request, seen)).body.error, 'BANK_CONFIRMATION_MISMATCH', 'a wrong amount alone is still refused');
  assert.equal((await confirm(f, lead, request, { ...seen, recordDifference: true }, 'agent')).status, 403);
  assert.equal((await confirm(f, lead, request, { ...seen, recordDifference: true }, 'other')).status, 404);
  const recorded = await confirm(f, lead, request, { ...seen, recordDifference: true }, 'manager');
  assert.equal(recorded.status, 202, JSON.stringify(recorded.body)); assert.equal(recorded.body.requires_financial_review, true); assert.equal(recorded.body.settlement_state, 'AWAITING_SETTLEMENT');
  const proof = { ...seen, recordDifference: true, settledAt: f.approval(request).settledAt };
  assert.equal((await confirm(f, lead, request, proof, 'manager')).body.duplicate, true);
  assert.equal((await confirm(f, lead, request, { ...proof, amount: '23.00' }, 'manager')).body.error, 'BANK_CONFLICT_EVIDENCE_MISMATCH', 'recorded evidence is not rewritten');
  await send({ reference: request.reference, amount: '20.00', currency: 'EUR', settledAt: after(request.created_at) }); await untouched();

  const conflicts = (await get(f, `/api/leads/${lead}/bank-transfers/${request.id}/conflicts`)).items as { amount: string; review_code: string; source: string }[];
  assert.deepEqual(conflicts.map((item) => [item.source, item.amount, item.review_code]).sort(), [['AUTHORIZED_MANUAL', '24.00', 'BANK_CONFIRMATION_MISMATCH'], ['TRUSTED_FEED', '20.00', 'BANK_CONFIRMATION_MISMATCH']]);
  assert.equal((await db`SELECT count(*)::int AS n FROM operational_notification_source WHERE bank_request_id=${request.id}`)[0]!.n, 1, 'one notice for the request, not one for each piece of evidence');
  while (await processOneOperationalNotification(db));
  assert.equal((await db`SELECT count(*)::int AS n FROM notification_event WHERE event_type='INTEGRATION_ALERT'`)[0]!.n, 1);

  const list = await get(f, '/api/payments/bank-exceptions?paymentMode=TEST'); assert.equal(list.open, 2);
  assert.ok(list.items.every((item: { expectedAmount: string; leadId: string; reason: string }) => item.expectedAmount === '25.00' && item.leadId === lead && item.reason === 'BANK_CONFIRMATION_MISMATCH'));
  await assert.rejects(db`INSERT INTO bank_transfer_manual_conflict(request_id,transaction_id,settled_at,reason,bank_verified,actor_id,session_id,review_code,amount,currency)
    VALUES(${request.id},'SAME-MONEY',clock_timestamp(),'Not a difference',true,${f.users.manager!.id},${f.users.manager!.session},'BANK_CONFIRMATION_MISMATCH','25.00','EUR')`, /BANK_NON_SETTLEMENT_EVIDENCE_INVALID/);
  await assert.rejects(db`UPDATE bank_transfer_manual_conflict SET amount='25.00'`);
  assert.equal((await confirm(f, lead, request)).body.payment_state, 'CONFIRMED', 'the right transfer still confirms the request');
  assert.equal((await api('GET', '/api/payments/bank-exceptions', undefined, 'agent')).statusCode, 403);
});

test('Bank evidence that confirmed nothing waits in one list until somebody writes down what they found', async (t) => {
  const f = await bankFixture(t); const { db, lead, api } = f; const send = await feed(f); const request = (await ask(f, lead)).body; const root = '/api/payments/bank-exceptions';
  const open = async (actor = 'manager') => (await get(f, root + '?paymentMode=TEST', actor));
  const stranger = await send({ reference: 'BT-' + 'A'.repeat(32), amount: '70.00', currency: 'EUR', settledAt: after(request.created_at) });
  await send({ reference: request.reference, amount: '25.00', currency: 'EUR', settledAt: after(request.created_at, -60_000) });
  const waiting = await open(); assert.equal(waiting.open, 2); assert.deepEqual(waiting.items.map((item: { reason: string }) => item.reason), ['BANK_SETTLEMENT_PREDATES_REQUEST', 'BANK_REQUEST_NOT_FOUND']);
  const item = waiting.items[1]; assert.equal(item.transactionId, stranger.transactionId); assert.equal(item.leadId, null); assert.equal(item.retryable, false);
  assert.equal((await open('admin')).open, 2); assert.equal((await open('other')).open, 0); assert.equal((await open('foreign')).open, 0);
  assert.equal((await get(f, root)).open, 0, 'real records are listed apart from test records');
  const page = await get(f, root + '?paymentMode=TEST&limit=1'); assert.equal(page.items.length, 1);
  assert.equal((await get(f, root + '?paymentMode=TEST&limit=1&cursor=' + encodeURIComponent(page.nextCursor))).items[0].id, item.id);
  const dashboard = async (actor = 'manager') => (await get(f, '/api/dashboard?paymentMode=TEST', actor)).bankReview;
  assert.equal((await dashboard()).waiting, '2'); assert.equal(await dashboard('other'), null); assert.equal(await dashboard('agent'), null);

  const review = (body: object, actor = 'manager') => api('POST', `${root}/${item.id}/review`, { version: item.version, note: 'Payer called: transfer for another company', ...body }, actor);
  assert.equal((await review({}, 'agent')).statusCode, 403); assert.equal((await review({}, 'other')).statusCode, 404); assert.equal((await review({}, 'foreign')).statusCode, 404);
  assert.equal((await review({ version: item.version + 1 })).json().error, 'BANK_EVIDENCE_CHANGED'); assert.equal((await review({ note: '  ' })).statusCode, 400);
  const both = await Promise.all([review({}), review({})]); assert.deepEqual(both.map((one) => one.statusCode).sort(), [200, 201]);
  assert.equal((await review({}, 'admin')).json().error, 'BANK_EVIDENCE_ALREADY_REVIEWED');
  assert.equal((await open()).open, 1); assert.equal((await dashboard()).waiting, '1');
  const done = (await get(f, root + '?paymentMode=TEST&state=REVIEWED')).items; assert.equal(done.length, 1); assert.equal(done[0].reviewNote, 'Payer called: transfer for another company'); assert.equal(done[0].reviewedBy, 'manager');
  assert.equal((await db`SELECT count(*)::int AS n FROM audit_log WHERE action='BANK_EVIDENCE_REVIEWED'`)[0]!.n, 1);
  assert.equal((await db`SELECT count(*)::int AS n FROM payment_record`)[0]!.n, 0); await assert.rejects(db`UPDATE bank_evidence_review SET note='Rewritten'`); await assert.rejects(db`DELETE FROM bank_evidence_review`);

  // The notice failed again after another attempt: what was written down is about the earlier attempt.
  await db.begin(async (tx) => { await tx`SET LOCAL session_replication_role=replica`; await tx`UPDATE bank_settlement_job SET version=version+1,error_code='BANK_RECONCILIATION_FAILED',attempts=1 WHERE event_id=${item.id}`; });
  const returned = (await open()).items.find((one: { id: string }) => one.id === item.id); assert.equal(returned.retryable, true); assert.equal(returned.reviewNote, null);
  const retried = await api('POST', `/api/payments/bank-accounts/${f.accountId}/events/${item.id}/retry`, { version: returned.version, reason: 'The database was unavailable' }); assert.equal(retried.statusCode, 200, retried.body);
});

test('The oversight report matches a bank statement worked out by hand, and shows who did what', async (t) => {
  const f = await bankFixture(t); const { db, lead, lead2, api, accountId, branch, otherBranch } = f; const root = '/api/payments/bank-oversight';
  const request = async (id: string, amount: string, currency = 'EUR', actor = 'agent') => { const made = await ask(f, id, { amount, currency }, actor); assert.equal(made.status, 201, JSON.stringify(made.body)); return made.body; };
  const settle = async (id: string, of: Parameters<typeof confirm>[2], input: object, actor: string) => { const done = await confirm(f, id, of, input, actor); assert.equal(done.status, 200, JSON.stringify(done.body)); };
  const plain = await request(lead, '25.00'); await settle(lead, plain, { reason: '=HYPERLINK("http://example.test")' }, 'admin');
  await settle(lead2, await request(lead2, '40.00', 'EUR', 'admin'), {}, 'admin'); // asked for and confirmed by one person
  await settle(lead2, await request(lead2, '1000', 'JPY'), {}, 'manager'); // the manager also set up the receiving account
  const send = await feed(f);
  const automatic = await request(lead2, '12.50'); await send({ reference: automatic.reference, amount: '12.50', currency: 'EUR', settledAt: after(automatic.created_at) });
  const seen = await request(lead2, '30.10'); await settle(lead2, seen, { transactionId: 'BOTH-AGREE' }, 'admin');
  await send({ reference: seen.reference, amount: '30.10', currency: 'EUR', settledAt: after(seen.created_at), transactionId: 'BOTH-AGREE' });
  const doubtful = await request(lead2, '7.00'); await settle(lead2, doubtful, {}, 'admin');
  await send({ reference: doubtful.reference, amount: '8.00', currency: 'EUR', settledAt: after(doubtful.created_at) });
  const alone = await request(lead2, '3.00'); await settle(lead2, alone, {}, 'admin');

  const report = await get(f, root + '?paymentMode=TEST&period=TODAY');
  // By hand. EUR confirmed by a person: 25.00 + 40.00 + 30.10 + 7.00 + 3.00 = 105.10. By the bank's notice: 12.50. Still open: 8.00. Together 125.60.
  assert.deepEqual(report.accounts.map(({ accountId: id, name, accountIdentifier, branch: at, ...line }: Record<string, unknown>) => line), [
    { mode: 'TEST', currency: 'EUR', manualCount: 5, manualAmount: '105.10', feedCount: 1, feedAmount: '12.50', waitingCount: 1, waitingAmount: '8.00', statementAmount: '125.60' },
    { mode: 'TEST', currency: 'JPY', manualCount: 1, manualAmount: '1000', feedCount: 0, feedAmount: '0', waitingCount: 0, waitingAmount: '0', statementAmount: '1000' }]);
  assert.equal(report.total, 7); assert.equal(report.onePerson, 2, 'the 40.00 and the 1000');
  assert.equal(report.withoutBankEvidence, 5, '25.00, 40.00 and 1000 before any source existed, 7.00 with another amount, 3.00 without a notice');
  const of = (amount: string) => report.items.find((item: { amount: string }) => item.amount === amount);
  assert.deepEqual(['25.00', '40.00', '1000', '12.50', '30.10', '7.00', '3.00'].map((amount) => [amount, of(amount).bankEvidence, of(amount).samePerson, of(amount).accountBySamePerson]), [
    ['25.00', 'NO_SOURCE', false, false], ['40.00', 'NO_SOURCE', true, false], ['1000', 'NO_SOURCE', false, true], ['12.50', 'SAME', false, false],
    ['30.10', 'SAME', false, false], ['7.00', 'DIFFERENT', false, false], ['3.00', 'NOT_RECEIVED', false, false]]);
  assert.deepEqual([of('25.00').requestedBy, of('25.00').confirmedBy, of('12.50').confirmedBy, of('12.50').source], ['agent', 'admin', null, 'TRUSTED_FEED']);
  const amounts = async (query: string, actor = 'manager') => (await get(f, `${root}?paymentMode=TEST&period=TODAY&${query}`, actor)).items.map((item: { amount: string }) => item.amount);
  assert.deepEqual((await amounts('concern=ONE_PERSON')).sort(), ['1000', '40.00']); assert.equal((await amounts('concern=WITHOUT_BANK_EVIDENCE')).length, 5); assert.deepEqual(await amounts('source=TRUSTED_FEED'), ['12.50']);
  assert.deepEqual(await amounts('sort=AMOUNT'), ['40.00', '30.10', '25.00', '12.50', '7.00', '3.00', '1000'], 'amounts are compared within one currency');
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); assert.equal((await get(f, `${root}?paymentMode=TEST&period=CUSTOM&from=${yesterday}&to=${yesterday}`)).total, 0);
  assert.equal((await api('GET', `${root}?period=CUSTOM&from=${yesterday}`)).statusCode, 400);

  // Each branch reads its own statement; the organization reads every one.
  assert.deepEqual(await amounts('', 'other'), []); assert.deepEqual(await amounts('branchId=' + branch, 'other'), [], 'a manager cannot name another branch'); assert.deepEqual(await amounts('', 'foreign'), []);
  assert.equal((await amounts('branchId=' + branch, 'admin')).length, 7); assert.deepEqual(await amounts('branchId=' + otherBranch, 'admin'), []);
  assert.equal((await get(f, root + '?period=TODAY')).total, 0, 'test transfers never appear among the real ones');
  for (const path of [root, root + '/export']) assert.equal((await api('GET', path, undefined, 'agent')).statusCode, 403);

  const file = await api('GET', root + '/export?paymentMode=TEST&period=TODAY'); assert.equal(file.statusCode, 200, file.body); const lines = file.body.replace('\uFEFF', '').trim().split('\r\n');
  assert.equal(lines.length, 8); assert.match(lines[0]!, /^"?branch"?,"?account"?,/); assert.match(file.body, /"\t=HYPERLINK\(/, 'a spreadsheet reads the reason as text'); assert.doesNotMatch(file.body, /,"?=HYPERLINK/);
  assert.match(String(file.headers['content-disposition']), /^attachment; filename="bank-transfers-\d{4}-\d\d-\d\d-\d{4}-\d\d-\d\d\.csv"$/); assert.match(String(file.headers['cache-control']), /no-store/);
  const [written] = await db`SELECT detail FROM audit_log WHERE action='BANK_OVERSIGHT_EXPORTED'`; assert.equal(written!.detail.rows, 7);

  // Who touched the receiving account, newest first.
  const change = (input: object, version: number) => api('PUT', '/api/payments/bank-accounts/' + accountId, { name: f.accountInput.name, instructions: f.accountInput.instructions, active: true, version, reason: 'Checked with the bank', ...input });
  assert.equal((await change({ instructions: 'New wording' }, 1)).statusCode, 200); assert.equal((await change({ instructions: 'New wording', active: false }, 2)).statusCode, 200);
  const changes = (await get(f, root + '?paymentMode=TEST&period=TODAY')).accountChanges as { change: string; by: string }[];
  assert.deepEqual(changes.map((item) => [item.change, item.by]), [['ACCOUNT_DISABLED', 'manager'], ['ACCOUNT_INSTRUCTIONS_CHANGED', 'manager'], ['BANK_SOURCE_APPROVED', 'manager'], ['ACCOUNT_ADDED', 'manager']]);
  assert.equal((await change({ instructions: 'New wording' }, 3)).statusCode, 200);

  // A lead that moves takes its protected records out of both managers' reports, but not out of the organization's.
  await move(f, lead); assert.equal((await amounts('')).length, 6); assert.deepEqual(await amounts('', 'other'), []); assert.equal((await amounts('', 'admin')).length, 7);
  assert.doesNotMatch((await api('GET', root + '/export?paymentMode=TEST&period=TODAY')).body, new RegExp(plain.reference));
});

test('Upgrading finds the signed notices with another amount that nobody was told about', async (t) => {
  const f = await bankFixture(t); const { db, lead } = f; const request = (await ask(f, lead)).body; const send = await feed(f);
  await send({ reference: request.reference, amount: '20.00', currency: 'EUR', settledAt: after(request.created_at) }); const undo = new Error('undo');
  await assert.rejects(db.begin(async (tx) => {
    await tx`SET LOCAL client_min_messages TO warning`; await tx`SET LOCAL session_replication_role=replica`;
    await tx`DELETE FROM bank_financial_review`; await tx`DELETE FROM operational_notification_source`; await tx`SET LOCAL session_replication_role=origin`;
    await tx.unsafe(`DROP TABLE bank_evidence_review; DROP INDEX bank_confirmation_settled_idx,bank_settlement_job_attention_idx;
      ALTER TABLE bank_transfer_manual_conflict DROP CONSTRAINT bank_manual_conflict_money,DROP COLUMN amount,DROP COLUMN currency`);
    await tx.unsafe(await readFile('migrations/299_bank_evidence_oversight.sql', 'utf8'));
    assert.deepEqual((await tx`SELECT request_id FROM bank_financial_review`).map((row) => row.request_id), [request.id]);
    assert.equal((await tx`SELECT count(*)::int AS n FROM operational_notification_source WHERE bank_request_id=${request.id}`)[0]!.n, 1);
    throw undo;
  }), undo);
});
