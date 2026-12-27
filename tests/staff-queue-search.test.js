import test from 'node:test';
import assert from 'node:assert/strict';

const { filterCompletablePatients, filterStaffQueuePatients } = await import('../client/src/queueSearch.js');

const options = {
  specialties: [
    { id: 'ent', short: 'ENT', department: 'ENT / Ear, Nose, Throat', doctor: 'Dr. Madanji Kapre' },
    { id: 'skin', short: 'Skin & Hair', department: 'Skin / Hair / Cosmetology', doctor: 'Dr. Gokulji Mandhane' },
  ],
  slots: [
    { id: 'S1', label: '9:00 AM – 10:00 AM' },
    { id: 'S2', label: '10:00 AM – 11:00 AM' },
  ],
  sourceLabels: { online: 'Online Registration', walkin: 'Walk-in Registration' },
  statusLabels: { 'in-progress': 'In Progress', waiting: 'Waiting', completed: 'Completed', absent: 'Absent' },
};

const patients = [
  {
    id: 'a',
    token: 12,
    name: 'Asha Patient',
    phone: '9876500011',
    specialties: ['ent', 'skin'],
    specialty: 'ent',
    status: 'in-progress',
    source: 'online',
    slotId: 'S1',
    symptoms: 'Ear pain',
    address: '12 Test Street, Nagpur',
  },
  {
    id: 'b',
    token: 123,
    name: 'Bharat Kumar',
    phone: '9123456780',
    specialties: ['ent'],
    specialty: 'ent',
    status: 'waiting',
    source: 'walkin',
    slotId: 'S2',
    symptoms: 'Persistent cough',
    address: '44 Camp Road, Nagpur',
  },
];

function ids(list) {
  return list.map((patient) => patient.id);
}

test('staff queue search matches token numbers and does not mix short digits into phone matches', () => {
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '12', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '#123', options)), ['b']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'token 12', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'token #123', options)), ['b']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '#not-a-token', options)), []);
});

test('staff queue search matches long numeric phone queries and full phone numbers', () => {
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '9876500011', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '500011', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '3456780', options)), ['b']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '000000', options)), []);
});

test('staff queue search matches name, specialty, doctor, slot, status, source, symptoms and address', () => {
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'asha', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'BHARAT KUMAR', options)), ['b']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'skin hair', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'dr. gokulji', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '9:00 am', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'in progress', options)), ['a']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'walk-in', options)), ['b']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'persistent cough', options)), ['b']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'camp road', options)), ['b']);
});

test('staff queue search returns all rows for blank input and none for unknown terms', () => {
  assert.deepEqual(ids(filterStaffQueuePatients(patients, '   ', options)), ['a', 'b']);
  assert.deepEqual(ids(filterStaffQueuePatients(patients, 'no such patient', options)), []);
});

test('mark-complete search limits results to In-Progress patients and matches their details', () => {
  assert.deepEqual(ids(filterCompletablePatients(patients, '', options)), ['a']);
  assert.deepEqual(ids(filterCompletablePatients(patients, '   ', options)), ['a']);
  assert.deepEqual(ids(filterCompletablePatients(patients, '12', options)), ['a']);
  assert.deepEqual(ids(filterCompletablePatients(patients, '9876500011', options)), ['a']);
  assert.deepEqual(ids(filterCompletablePatients(patients, 'asha', options)), ['a']);
  assert.deepEqual(ids(filterCompletablePatients(patients, 'skin hair', options)), ['a']);
  assert.deepEqual(ids(filterCompletablePatients(patients, '123', options)), []);
  assert.deepEqual(ids(filterCompletablePatients(patients, 'Bharat', options)), []);
  assert.deepEqual(ids(filterCompletablePatients(patients, 'no such patient', options)), []);
});
