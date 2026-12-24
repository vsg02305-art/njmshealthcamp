import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-notification-test-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
process.env.WHATSAPP_PROVIDER = 'wa_link';
delete process.env.NOTIFICATION_TEST_RECIPIENT;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;

const { notificationProvider, notificationTestRecipient } = await import('../server/notifications.js');
const { EVENT, SLOTS } = await import('../server/constants.js');
const { createApp } = await import('../server/app.js');

test('test recipient defaults to the configured camp number in manual mode', () => {
  const provider = notificationProvider();
  assert.equal(provider.mode, 'wa_link');
  assert.equal(notificationTestRecipient(), '+15559564183');
});

test('staff test send queues the four-variable registration template as a wa.me message', async (t) => {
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
  assert.equal(payload.notification.status, 'manual');
  assert.equal(payload.notification.provider, 'wa_link');
  assert.equal(payload.provider.mode, 'wa_link');
  assert.match(payload.notification.link, /^https:\/\/wa\.me\/15559564183\?text=/);

  const expectedMessage = [
    'प्रिय Test Patient,',
    '',
    'नागपुर जिला माहेश्वरी सभा आरोग्य हेल्थ कैंप के लिए पंजीकरण करने हेतु आपका धन्यवाद।',
    '',
    'आपके पंजीकरण का विवरण निम्नानुसार है:',
    '',
    'पंजीकरण क्रमांक: TEST',
    `दिनांक: ${EVENT.date}`,
    `समय स्लॉट: ${SLOTS[0].label}`,
    'स्थान: https://share.google/M9wrJBntiDWykITBZ',
    '',
    'कैंप के सुचारू संचालन एवं प्रतीक्षा समय को कम करने के लिए आपसे अनुरोध है कि कृपया निर्धारित समय स्लॉट के अनुसार ही कैंप स्थल पर पहुंचें।',
    '',
    'यदि आपको अपने समय स्लॉट में किसी प्रकार का परिवर्तन करना हो, तो कृपया नीचे दिए गए नंबर पर संपर्क करें:',
    '',
    'वरुण गांधी – 9975768995',
    '',
    'आपके सहयोग के लिए धन्यवाद।',
    '',
    'सादर,',
    'नागपुर जिला माहेश्वरी सभा',
  ].join('\n');
  assert.equal(payload.notification.body, expectedMessage);

  const outbox = await fetch(`${base}/api/staff/outbox`, {
    headers: { 'x-staff-token': token },
  }).then((r) => r.json());
  assert.equal(outbox.testRecipient, '+15559564183');
  assert.equal(outbox.outbox[0].patientId, 'notification-test');
  assert.equal(outbox.outbox[0].to, '+15559564183');
  assert.equal(outbox.outbox[0].status, 'manual');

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
  assert.equal(savedTest.notification.status, 'manual');

  const customRes = await fetch(`${base}/api/staff/notifications/test`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ recipient: '9876500088' }),
  });
  assert.equal(customRes.status, 200);
  const customPayload = await customRes.json();
  assert.equal(customPayload.testRecipient, '+919876500088');
  assert.equal(customPayload.notification.to, '+919876500088');
  assert.equal(customPayload.notification.status, 'manual');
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
