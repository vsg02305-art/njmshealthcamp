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
      phone: `98765110${i + 1}`,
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

test('staff can allow multiple patients in progress per department and public status lists them all', async (t) => {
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

  const completeRes = await fetch(`${base}/api/staff/patients/${publicStatus.inProgressPatients[0].token === 1 ? (await (await fetch(`${base}/api/staff/queue`, { headers })).json()).patients[0].id : ''}/complete`, {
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
