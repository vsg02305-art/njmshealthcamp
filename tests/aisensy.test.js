import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-aisensy-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
process.env.AISENSY_API_KEY = 'test-aisensy-key';
process.env.AISENSY_CAMPAIGN_NAME = 'Camp General';
process.env.AISENSY_REGISTRATION_CAMPAIGN_NAME = 'Camp Registration';
process.env.AISENSY_REGISTRATION_TEMPLATE_PARAMS = '{firstName},{token},{specialty},{event}';
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;

const { createApp } = await import('../server/app.js');

test('registration sends automatically through an AiSensy API campaign', async (t) => {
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
  const saved = await saveRes.json();
  assert.equal(saved.notificationProvider.mode, 'aisensy');
  assert.equal(saved.notificationProvider.label, 'AiSensy WhatsApp API');
  assert.deepEqual(saved.notificationProvider.requiredEnv, ['AISENSY_API_KEY', 'AISENSY_CAMPAIGN_NAME']);

  const aisensyCalls = [];
  let failNextAiSensy = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('backend.aisensy.com/campaign/t1/api/v2')) {
      aisensyCalls.push(JSON.parse(options.body));
      if (failNextAiSensy) {
        return new Response(JSON.stringify({ result: false, message: 'Simulated campaign outage' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ result: true, message: 'Message sent successfully', messageId: 'ai-msg-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(url, options);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const registration = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'AiSensy Patient',
      age: 38,
      gender: 'Male',
      phone: '9876500011',
      address: '21 Test Street, Nagpur',
      specialty: 'ent',
      symptoms: 'Ear pain',
      slotId: 'S1',
    }),
  });
  assert.equal(registration.status, 201);
  const registered = await registration.json();
  assert.equal(registered.notification.status, 'sent');
  assert.equal(registered.notification.provider, 'aisensy');
  assert.ok(registered.notification.id);
  assert.equal(aisensyCalls.length, 1);
  assert.equal(aisensyCalls[0].apiKey, 'test-aisensy-key');
  assert.equal(aisensyCalls[0].campaignName, 'Camp Registration');
  assert.equal(aisensyCalls[0].destination, '919876500011');
  assert.equal(aisensyCalls[0].userName, 'AiSensy Patient');
  assert.equal(aisensyCalls[0].source, 'NJMS Arogya Health Camp 2026');
  assert.equal(aisensyCalls[0].templateParams.length, 4);
  assert.equal(aisensyCalls[0].templateParams[0], 'AiSensy');
  assert.equal(aisensyCalls[0].templateParams[1], String(registered.registration.token));
  assert.ok(aisensyCalls[0].templateParams[2].length > 0);
  assert.equal(aisensyCalls[0].templateParams[3], 'NJMS Arogya Health Camp 2026');

  const bootstrap = await fetch(`${base}/api/public/bootstrap`).then((res) => res.json());
  assert.equal(bootstrap.notificationProvider.mode, 'aisensy');
  assert.equal(bootstrap.notificationProvider.manual, false);
  assert.equal(bootstrap.notificationProvider.senderNumber, '+919021998667');
  assert.equal(bootstrap.whatsapp.mode, 'aisensy');
  assert.equal(bootstrap.whatsapp.configured, true);
  assert.equal(bootstrap.whatsapp.autoSend, true);
  assert.equal(bootstrap.whatsapp.sender, '+919021998667');
  assert.ok(!JSON.stringify(bootstrap).includes('test-aisensy-key'));

  failNextAiSensy = true;
  const failedRegistration = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Retry Patient',
      age: 44,
      gender: 'Female',
      phone: '9876500012',
      address: '22 Test Street, Nagpur',
      specialty: 'ent',
      symptoms: 'Blocked nose',
      slotId: 'S1',
    }),
  });
  assert.equal(failedRegistration.status, 201);
  const failedRegistered = await failedRegistration.json();
  assert.equal(failedRegistered.notification.status, 'failed');
  assert.equal(failedRegistered.notification.provider, 'aisensy');
  const failedId = failedRegistered.notification.id;
  failNextAiSensy = false;
  assert.equal(aisensyCalls.length, 2);

  const unauthorizedBulk = await fetch(`${base}/api/staff/outbox/retry-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [failedId] }),
  });
  assert.equal(unauthorizedBulk.status, 401);

  const bulkRetryRes = await fetch(`${base}/api/staff/outbox/retry-batch`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ ids: [failedId, registered.notification.id] }),
  });
  assert.equal(bulkRetryRes.status, 200);
  const bulkRetry = await bulkRetryRes.json();
  assert.equal(bulkRetry.processed, 1);
  assert.equal(bulkRetry.sent, 1);
  assert.equal(bulkRetry.failed, 0);
  assert.equal(bulkRetry.skipped, 1);
  assert.equal(bulkRetry.notifications.length, 1);
  assert.equal(bulkRetry.notifications[0].id, failedId);
  assert.equal(bulkRetry.notifications[0].status, 'sent');
  assert.equal(aisensyCalls.length, 3);
  assert.equal(aisensyCalls[2].destination, '919876500012');
  assert.equal(aisensyCalls[2].campaignName, 'Camp Registration');

  const outbox = await fetch(`${base}/api/staff/outbox`, {
    headers: { 'x-staff-token': token },
  }).then((res) => res.json());
  assert.equal(outbox.outbox.find((r) => r.id === failedId).status, 'sent');
  assert.equal(outbox.outbox.find((r) => r.id === registered.notification.id).status, 'sent');
});
