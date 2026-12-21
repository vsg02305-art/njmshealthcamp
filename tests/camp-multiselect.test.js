import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-camp-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { EVENT, SLOTS, SPECIALTIES } = await import('../server/constants.js');
const {
  buildPublicStatus,
  callNextForSpecialty,
  deletePatient,
  finishPatient,
  normalizeSlotId,
  patientHasSpecialty,
  registrationPayload,
  registerPatient,
  validatePatientInput,
} = await import('../server/domain.js');
const { getState, resetStoreForTests } = await import('../server/store.js');
const { importCsv } = await import('../server/csv.js');
const { buildMessage } = await import('../server/notifications.js');
const { createApp } = await import('../server/app.js');

const BASE_PATIENT = {
  name: 'Asha Patient',
  age: 32,
  gender: 'Male',
  phone: '9876500011',
  address: '12 Test Street, Nagpur',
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

test('camp runs 9 AM to 2 PM with five one-hour slots including noon and a 1 PM turn', () => {
  assert.equal(EVENT.time, '9:00 AM to 2:00 PM');
  assert.equal(EVENT.title, 'NJMS Arogya Health Camp 2026');
  assert.deepEqual(
    SLOTS.map((slot) => [slot.id, slot.index, slot.start, slot.end]),
    [
      ['S1', 1, '9:00 AM', '10:00 AM'],
      ['S2', 2, '10:00 AM', '11:00 AM'],
      ['S3', 3, '11:00 AM', '12:00 PM'],
      ['S4', 4, '12:00 PM', '1:00 PM'],
      ['S5', 5, '1:00 PM', '2:00 PM'],
    ],
  );
  assert.equal(normalizeSlotId('S1'), 'S1');
  assert.equal(normalizeSlotId('4'), 'S4');
  assert.equal(normalizeSlotId('S5'), 'S5');
  assert.equal(normalizeSlotId('5'), 'S5');
  assert.equal(normalizeSlotId('S3'), 'S3');
});

test('patient validation accepts multiple departments and legacy single specialty', () => {
  const multi = validatePatientInput({ ...BASE_PATIENT, specialties: ['ent', 'skin'] });
  assert.equal(multi.ok, true);
  assert.deepEqual(multi.value.specialties, ['ent', 'skin']);
  assert.equal(multi.value.specialty, 'ent');

  const legacy = validatePatientInput({ ...BASE_PATIENT, specialty: 'pulmo' });
  assert.equal(legacy.ok, true);
  assert.deepEqual(legacy.value.specialties, ['pulmo']);
  assert.equal(legacy.value.specialty, 'pulmo');

  const empty = validatePatientInput({ ...BASE_PATIENT, specialties: [] });
  assert.equal(empty.ok, false);
  assert.ok(empty.errors.some((error) => error.field === 'specialty'));

  const invalid = validatePatientInput({ ...BASE_PATIENT, specialties: ['ent', 'not-real'] });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((error) => error.field === 'specialty'));
});

test('multi-department registration appears in each selected specialty queue and notification', () => {
  const state = freshState();
  const result = registerPatient(state, { ...BASE_PATIENT, specialties: ['ent', 'skin'] });
  assert.equal(result.ok, true);
  const patient = result.patient;
  assert.deepEqual(patient.specialties, ['ent', 'skin']);
  assert.equal(patient.specialty, 'ent');
  assert.equal(patientHasSpecialty(patient, 'ent'), true);
  assert.equal(patientHasSpecialty(patient, 'skin'), true);
  assert.equal(patientHasSpecialty(patient, 'pulmo'), false);

  const payload = registrationPayload(patient);
  assert.equal(payload.specialtyId, 'ent');
  assert.deepEqual(payload.specialtyIds, ['ent', 'skin']);
  assert.equal(payload.specialties.length, 2);
  assert.match(payload.specialtyLabel, /ENT/);
  assert.match(payload.specialtyLabel, /Skin/);

  const status = buildPublicStatus(state);
  const ent = status.specialties.find((item) => item.id === 'ent');
  const skin = status.specialties.find((item) => item.id === 'skin');
  const pulmo = status.specialties.find((item) => item.id === 'pulmo');
  assert.equal(ent.registered, 1);
  assert.equal(ent.waiting, 1);
  assert.equal(skin.registered, 1);
  assert.equal(skin.nextToken, patient.token);
  assert.equal(pulmo.registered, 0);

  const called = callNextForSpecialty(state, 'skin');
  assert.equal(called.ok, true);
  assert.equal(called.patient.token, patient.token);
  assert.equal(buildPublicStatus(state).currentlyServing.specialtyLabel.includes('Skin'), true);

  const conflicting = callNextForSpecialty(state, 'ent');
  assert.equal(conflicting.ok, false);
  assert.equal(conflicting.code, 'consultation_in_progress');

  const second = registerPatient(state, {
    ...BASE_PATIENT,
    name: 'Second Patient',
    phone: '9876500012',
    specialty: 'ent',
    slotId: 'S2',
  });
  assert.equal(second.ok, true);
  finishPatient(state, patient.id, 'completed');
  const nextEnt = callNextForSpecialty(state, 'ent');
  assert.equal(nextEnt.ok, true);
  assert.equal(nextEnt.patient.token, second.patient.token);

  const message = buildMessage(patient, 'registration_confirmation');
  for (const id of ['ent', 'skin']) {
    const specialty = SPECIALTIES.find((item) => item.id === id);
    assert.match(message, new RegExp(specialty.formLabel.split(' / ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(message, /9:00 AM – 10:00 AM/);
});

test('deleting a patient reuses the lowest deleted token for the next registration', () => {
  const state = freshState();
  const first = registerPatient(state, { ...BASE_PATIENT, specialties: ['ent'], phone: '9876500101' });
  const second = registerPatient(state, { ...BASE_PATIENT, specialties: ['ent'], phone: '9876500102' });
  const third = registerPatient(state, { ...BASE_PATIENT, specialties: ['ent'], phone: '9876500103' });
  assert.deepEqual([first.patient.token, second.patient.token, third.patient.token], [1, 2, 3]);

  const removed = deletePatient(state, second.patient.id);
  assert.equal(removed.ok, true);
  const reusedSecond = registerPatient(state, { ...BASE_PATIENT, specialties: ['ent'], phone: '9876500104' });
  assert.equal(reusedSecond.patient.token, 2);

  const removedFirst = deletePatient(state, first.patient.id);
  assert.equal(removedFirst.ok, true);
  const reusedFirst = registerPatient(state, { ...BASE_PATIENT, specialties: ['ent'], phone: '9876500105' });
  assert.equal(reusedFirst.patient.token, 1);

  deletePatient(state, third.patient.id);
  deletePatient(state, reusedSecond.patient.id);
  deletePatient(state, reusedFirst.patient.id);
  const reset = registerPatient(state, { ...BASE_PATIENT, specialties: ['ent'], phone: '9876500106' });
  assert.equal(reset.patient.token, 1);
});

test('CSV import accepts semicolon-separated specialties', () => {
  const state = freshState();
  const csv = [
    'full_name,age,gender,phone,address,specialty,symptoms,slot',
    'CSV Patient,40,Male,9876500021,22 Test Street Nagpur,ent;skin,Ear pain,1',
  ].join('\n');
  const result = importCsv(state, csv);
  assert.equal(result.ok, true);
  assert.equal(result.imported, 1);
  assert.equal(result.rejected, 0);
  assert.deepEqual(state.patients[0].specialties, ['ent', 'skin']);
  assert.equal(state.patients[0].slotId, 'S1');
});

test('public API and staff queue filter support the new schedule and multiple specialties', async (t) => {
  freshState();
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '0.0.0.0', () => resolve(instance));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const bootRes = await fetch(`${base}/api/public/bootstrap`);
  assert.equal(bootRes.status, 200);
  const boot = await bootRes.json();
  assert.equal(boot.event.time, '9:00 AM to 2:00 PM');
  assert.deepEqual(
    boot.slots.map((slot) => slot.label),
    [
      '9:00 AM – 10:00 AM',
      '10:00 AM – 11:00 AM',
      '11:00 AM – 12:00 PM',
      '12:00 PM – 1:00 PM',
      '1:00 PM – 2:00 PM',
    ],
  );

  const registrationRes = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...BASE_PATIENT, specialties: ['ent', 'skin'] }),
  });
  assert.equal(registrationRes.status, 201);
  const registered = await registrationRes.json();
  assert.deepEqual(
    registered.registration.specialties.map((item) => item.id),
    ['ent', 'skin'],
  );
  assert.equal(registered.registration.slotLabel, '9:00 AM – 10:00 AM');
  assert.equal(registered.notification.status, 'manual');

  const invalidRes = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...BASE_PATIENT,
      name: 'No Specialty Patient',
      phone: '9876500029',
      specialties: [],
    }),
  });
  assert.equal(invalidRes.status, 400);

  const loginRes = await fetch(`${base}/api/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'test-staff-pass' }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = await loginRes.json();

  const skinQueueRes = await fetch(`${base}/api/staff/queue?specialty=skin`, {
    headers: { 'x-staff-token': token },
  });
  assert.equal(skinQueueRes.status, 200);
  const skinQueue = await skinQueueRes.json();
  assert.equal(skinQueue.patients.length, 1);
  assert.equal(skinQueue.patients[0].name, BASE_PATIENT.name);
  assert.deepEqual(skinQueue.patients[0].specialties, ['ent', 'skin']);

  const otherQueueRes = await fetch(`${base}/api/staff/queue?specialty=pulmo`, {
    headers: { 'x-staff-token': token },
  });
  assert.equal(otherQueueRes.status, 200);
  assert.equal((await otherQueueRes.json()).patients.length, 0);
});
