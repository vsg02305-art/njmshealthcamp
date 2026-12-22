import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-same-mobile-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.AISENSY_API_KEY;

const { registerPatient } = await import('../server/domain.js');
const { getState, resetStoreForTests } = await import('../server/store.js');
const { importCsv } = await import('../server/csv.js');

const BASE_PATIENT = {
  name: 'Asha Patient',
  age: 32,
  gender: 'Female',
  phone: '9876500011',
  address: '12 Test Street, Nagpur',
  specialties: ['ent'],
  slotId: 'S1',
};

function freshState() {
  resetStoreForTests();
  const state = getState();
  state.patients = [];
  state.outbox = [];
  state.tokenSeq = 0;
  state.slotCapacities = {};
  state.publicView = 'registration';
  state.registrationOpen = true;
  return state;
}

test('online registrations can reuse one mobile number and receive distinct tokens', () => {
  const state = freshState();

  const first = registerPatient(state, BASE_PATIENT, { source: 'online' });
  assert.equal(first.ok, true);

  const second = registerPatient(
    state,
    { ...BASE_PATIENT, name: 'Ravi Patient', phone: '+91 98765 00011', slotId: 'S2' },
    { source: 'online' },
  );
  assert.equal(second.ok, true);
  assert.notEqual(first.patient.token, second.patient.token);
  assert.equal(state.patients.filter((p) => p.phoneLocal === '9876500011').length, 2);
});

test('walk-in registration accepts a mobile number already registered online', () => {
  const state = freshState();

  const online = registerPatient(state, BASE_PATIENT, { source: 'online' });
  assert.equal(online.ok, true);

  const walkin = registerPatient(
    state,
    { ...BASE_PATIENT, name: 'Walk-in Patient', slotId: 'S1' },
    { source: 'walkin' },
  );
  assert.equal(walkin.ok, true);
  assert.notEqual(walkin.patient.token, online.patient.token);
});

test('CSV import accepts multiple rows sharing one mobile number', () => {
  const state = freshState();
  const csv = [
    'full_name,age,gender,phone,address,specialty,symptoms,slot',
    'Asha Patient,32,Female,9876500011,"12 Test Street, Nagpur",ENT,,S1',
    'Ravi Patient,35,Male,+919876500011,"12 Test Street, Nagpur",ENT,,S2',
  ].join('\n');

  const result = importCsv(state, csv);
  assert.equal(result.ok, true);
  assert.equal(result.imported, 2);
  assert.equal(result.rejected, 0);
  assert.equal(state.patients.filter((p) => p.phoneLocal === '9876500011').length, 2);
});
