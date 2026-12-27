import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-camp-completed-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { registerPatient, finishPatient } = await import('../server/domain.js');
const { getState, resetStoreForTests } = await import('../server/store.js');
const { createApp } = await import('../server/app.js');

function seedPatients() {
  resetStoreForTests();
  const state = getState();
  state.patients = [];
  state.outbox = [];
  state.tokenSeq = 0;
  state.slotCapacities = {};
  state.publicView = 'registration';
  state.registrationOpen = true;
  state.campCompleted = false;
  state.maxConcurrentInProgress = 1;

  const first = registerPatient(state, {
    name: 'Completed Patient',
    age: 34,
    gender: 'Male',
    phone: '9876540001',
    address: '1 Test Street, Nagpur',
    specialties: ['ent'],
    slotId: 'S1',
  });
  const second = registerPatient(state, {
    name: 'Waiting Patient',
    age: 36,
    gender: 'Female',
    phone: '9876540002',
    address: '2 Test Street, Nagpur',
    specialties: ['pulmo'],
    slotId: 'S1',
  });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  const finished = finishPatient(state, first.patient.id, 'completed', { allowWaiting: true });
  assert.equal(finished.ok, true);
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

test('Public bootstrap exposes live camp stats derived from patient data', async (t) => {
  seedPatients();
  const base = await startServer(t);

  const response = await fetch(`${base}/api/public/bootstrap`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.campCompleted, false);
  assert.equal(body.state.campCompleted, false);
  assert.equal(body.stats.total, 2);
  assert.equal(body.stats.completed, 1);
  assert.equal(body.stats.waiting, 1);
  assert.equal(body.stats.inProgress, 0);
  assert.equal(body.stats.progressPercent, 50);
  assert.equal(body.stats.specialties.length >= 1, true);
});

test('Staff campCompleted toggle stops registration and public API reports completed/offline state', async (t) => {
  seedPatients();
  const base = await startServer(t);
  const headers = await staffHeaders(base);

  const completed = await fetch(`${base}/api/staff/state`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ campCompleted: true }),
  });
  assert.equal(completed.status, 200);
  const completedBody = await completed.json();
  assert.equal(completedBody.state.campCompleted, true);
  assert.equal(completedBody.state.campStatus, 'completed');
  assert.equal(completedBody.state.registrationOpen, false);
  assert.equal(getState().registrationOpen, false);

  const publicState = await (await fetch(`${base}/api/public/state`)).json();
  assert.equal(publicState.campCompleted, true);
  assert.equal(publicState.registrationOpen, false);
  assert.equal(publicState.state.campCompleted, true);

  const bootstrap = await (await fetch(`${base}/api/public/bootstrap`)).json();
  assert.equal(bootstrap.campCompleted, true);
  assert.equal(bootstrap.state.campCompleted, true);
  assert.equal(bootstrap.state.registrationOpen, false);
  assert.equal(bootstrap.stats.total, 2);
  assert.equal(bootstrap.stats.completed, 1);

  const publicStatus = await (await fetch(`${base}/api/public/status`)).json();
  assert.equal(publicStatus.campCompleted, true);
  assert.equal(publicStatus.campStatus, 'completed');
  assert.equal(publicStatus.total, 2);
  assert.equal(publicStatus.completed, 1);

  const closedRegistration = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(closedRegistration.status, 409);

  const restored = await fetch(`${base}/api/staff/state`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ campCompleted: false, registrationOpen: true }),
  });
  assert.equal(restored.status, 200);
  const restoredBody = await restored.json();
  assert.equal(restoredBody.state.campCompleted, false);
  assert.equal(restoredBody.state.campStatus, 'live');
  assert.equal(restoredBody.state.registrationOpen, true);
});
