import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-multi-progress-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { registerPatient, buildPublicStatus } = await import('../server/domain.js');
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

function seedEntPatients() {
  const state = freshState();
  const patients = [];
  for (let i = 0; i < 4; i += 1) {
    const result = registerPatient(state, {
      name: `Patient ${i + 1}`,
      age: 30 + i,
      gender: 'Male',
      phone: `987651000${i + 1}`,
      address: `${i + 1} Test Street, Nagpur`,
      specialties: ['ent'],
      slotId: 'S1',
    });
    assert.equal(result.ok, true);
    patients.push(result.patient);
  }
  return { state, patients };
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

test('staff can allow multiple patients in progress camp-wide and public status lists them all', async (t) => {
  seedEntPatients();
  const base = await startServer(t);
  const headers = await staffHeaders(base);

  const initial = await (await fetch(`${base}/api/staff/overview`, { headers })).json();
  assert.equal(initial.state.maxConcurrentInProgress, 1);

  const update = await fetch(`${base}/api/staff/state`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ maxConcurrentInProgress: 3 }),
  });
  assert.equal(update.status, 200);
  const updated = await update.json();
  assert.equal(updated.state.maxConcurrentInProgress, 3);

  for (let expectedToken = 1; expectedToken <= 3; expectedToken += 1) {
    const calledRes = await fetch(`${base}/api/staff/queue/next`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ specialty: 'ent' }),
    });
    assert.equal(calledRes.status, 200);
    const called = await calledRes.json();
    assert.equal(called.patient.token, expectedToken);
    assert.equal(called.patient.status, 'in-progress');
  }

  const publicStatus = await (await fetch(`${base}/api/public/status`)).json();
  assert.equal(publicStatus.inProgress, 3);
  assert.equal(publicStatus.inProgressPatients.length, 3);
  assert.deepEqual(
    publicStatus.inProgressPatients.map((p) => p.token).sort((a, b) => a - b),
    [1, 2, 3],
  );
  assert.deepEqual(
    publicStatus.specialties.find((sp) => sp.id === 'ent').currentPatients.map((p) => p.token).sort((a, b) => a - b),
    [1, 2, 3],
  );

  const blockedRes = await fetch(`${base}/api/staff/queue/next`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ specialty: 'ent' }),
  });
  assert.equal(blockedRes.status, 409);
  const blocked = await blockedRes.json();
  assert.equal(blocked.code, 'consultation_in_progress');
  assert.match(blocked.error, /3 consultations are already in progress/i);

  const firstPatient = getState().patients.find((patient) => patient.token === 1);
  const completeRes = await fetch(`${base}/api/staff/patients/${firstPatient.id}/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(completeRes.status, 200);
  assert.equal((await completeRes.json()).patient.status, 'completed');

  const afterCompleteRes = await fetch(`${base}/api/staff/queue/next`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ specialty: 'ent' }),
  });
  assert.equal(afterCompleteRes.status, 200);
  assert.equal((await afterCompleteRes.json()).patient.token, 4);
  assert.equal(buildPublicStatus(getState()).inProgress, 3);
});

test('default camp limit blocks another department until the active patient is completed', async (t) => {
  const state = freshState();
  const ent = registerPatient(state, {
    name: 'ENT Patient',
    age: 30,
    gender: 'Male',
    phone: '9876520001',
    address: '1 Test Street, Nagpur',
    specialties: ['ent'],
    slotId: 'S1',
  });
  assert.equal(ent.ok, true);
  const skin = registerPatient(state, {
    name: 'Skin Patient',
    age: 31,
    gender: 'Female',
    phone: '9876520002',
    address: '2 Test Street, Nagpur',
    specialties: ['skin'],
    slotId: 'S1',
  });
  assert.equal(skin.ok, true);
  const entSecond = registerPatient(state, {
    name: 'ENT Second Patient',
    age: 32,
    gender: 'Male',
    phone: '9876520003',
    address: '3 Test Street, Nagpur',
    specialties: ['ent'],
    slotId: 'S1',
  });
  assert.equal(entSecond.ok, true);
  const base = await startServer(t);
  const headers = await staffHeaders(base);

  const entCall = await fetch(`${base}/api/staff/queue/next`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ specialty: 'ent' }),
  });
  assert.equal(entCall.status, 200);
  assert.equal((await entCall.json()).patient.token, 1);

  const skinBlocked = await fetch(`${base}/api/staff/queue/next`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ specialty: 'skin' }),
  });
  assert.equal(skinBlocked.status, 409);
  const blockedQueue = await skinBlocked.json();
  assert.equal(blockedQueue.code, 'consultation_in_progress');
  assert.match(blockedQueue.error, /Token #1 is still in consultation/);

  const specificBlocked = await fetch(`${base}/api/staff/patients/${skin.patient.id}/call`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  assert.equal(specificBlocked.status, 409);
  assert.equal((await specificBlocked.json()).code, 'consultation_in_progress');
  assert.equal((await (await fetch(`${base}/api/public/status`)).json()).inProgress, 1);

  const complete = await fetch(`${base}/api/staff/patients/${ent.patient.id}/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(complete.status, 200);

  const skinCall = await fetch(`${base}/api/staff/queue/next`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ specialty: 'skin' }),
  });
  assert.equal(skinCall.status, 200);
  assert.equal((await skinCall.json()).patient.token, 2);

  const raiseLimit = await fetch(`${base}/api/staff/state`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ maxConcurrentInProgress: 2 }),
  });
  assert.equal(raiseLimit.status, 200);

  const entCall2 = await fetch(`${base}/api/staff/queue/next`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ specialty: 'ent' }),
  });
  assert.equal(entCall2.status, 200);
  assert.equal((await entCall2.json()).patient.token, 3);
  assert.equal((await (await fetch(`${base}/api/public/status`)).json()).inProgress, 2);
});

test('staff state rejects invalid simultaneous consultation limits', async (t) => {
  seedEntPatients();
  const base = await startServer(t);
  const headers = await staffHeaders(base);

  for (const invalid of [0, 21, 1.5, 'two', '']) {
    const res = await fetch(`${base}/api/staff/state`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ maxConcurrentInProgress: invalid }),
    });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /maxConcurrentInProgress/);
  }
});
