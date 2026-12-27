import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-public-queue-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { buildPublicStatus, registerPatient } = await import('../server/domain.js');
const { getState, resetStoreForTests } = await import('../server/store.js');
const { extractQueueTokenQuery, filterQueuePatients } = await import('../client/src/queueSearch.js');

function freshState() {
  resetStoreForTests();
  const state = getState();
  state.patients = [];
  state.outbox = [];
  state.tokenSeq = 0;
  state.slotCapacities = {};
  state.publicView = 'queue';
  state.registrationOpen = true;
  return state;
}

test('public queue status exposes a minimal, privacy-safe searchable patient list', () => {
  const state = freshState();
  const first = registerPatient(state, {
    name: 'Asha Patient',
    age: 32,
    gender: 'Female',
    phone: '9876500011',
    address: '12 Test Street, Nagpur',
    slotId: 'S1',
    specialties: ['ent', 'skin'],
  });
  const second = registerPatient(state, {
    name: 'Ravi Mehta',
    age: 41,
    gender: 'Male',
    phone: '9876500012',
    address: '14 Test Street, Nagpur',
    slotId: 'S2',
    specialties: ['ent'],
  });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);

  const status = buildPublicStatus(state);
  assert.equal(status.patients.length, 2);
  assert.deepEqual(status.patients.map((patient) => patient.token), [first.patient.token, second.patient.token]);
  assert.ok(status.patients.every((patient) => typeof patient.maskedName === 'string' && patient.maskedName.length > 0));
  assert.ok(status.patients.every((patient) => Array.isArray(patient.specialtyIds)));
  assert.ok(status.patients.every((patient) => typeof patient.specialtyLabel === 'string'));
  assert.deepEqual(status.patients.map((patient) => patient.status), ['waiting', 'waiting']);

  const serialized = JSON.stringify(status.patients);
  assert.equal(serialized.includes('9876500011'), false);
  assert.equal(serialized.includes('9876500012'), false);
  assert.equal(serialized.includes('Asha Patient'), false);
  assert.equal(serialized.includes('Ravi Mehta'), false);
  assert.equal(serialized.includes('12 Test Street'), false);
});

test('live queue search matches exact token, masked name, and returns empty for private fields', () => {
  const patients = [
    { token: 1, maskedName: 'A___a P_____t', specialtyLabel: 'ENT + Skin & Hair', status: 'waiting' },
    { token: 12, maskedName: 'R___i M___a', specialtyLabel: 'ENT', status: 'in-progress' },
    { token: 3, maskedName: 'A___a P_____t', specialtyLabel: 'Cardiology', status: 'completed' },
  ];

  assert.equal(extractQueueTokenQuery('#12'), '12');
  assert.equal(extractQueueTokenQuery('token 12'), '12');
  assert.equal(extractQueueTokenQuery('12'), '12');
  assert.equal(extractQueueTokenQuery('Asha'), null);

  assert.equal(filterQueuePatients(patients, '').length, 3);
  assert.equal(filterQueuePatients(patients, '   ').length, 3);
  assert.deepEqual(filterQueuePatients(patients, '12').map((patient) => patient.token), [12]);
  assert.deepEqual(filterQueuePatients(patients, '#12').map((patient) => patient.token), [12]);
  assert.deepEqual(filterQueuePatients(patients, 'token 12').map((patient) => patient.token), [12]);
  assert.deepEqual(filterQueuePatients(patients, '1').map((patient) => patient.token), [1]);
  assert.deepEqual(filterQueuePatients(patients, 'A___a').map((patient) => patient.token), [1, 3]);
  assert.deepEqual(filterQueuePatients(patients, 'r___i m___a').map((patient) => patient.token), [12]);
  assert.equal(filterQueuePatients(patients, '9876500011').length, 0);
  assert.equal(filterQueuePatients(patients, 'Asha Patient').length, 0);
});
