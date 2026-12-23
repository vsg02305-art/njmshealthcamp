import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-meta-cloud-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
process.env.WHATSAPP_PROVIDER = 'meta';
process.env.WHATSAPP_CLOUD_TOKEN = 'test-meta-token';
process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
process.env.WHATSAPP_TEMPLATE_LANGUAGE = 'hi';
process.env.WHATSAPP_CLOUD_REGISTRATION_TEMPLATE_NAME = 'njms_registration_confirmation';
process.env.NOTIFICATION_TEST_RECIPIENT = '9876500999';
// AiSensy credentials remain present to prove the explicit provider override wins.
process.env.AISENSY_API_KEY = 'test-aisensy-key';
process.env.AISENSY_CAMPAIGN_NAME = 'Ignored AiSensy Campaign';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;

const { notificationProvider, publicProviderStatus } = await import('../server/notifications.js');
const { EVENT, SLOTS } = await import('../server/constants.js');
const { createApp } = await import('../server/app.js');

test('explicit WHATSAPP_PROVIDER=meta overrides configured AiSensy credentials', () => {
  const provider = notificationProvider();
  assert.equal(provider.mode, 'meta');
  assert.equal(provider.preferredMode, 'meta');
  assert.equal(provider.manual, false);
  assert.equal(provider.metaPhoneId, '1234567890');
  assert.equal(provider.templateLang, 'hi');
  assert.equal(provider.templateNames.registration_confirmation, 'njms_registration_confirmation');
  assert.deepEqual(provider.missing, []);

  const status = publicProviderStatus();
  assert.equal(status.mode, 'meta');
  assert.equal(status.label, 'WhatsApp Cloud API (Meta)');
  assert.deepEqual(status.requiredEnv, ['WHATSAPP_CLOUD_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']);
  assert.ok(!JSON.stringify(status).includes('test-meta-token'));
  assert.ok(!JSON.stringify(status).includes('test-aisensy-key'));
});

test('registration sends an approved Meta template to the recipient number', async (t) => {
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

  const metaCalls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('graph.facebook.com/')) {
      metaCalls.push({ url: String(url), options, body: JSON.parse(options.body) });
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.test-1' }] }), {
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
      name: 'Meta Patient',
      age: 36,
      gender: 'Female',
      phone: '9876500021',
      address: '31 Test Street, Nagpur',
      specialty: 'ent',
      symptoms: 'Ear pain',
      slotId: 'S1',
    }),
  });
  assert.equal(registration.status, 201);
  const registered = await registration.json();
  assert.equal(registered.notification.status, 'sent');
  assert.equal(registered.notification.provider, 'meta');
  assert.equal(registered.notification.providerSid, 'wamid.test-1');
  assert.equal(metaCalls.length, 1);
  assert.match(metaCalls[0].url, /\/1234567890\/messages$/);
  assert.equal(metaCalls[0].options.headers.Authorization, 'Bearer test-meta-token');
  assert.equal(metaCalls[0].body.messaging_product, 'whatsapp');
  assert.equal(metaCalls[0].body.to, '919876500021');
  assert.equal(metaCalls[0].body.type, 'template');
  assert.equal(metaCalls[0].body.template.name, 'njms_registration_confirmation');
  assert.equal(metaCalls[0].body.template.language.code, 'hi');
  assert.deepEqual(
    metaCalls[0].body.template.components[0].parameters.map((item) => item.text),
    ['Meta Patient', String(registered.registration.token), EVENT.date, SLOTS[0].label],
  );

  const testRes = await fetch(`${base}/api/staff/notifications/test`, {
    method: 'POST',
    headers: auth,
    body: '{}',
  });
  assert.equal(testRes.status, 200);
  const testPayload = await testRes.json();
  assert.equal(testPayload.testRecipient, '+919876500999');
  assert.equal(testPayload.notification.status, 'sent');
  assert.equal(testPayload.provider.mode, 'meta');
});
