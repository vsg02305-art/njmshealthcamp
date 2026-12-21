import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { buildCoordinatorDashboard } from '../server/domain.js';
import { SLOTS, SPECIALTIES } from '../server/constants.js';

function sampleState() {
  const firstSlot = SLOTS[0];
  const secondSlot = SLOTS[1];
  const firstSpecialty = SPECIALTIES[0];
  const secondSpecialty = SPECIALTIES[1];
  return {
    publicView: 'queue',
    registrationOpen: true,
    updatedAt: '2026-12-21T08:00:00.000Z',
    slotCapacities: {},
    patients: [
      {
        id: 'p1',
        token: 1,
        name: 'Private Person',
        phone: '9876543210',
        phoneLocal: '9876543210',
        address: 'Private Street',
        age: 42,
        gender: 'Male',
        slotId: firstSlot.id,
        specialty: firstSpecialty.id,
        specialties: [firstSpecialty.id],
        status: 'waiting',
        source: 'online',
        symptoms: 'private symptom note',
        createdAt: '2026-12-21T07:55:00.000Z',
      },
      {
        id: 'p2',
        token: 2,
        name: 'Another Person',
        phone: '9876543211',
        phoneLocal: '9876543211',
        slotId: firstSlot.id,
        specialty: firstSpecialty.id,
        specialties: [firstSpecialty.id, secondSpecialty.id],
        status: 'in-progress',
        source: 'walkin',
        createdAt: '2026-12-21T07:56:00.000Z',
      },
      {
        id: 'p3',
        token: 3,
        name: 'Third Person',
        phone: '9876543212',
        phoneLocal: '9876543212',
        slotId: secondSlot.id,
        specialty: secondSpecialty.id,
        specialties: [secondSpecialty.id],
        status: 'completed',
        source: 'public',
        createdAt: '2026-12-21T07:57:00.000Z',
      },
    ],
  };
}

test('coordinator dashboard payload returns aggregate counts and minimal patient contact list', () => {
  const state = sampleState();
  const data = buildCoordinatorDashboard(state);

  assert.equal(data.summary.total, 3);
  assert.equal(data.summary.waiting, 1);
  assert.equal(data.summary.inProgress, 1);
  assert.equal(data.summary.completed, 1);
  assert.equal(data.summary.absent, 0);
  assert.equal(data.summary.occupied, 3);
  assert.equal(data.summary.remainingSeats, data.summary.totalCapacity - 3);
  assert.equal(data.summary.sourceCounts.online, 2);
  assert.equal(data.summary.sourceCounts.walkin, 1);
  assert.equal(data.summary.lastRegisteredAt, '2026-12-21T07:57:00.000Z');

  const firstSlot = data.slots.find((slot) => slot.id === SLOTS[0].id);
  assert.equal(firstSlot.taken, 2);
  assert.equal(firstSlot.remaining, SLOTS[0].capacity - 2);

  const secondSpecialty = data.specialties.find((specialty) => specialty.id === SPECIALTIES[1].id);
  assert.equal(secondSpecialty.registered, 2);

  assert.equal(Array.isArray(data.patients), true);
  assert.equal(data.patients.length, 3);
  assert.deepEqual(
    data.patients.map((patient) => ({
      token: patient.token,
      name: patient.name,
      phone: patient.phone,
    })),
    [
      { token: 1, name: 'Private Person', phone: '9876543210' },
      { token: 2, name: 'Another Person', phone: '9876543211' },
      { token: 3, name: 'Third Person', phone: '9876543212' },
    ],
  );
  assert.deepEqual(Object.keys(data.patients[0]).sort(), [
    'createdAt',
    'id',
    'name',
    'phone',
    'slotLabel',
    'specialtyLabel',
    'status',
    'token',
  ]);
  const serialized = JSON.stringify(data);
  for (const excluded of ['Private Street', 'private symptom note', 'phoneLocal']) {
    assert.equal(serialized.includes(excluded), false, `payload must not include ${excluded}`);
  }
});

test('GET /api/public/coordinator returns live dashboard with patient contact list without auth', async (t) => {
  const app = createApp();
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '0.0.0.0', () => resolve(listener));
    listener.on('error', reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();

  const response = await fetch(`http://127.0.0.1:${port}/api/public/coordinator`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');

  const payload = await response.json();
  assert.equal(typeof payload.summary.total, 'number');
  assert.equal(typeof payload.summary.totalCapacity, 'number');
  assert.equal(Array.isArray(payload.slots), true);
  assert.equal(payload.slots.length, SLOTS.length);
  assert.equal(Array.isArray(payload.specialties), true);
  assert.equal(payload.event.title, 'NJMS Arogya Health Camp 2026');
  assert.equal(Array.isArray(payload.patients), true);
  const aggregateText = JSON.stringify({
    summary: payload.summary,
    slots: payload.slots,
    specialties: payload.specialties,
  });
  for (const forbidden of ['"phone"', '"phoneLocal"', '"address"', '"symptoms"', '"name"']) {
    assert.equal(aggregateText.includes(forbidden), false, `aggregate payload must not include ${forbidden}`);
  }
  for (const patient of payload.patients) {
    assert.equal(typeof patient.name, 'string');
    assert.equal(typeof patient.phone, 'string');
    assert.equal(Object.prototype.hasOwnProperty.call(patient, 'address'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(patient, 'symptoms'), false);
  }
});
