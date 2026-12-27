import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-live-complete-'));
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
      phone: `987653000${i + 1}`,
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

async function callNext(base, headers) {
  return fetch(`${base}/api/staff/queue/next`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ specialty: 'ent' }),
  });
}

test('Live Queue Status token completion requires staff authentication', async (t) => {
  seedEntPatients(2);
  const base = await startServer(t);
  const headers = await staffHeaders(base);

  const called = await callNext(base, headers);
  assert.equal(called.status, 200);
  assert.equal((await called.json()).patient.token, 1);

  const unauth = await fetch(`${base}/api/staff/queue/tokens/1/complete`, { method: 'POST' });
  assert.equal(unauth.status, 401);
  assert.equal((await unauth.json()).error, 'Staff authentication required.');

  const unauthWaiting = await fetch(`${base}/api/staff/queue/tokens/2/complete`, { method: 'POST' });
  assert.equal(unauthWaiting.status, 401);
  assert.equal((await unauthWaiting.json()).error, 'Staff authentication required.');

  const status = await (await fetch(`${base}/api/public/status`)).json();
  assert.deepEqual(status.inProgressPatients.map((patient) => patient.token), [1]);
  assert.equal(status.inProgress, 1);
  assert.equal(status.completed, 0);
  assert.equal(getState().patients.find((patient) => patient.token === 1).status, 'in-progress');
});

test('Live Queue Status completes a waiting token directly without moving it In Progress', async (t) => {
  seedEntPatients(2);
  const base = await startServer(t);
  const headers = await staffHeaders(base);

  const completed = await fetch(`${base}/api/staff/queue/tokens/1/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(completed.status, 200);
  const completedBody = await completed.json();
  assert.equal(completedBody.patient.token, 1);
  assert.equal(completedBody.patient.status, 'completed');
  assert.equal(completedBody.publicStatus.inProgress, 0);
  assert.equal(completedBody.publicStatus.waiting, 1);
  assert.equal(completedBody.publicStatus.completed, 1);
  assert.deepEqual(completedBody.publicStatus.completedPatients.map((patient) => patient.token), [1]);
  assert.equal(getState().patients.find((patient) => patient.token === 1).status, 'completed');
  assert.equal(getState().patients.find((patient) => patient.token === 1).calledAt, null);
  assert.equal(getState().patients.find((patient) => patient.token === 2).status, 'waiting');

  const next = await callNext(base, headers);
  assert.equal(next.status, 200);
  assert.equal((await next.json()).patient.token, 2);

  const repeat = await fetch(`${base}/api/staff/queue/tokens/1/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(repeat.status, 409);
  assert.equal((await repeat.json()).error, 'Token #1 is already marked completed.');

  const missing = await fetch(`${base}/api/staff/queue/tokens/99/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'No patient found for Token #99.');
});

test('Live Queue Status completes an active token and unlocks the next consultation', async (t) => {
  seedEntPatients(3);
  const base = await startServer(t);
  const headers = await staffHeaders(base);

  const called = await callNext(base, headers);
  assert.equal(called.status, 200);
  assert.equal((await called.json()).patient.token, 1);

  const completed = await fetch(`${base}/api/staff/queue/tokens/1/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(completed.status, 200);
  const completedBody = await completed.json();
  assert.equal(completedBody.patient.token, 1);
  assert.equal(completedBody.patient.status, 'completed');
  assert.equal(completedBody.patient.name, 'Patient 1');
  assert.equal(completedBody.publicStatus.inProgress, 0);
  assert.equal(completedBody.publicStatus.completed, 1);
  assert.deepEqual(completedBody.publicStatus.completedPatients.map((patient) => patient.token), [1]);

  const publicStatus = await (await fetch(`${base}/api/public/status`)).json();
  assert.equal(publicStatus.inProgress, 0);
  assert.equal(publicStatus.completed, 1);
  assert.deepEqual(publicStatus.inProgressPatients, []);

  const next = await callNext(base, headers);
  assert.equal(next.status, 200);
  assert.equal((await next.json()).patient.token, 2);

  const repeat = await fetch(`${base}/api/staff/queue/tokens/1/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(repeat.status, 409);

  const waiting = await fetch(`${base}/api/staff/queue/tokens/3/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(waiting.status, 200);
  const waitingBody = await waiting.json();
  assert.equal(waitingBody.patient.token, 3);
  assert.equal(waitingBody.patient.status, 'completed');
  assert.equal(waitingBody.publicStatus.completed, 2);
  assert.equal(waitingBody.publicStatus.inProgress, 1);
  assert.deepEqual(
    waitingBody.publicStatus.completedPatients.map((patient) => patient.token).sort((a, b) => a - b),
    [1, 3],
  );

  const invalid = await fetch(`${base}/api/staff/queue/tokens/abc/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(invalid.status, 400);
});

test('Staff Live Queue Console completes a waiting patient directly via patient completion endpoint', async (t) => {
  seedEntPatients(2);
  const base = await startServer(t);
  const headers = await staffHeaders(base);
  const waiting = getState().patients.find((patient) => patient.token === 1);

  const completed = await fetch(`${base}/api/staff/patients/${waiting.id}/complete`, {
    method: 'POST',
    headers,
  });
  assert.equal(completed.status, 200);
  const completedBody = await completed.json();
  assert.equal(completedBody.patient.token, 1);
  assert.equal(completedBody.patient.status, 'completed');
  assert.equal(completedBody.patient.calledAt, null);
  assert.equal(completedBody.publicStatus.inProgress, 0);
  assert.equal(completedBody.publicStatus.waiting, 1);
  assert.equal(completedBody.publicStatus.completed, 1);
  assert.equal(getState().patients.find((patient) => patient.token === 2).status, 'waiting');
});
