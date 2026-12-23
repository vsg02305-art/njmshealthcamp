import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-notification-test-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
process.env.AISENSY_API_KEY = 'test-aisensy-key';
process.env.AISENSY_REGISTRATION_CAMPAIGN_NAME = 'Camp Registration';
// Deliberately stale legacy order that used to be copied into Settings.
process.env.AISENSY_REGISTRATION_TEMPLATE_PARAMS = '{firstName},{token},{event},{slot},{specialty},{date},{venue}';
delete process.env.NOTIFICATION_TEST_RECIPIENT;
delete process.env.AISENSY_CAMPAIGN_NAME;
delete process.env.AISENSY_TEMPLATE_PARAMS;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;

const { notificationProvider, notificationTestRecipient } = await import('../server/notifications.js');
const { EVENT, SLOTS } = await import('../server/constants.js');
const { createApp } = await import('../server/app.js');

test('stale registration template override is ignored and the test recipient is configured', () => {
  const provider = notificationProvider();
  assert.equal(provider.mode, 'aisensy');
  assert.equal(provider.templateParams.registration_confirmation, '{name},{token},{date},{slot}');
  assert.equal(notificationTestRecipient(), '+15559564183');
});

test('staff test send delivers the four-variable registration template to the configured number', async (t) => {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '0.0.0.0', () => resolve(s));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const loginRes = await fetch(`${base}/api/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'test-staff-pass' }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = await loginRes.json();
  const auth = { 'Content-Type': 'application/json', 'x-staff-token': token };

  const saveRes = await fetch(`${base}/api/staff/whatsapp`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ number: '9021998667', autoSend: true }),
  });
  assert.equal(saveRes.status, 200);

  const aisensyCalls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('backend.aisensy.com/campaign/t1/api/v2')) {
      aisensyCalls.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ result: true, message: 'Message sent successfully', messageId: 'test-msg-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(url, options);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const unauthorized = await fetch(`${base}/api/staff/notifications/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(unauthorized.status, 401);

  const res = await fetch(`${base}/api/staff/notifications/test`, {
    method: 'POST',
    headers: auth,
    body: '{}',
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.testRecipient, '+15559564183');
  assert.equal(payload.notification.to, '+15559564183');
  assert.equal(payload.notification.status, 'sent');
  assert.equal(payload.notification.providerSid, 'test-msg-1');
  assert.equal(payload.notification.providerResponse.submittedMessageId, 'test-msg-1');
  assert.equal(payload.notification.providerResponse.httpStatus, 200);
  assert.equal(payload.provider.mode, 'aisensy');
  assert.equal(aisensyCalls.length, 1);
  assert.equal(aisensyCalls[0].destination, '15559564183');
  assert.equal(aisensyCalls[0].campaignName, 'Camp Registration');
  assert.deepEqual(aisensyCalls[0].templateParams, [
    'Test Patient',
    'TEST',
    EVENT.date,
    SLOTS[0].label,
  ]);

  const outbox = await fetch(`${base}/api/staff/outbox`, {
    headers: { 'x-staff-token': token },
  }).then((r) => r.json());
  assert.equal(outbox.testRecipient, '+15559564183');
  assert.equal(outbox.outbox[0].patientId, 'notification-test');
  assert.equal(outbox.outbox[0].to, '+15559564183');
  assert.equal(outbox.outbox[0].status, 'sent');

  const unauthorizedSave = await fetch(`${base}/api/staff/notifications/test-recipient`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: '9876500099' }),
  });
  assert.equal(unauthorizedSave.status, 401);

  const invalidSave = await fetch(`${base}/api/staff/notifications/test-recipient`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ recipient: 'abc' }),
  });
  assert.equal(invalidSave.status, 400);

  const saveTestRecipient = await fetch(`${base}/api/staff/notifications/test-recipient`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ recipient: '9876500099' }),
  });
  assert.equal(saveTestRecipient.status, 200);
  const savedTestPayload = await saveTestRecipient.json();
  assert.equal(savedTestPayload.testRecipient, '+919876500099');
  assert.equal(savedTestPayload.testRecipientSaved, '+919876500099');

  const waSaveAgain = await fetch(`${base}/api/staff/whatsapp`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ number: '9021998667', autoSend: true }),
  });
  assert.equal(waSaveAgain.status, 200);
  const waSaveAgainPayload = await waSaveAgain.json();
  assert.equal(waSaveAgainPayload.whatsapp.testRecipient, '+919876500099');

  const savedOutbox = await fetch(`${base}/api/staff/outbox`, {
    headers: { 'x-staff-token': token },
  }).then((r) => r.json());
  assert.equal(savedOutbox.testRecipient, '+919876500099');
  assert.equal(savedOutbox.testRecipientSaved, '+919876500099');

  const savedTestRes = await fetch(`${base}/api/staff/notifications/test`, {
    method: 'POST',
    headers: auth,
    body: '{}',
  });
  assert.equal(savedTestRes.status, 200);
  const savedTest = await savedTestRes.json();
  assert.equal(savedTest.testRecipient, '+919876500099');
  assert.equal(savedTest.notification.to, '+919876500099');
  assert.equal(savedTest.notification.status, 'sent');
  assert.equal(aisensyCalls.length, 2);
  assert.equal(aisensyCalls[1].destination, '919876500099');

  const customRes = await fetch(`${base}/api/staff/notifications/test`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ recipient: '9876500088' }),
  });
  assert.equal(customRes.status, 200);
  const customPayload = await customRes.json();
  assert.equal(customPayload.testRecipient, '+919876500088');
  assert.equal(customPayload.notification.to, '+919876500088');
  assert.equal(customPayload.notification.status, 'sent');
  assert.equal(aisensyCalls.length, 3);
  assert.equal(aisensyCalls[2].destination, '919876500088');
  const updatedOutbox = await fetch(`${base}/api/staff/outbox`, {
    headers: { 'x-staff-token': token },
  }).then((r) => r.json());
  assert.equal(updatedOutbox.testRecipient, '+919876500099');
  assert.equal(updatedOutbox.testRecipientSaved, '+919876500099');
  assert.equal(updatedOutbox.outbox[0].to, '+919876500088');

  const resetTestRecipient = await fetch(`${base}/api/staff/notifications/test-recipient`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ recipient: '' }),
  });
  assert.equal(resetTestRecipient.status, 200);
  const resetPayload = await resetTestRecipient.json();
  assert.equal(resetPayload.testRecipient, '+15559564183');
  assert.equal(resetPayload.testRecipientSaved, '');
  const resetOutbox = await fetch(`${base}/api/staff/outbox`, {
    headers: { 'x-staff-token': token },
  }).then((r) => r.json());
  assert.equal(resetOutbox.testRecipient, '+15559564183');
  assert.equal(resetOutbox.testRecipientSaved, '');
});
