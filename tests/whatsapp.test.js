import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-whatsapp-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
process.env.TWILIO_ACCOUNT_SID = 'ACtest';
process.env.TWILIO_AUTH_TOKEN = 'test-token';
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { normalizeWhatsAppNumber } = await import('../server/whatsapp.js');
const { createApp } = await import('../server/app.js');

test('WhatsApp number normalization accepts Indian and international formats', () => {
  assert.deepEqual(normalizeWhatsAppNumber('98765 43210'), { ok: true, number: '+919876543210' });
  assert.deepEqual(normalizeWhatsAppNumber('09876543210'), { ok: true, number: '+919876543210' });
  assert.deepEqual(normalizeWhatsAppNumber('+91 (98765)-43210'), { ok: true, number: '+919876543210' });
  assert.deepEqual(normalizeWhatsAppNumber('+1 415 555 2671'), { ok: true, number: '+14155552671' });
  assert.deepEqual(normalizeWhatsAppNumber(''), { ok: true, number: '' });
  assert.equal(normalizeWhatsAppNumber('abc').ok, false);
  assert.equal(normalizeWhatsAppNumber('12345').ok, false);
});

test('client ships the iOS zoom lock markup and CSS', () => {
  const html = fs.readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
  assert.match(html, /user-scalable=0/);
  assert.match(html, /maximum-scale=1/);
  assert.match(html, /gesturestart/);
  assert.match(html, /passive: false/);
  const css = fs.readFileSync(new URL('../client/src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /touch-action:\s*pan-x pan-y/);
  const staff = fs.readFileSync(new URL('../client/src/staff.jsx', import.meta.url), 'utf8');
  assert.match(staff, /WhatsApp Notifications/);
  assert.match(staff, /\/api\/staff\/whatsapp/);
});

test('staff saves WhatsApp number and registration sends automatically through Twilio', async (t) => {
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

  const unauthorized = await fetch(`${base}/api/staff/whatsapp`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ number: '9876543210', autoSend: true }),
  });
  assert.equal(unauthorized.status, 401);

  const invalid = await fetch(`${base}/api/staff/whatsapp`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ number: 'not-a-number', autoSend: true }),
  });
  assert.equal(invalid.status, 400);

  const saveRes = await fetch(`${base}/api/staff/whatsapp`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ number: '98765 43210', autoSend: true }),
  });
  assert.equal(saveRes.status, 200);
  const saved = await saveRes.json();
  assert.equal(saved.whatsapp.number, '+919876543210');
  assert.equal(saved.whatsapp.autoSend, true);
  assert.equal(saved.notificationProvider.mode, 'twilio');
  assert.equal(saved.notificationProvider.senderNumber, '+919876543210');

  const persisted = JSON.parse(fs.readFileSync(path.join(dataDir, 'camp.json'), 'utf8'));
  assert.equal(persisted.whatsapp.number, '+919876543210');

  const twilioCalls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('api.twilio.com')) {
      twilioCalls.push({ url: String(url), body: new URLSearchParams(options.body) });
      return new Response(JSON.stringify({ sid: 'SM-test-1', status: 'queued' }), {
        status: 201,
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
      name: 'Test Patient',
      age: 35,
      gender: 'Male',
      phone: '9876500001',
      address: '12 Test Street, Nagpur',
      specialty: 'ent',
      symptoms: 'Cough',
      slotId: 'S1',
    }),
  });
  assert.equal(registration.status, 201);
  const registered = await registration.json();
  assert.equal(registered.notification.status, 'sent');
  assert.equal(registered.notification.provider, 'twilio');
  assert.equal(twilioCalls.length, 1);
  assert.equal(twilioCalls[0].body.get('From'), 'whatsapp:+919876543210');
  assert.match(twilioCalls[0].body.get('To'), /^whatsapp:\+919876500001$/);
  const body = twilioCalls[0].body.get('Body');
  assert.match(body, /^प्रिय Test Patient,/);
  assert.match(body, /नागपुर जिला माहेश्वरी सभा आरोग्य हेल्थ कैंप/);
  assert.match(body, /पंजीकरण क्रमांक: 1/);
  assert.match(body, /दिनांक: Sunday, 27 December 2026/);
  assert.match(body, /समय स्लॉट: 9:00 AM – 10:00 AM/);
  assert.match(body, /स्थान: https:\/\/share\.google\/M9wrJBntiDWykITBZ/);
  assert.match(body, /वरुण गांधी – 9975768995/);

  const offRes = await fetch(`${base}/api/staff/whatsapp`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ number: '+919876543210', autoSend: false }),
  });
  assert.equal(offRes.status, 200);
  assert.equal((await offRes.json()).whatsapp.autoSend, false);

  const second = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Second Patient',
      age: 42,
      gender: 'Female',
      phone: '9876500002',
      address: '14 Test Street, Nagpur',
      specialty: 'skin',
      symptoms: '',
      slotId: 'S1',
    }),
  });
  assert.equal(second.status, 201);
  const secondData = await second.json();
  assert.equal(secondData.notification.status, 'manual');
  assert.equal(twilioCalls.length, 1);
});
