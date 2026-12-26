import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-departments-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { createApp } = await import('../server/app.js');
const { resetStoreForTests } = await import('../server/store.js');

test('staff can stop and reopen department registration and closed departments are hidden and rejected publicly', async (t) => {
  resetStoreForTests();
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '0.0.0.0', () => resolve(instance));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const login = await fetch(`${base}/api/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: process.env.STAFF_PASSCODE }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const staffHeaders = { 'Content-Type': 'application/json', 'x-staff-token': token };

  const initialBoot = await (await fetch(`${base}/api/public/bootstrap`)).json();
  assert.equal(initialBoot.state.closedSpecialties, null);

  const stopSkin = await fetch(`${base}/api/staff/state`, {
    method: 'PUT',
    headers: staffHeaders,
    body: JSON.stringify({ closedSpecialties: ['skin'] }),
  });
  assert.equal(stopSkin.status, 200);
  const stoppedOverview = await stopSkin.json();
  assert.deepEqual(stoppedOverview.state.closedSpecialties, ['skin']);
  assert.equal(stoppedOverview.specialties.some((sp) => sp.id === 'skin'), true);

  const boot = await fetch(`${base}/api/public/bootstrap`);
  assert.equal(boot.status, 200);
  const bootData = await boot.json();
  assert.deepEqual(bootData.state.closedSpecialties, ['skin']);
  assert.deepEqual(
    bootData.specialties.map((sp) => sp.id),
    ['ent', 'pulmo'],
  );

  const closedRegistration = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Closed Dept Patient',
      age: 34,
      gender: 'Female',
      phone: '9876500044',
      address: '14 Test Street, Nagpur',
      specialties: ['skin'],
      slotId: 'S1',
    }),
  });
  assert.equal(closedRegistration.status, 400);
  const closedError = await closedRegistration.json();
  assert.match(closedError.error, /closed/i);

  const mixedRegistration = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Mixed Dept Patient',
      age: 36,
      gender: 'Male',
      phone: '9876500045',
      address: '15 Test Street, Nagpur',
      specialties: ['ent', 'skin'],
      slotId: 'S2',
    }),
  });
  assert.equal(mixedRegistration.status, 400);

  const openRegistration = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Open Dept Patient',
      age: 38,
      gender: 'Male',
      phone: '9876500046',
      address: '16 Test Street, Nagpur',
      specialties: ['ent'],
      slotId: 'S2',
    }),
  });
  assert.equal(openRegistration.status, 201);

  const invalid = await fetch(`${base}/api/staff/state`, {
    method: 'PUT',
    headers: staffHeaders,
    body: JSON.stringify({ closedSpecialties: ['not-a-department'] }),
  });
  assert.equal(invalid.status, 400);

  const reopen = await fetch(`${base}/api/staff/state`, {
    method: 'PUT',
    headers: staffHeaders,
    body: JSON.stringify({ closedSpecialties: [] }),
  });
  assert.equal(reopen.status, 200);
  assert.deepEqual((await reopen.json()).state.closedSpecialties, []);

  const bootAfterReopen = await fetch(`${base}/api/public/bootstrap`);
  const reopenedData = await bootAfterReopen.json();
  assert.equal(reopenedData.state.closedSpecialties, null);
  assert.deepEqual(
    reopenedData.specialties.map((sp) => sp.id),
    ['ent', 'skin', 'pulmo'],
  );
});
