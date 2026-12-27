import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-public-tokens-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { registerPatient } = await import('../server/domain.js');
const { getState, resetStoreForTests } = await import('../server/store.js');
const { createApp } = await import('../server/app.js');

function freshState() {
  resetStoreForTests();
  const state = getState();
  state.patients = [];
  state.outbox = [];
  state.tokenSeq = 0;
  state.slotCapacities = {};
  state.publicView = 'queue';
  state.registrationOpen = true;
  state.maxConcurrentInProgress = 1;
  return state;
}

function seedEntPatients(count) {
  const state = freshState();
  for (let i = 0; i < count; i += 1) {
    const result = registerPatient(state, {
      name: `Patient ${i + 1}`,
      age: 30 + i,
      gender: 'Male',
      phone: `987652000${i + 1}`,
      address: `${i + 1} Test Street, Nagpur`,
      specialties: ['ent'],
      slotId: 'S1',
    });
    assert.equal(result.ok, true);
  }
  return state;
}

async function startServer(t) {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '0.0.0.0', () => resolve(instance));
  });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function staffHeaders(base) {
  const login = await fetch(`${base}/api/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: process.env.STAFF_PASSCODE }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  return { 'Content-Type': 'application/json', 'x-staff-token': token };
}

test('public live status shows every in-progress token and every completed token', async (t) => {
  seedEntPatients(5);
  const base = await startServer(t);
  const headers = await staffHeaders(base);

  const update = await fetch(`${base}/api/staff/state`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ maxConcurrentInProgress: 3 }),
  });
  assert.equal(update.status, 200);

  for (let expectedToken = 1; expectedToken <= 3; expectedToken += 1) {
    const calledRes = await fetch(`${base}/api/staff/queue/next`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ specialty: 'ent' }),
    });
    assert.equal(calledRes.status, 200);
    assert.equal((await calledRes.json()).patient.token, expectedToken);
  }

  for (let index = 0; index < 2; index += 1) {
    const patient = getState().patients.find((item) => item.token === index + 1);
    const completeRes = await fetch(`${base}/api/staff/patients/${patient.id}/complete`, {
      method: 'POST',
      headers,
    });
    assert.equal(completeRes.status, 200);
  }

  const calledRes = await fetch(`${base}/api/staff/queue/next`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ specialty: 'ent' }),
  });
  assert.equal(calledRes.status, 200);
  assert.equal((await calledRes.json()).patient.token, 4);

  const publicStatus = await (await fetch(`${base}/api/public/status`)).json();

  assert.equal(publicStatus.inProgress, 2);
  assert.deepEqual(
    publicStatus.inProgressPatients.map((p) => p.token).sort((a, b) => a - b),
    [3, 4],
  );
  for (const active of publicStatus.inProgressPatients) {
    assert.equal(typeof active.token, 'number');
    assert.ok(typeof active.maskedName === 'string' && active.maskedName.length > 0);
    assert.match(active.maskedName, /\*/);
    assert.equal('phone' in active, false);
    assert.equal('address' in active, false);
    assert.equal('name' in active, false);
  }

  assert.equal(publicStatus.completed, 2);
  assert.equal(publicStatus.completedPatients.length, 2);
  assert.deepEqual(
    publicStatus.completedPatients.map((p) => p.token),
    [2, 1],
  );
  for (const completed of publicStatus.completedPatients) {
    assert.match(completed.maskedName, /\*/);
    assert.equal(completed.specialtyLabel, 'ENT');
    assert.equal(typeof completed.completedAt, 'string');
    assert.ok(completed.completedAt.length > 0);
    assert.equal('phone' in completed, false);
    assert.equal('address' in completed, false);
    assert.equal('name' in completed, false);
  }

  assert.equal(publicStatus.patients.length, 5);
  assert.deepEqual(
    publicStatus.patients.map((p) => `${p.token}:${p.status}`),
    ['1:completed', '2:completed', '3:in-progress', '4:in-progress', '5:waiting'],
  );

  const serialized = JSON.stringify(publicStatus.completedPatients);
  assert.equal(serialized.includes('Patient 1'), false);
  assert.equal(serialized.includes('Patient 2'), false);
  assert.equal(serialized.includes('9876520001'), false);
  assert.equal(serialized.includes('Test Street'), false);
});
