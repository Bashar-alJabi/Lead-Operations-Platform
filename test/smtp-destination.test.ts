import assert from 'node:assert/strict';
import { test } from 'node:test';
import { smtpEmailAdapter, sendNotificationSmtp } from '../src/identity-email.js';
import { approvedSmtpHost, resolveSmtpDestination } from '../src/smtp-destination.js';

const relay = { host: 'SMTP.example.com.', port: 465, secure: true };
const approvals = 'smtp.example.com:465, smtp.example.com:587';

test('SMTP uses exact infrastructure approvals with the authorized TLS mode and submission port', () => {
  assert.equal(approvedSmtpHost(relay, approvals), 'smtp.example.com');
  assert.equal(approvedSmtpHost({ ...relay, port: 587, secure: false }, approvals), 'smtp.example.com');
  for (const input of [
    { ...relay, host: 'other.example.com' },
    { ...relay, host: '127.0.0.1' },
    { ...relay, host: 'smtp.example.com.example.net' },
    { ...relay, port: 25, secure: false },
    { ...relay, port: 465, secure: false },
    { ...relay, port: 587, secure: true },
  ]) assert.throws(() => approvedSmtpHost(input, approvals), /SMTP_DESTINATION_NOT_APPROVED/);
  assert.throws(() => approvedSmtpHost(relay, ''), /SMTP_DESTINATION_NOT_APPROVED/);
});

test('SMTP checks every fresh IPv4 and IPv6 answer before returning one address with the TLS hostname', async () => {
  const available = ['93.184.215.14', '2606:4700:4700::1111'];
  assert.deepEqual(await resolveSmtpDestination(relay, async host => {
    assert.equal(host, 'smtp.example.com');
    return available;
  }, approvals), { address: available[0], hostname: 'smtp.example.com' });
  for (const address of [
    '0.0.0.0', '127.0.0.2', '10.0.0.3', '172.20.0.1', '192.168.1.2', '100.100.100.200',
    '169.254.169.254', '192.0.2.2', '198.18.1.1', '224.0.0.1', '255.255.255.255',
    '::1', 'fc00::1', 'fe80::1', '::ffff:192.168.1.2', '64:ff9b::a00:1', '2001:db8::1', 'ff02::1',
  ]) {
    await assert.rejects(resolveSmtpDestination(relay, async () => [...available, address], approvals),
      /SMTP_DESTINATION_NOT_APPROVED/, address);
  }
  await assert.rejects(resolveSmtpDestination(relay, async () => [], approvals), /SMTP_DESTINATION_NOT_APPROVED/);
  await assert.rejects(resolveSmtpDestination(relay, async () => assert.fail('Unapproved hostname reached DNS'), ''),
    /SMTP_DESTINATION_NOT_APPROVED/);
});

test('production SMTP adapters deny verification and both delivery paths when approval is absent', async t => {
  const previous = process.env.SMTP_ALLOWED_DESTINATIONS;
  t.after(() => {
    if (previous === undefined) delete process.env.SMTP_ALLOWED_DESTINATIONS;
    else process.env.SMTP_ALLOWED_DESTINATIONS = previous;
  });
  process.env.SMTP_ALLOWED_DESTINATIONS = '';
  const settings = { ...relay, username: 'synthetic', fromAddress: 'sender@example.test' };
  const message = { to: 'receiver@example.test', subject: 'Synthetic test', text: 'Synthetic only' };
  await assert.rejects(smtpEmailAdapter.verify(settings, 'synthetic'), /SMTP_DESTINATION_NOT_APPROVED/);
  await assert.rejects(smtpEmailAdapter.send(settings, 'synthetic', message), /SMTP_DESTINATION_NOT_APPROVED/);
  await assert.rejects(sendNotificationSmtp(settings, 'synthetic', message), /SMTP_DESTINATION_NOT_APPROVED/);
});
