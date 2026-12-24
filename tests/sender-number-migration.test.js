import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeLegacyState(dir, whatsappNumber, patientId = 'patient-keep-1') {
  const snapshot = {
    version: 1,
    publicView: 'registration',
    registrationOpen: true,
    slotCapacities: {},
    tokenSeq: 7,
    patients: [
      {
        id: patientId,
        token: 7,
        name: 'Existing Patient',
        phone: '+919999999999',
        slotId: 'S1',
        specialty: 'ent',
        specialties: ['ent'],
        status: 'waiting',
      },
    ],
    outbox: [
      {
        id: 'outbox-keep-1',
        patientId,
        token: 7,
        to: '+919999999999',
        category: 'registration_confirmation',
        status: 'sent',
      },
    ],
    whatsapp: { number: whatsappNumber, autoSend: true },
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
  fs.writeFileSync(path.join(dir, 'camp.json'), JSON.stringify(snapshot, null, 2));
  return snapshot;
}

const { initializeStore, getState } = await import('../server/store.js');

test('legacy saved sender number migrates to the default camp number while preserving registrations', async () => {
  const dir = tempDir('njms-sender-migration-local-');
  process.env.DATA_DIR = dir;
  const legacy = writeLegacyState(dir, '+919021998667');

  await initializeStore({ backend: null });
  const state = getState();

  assert.equal(state.version, 2);
  assert.equal(state.whatsapp.number, '+15559564183');
  assert.deepEqual(state.patients, legacy.patients);
  assert.deepEqual(state.outbox, legacy.outbox);

  const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'camp.json'), 'utf8'));
  assert.equal(persisted.version, 2);
  assert.equal(persisted.whatsapp.number, '+15559564183');
  assert.deepEqual(persisted.patients, legacy.patients);
  assert.deepEqual(persisted.outbox, legacy.outbox);
});

test('custom sender number set in version 1 is preserved during migration', async () => {
  const dir = tempDir('njms-sender-custom-');
  process.env.DATA_DIR = dir;
  writeLegacyState(dir, '+919876543210');

  await initializeStore({ backend: null });
  const state = getState();

  assert.equal(state.version, 2);
  assert.equal(state.whatsapp.number, '+919876543210');
  assert.equal(state.patients.length, 1);
});

test('database-backed startup persists the sender-number migration without dropping data', async () => {
  const dir = tempDir('njms-sender-migration-remote-');
  process.env.DATA_DIR = dir;
  const legacy = writeLegacyState(dir, '+919021998667', 'remote-patient-1');
  let saved = null;
  const backend = {
    async migrate() {},
    async load() {
      return { state: legacy, source: 'database', backupNeedsSync: false };
    },
    async save(snapshot, options) {
      saved = { snapshot, options };
      return { version: 2, backedUp: true };
    },
  };

  await initializeStore({ backend });
  const state = getState();

  assert.equal(state.whatsapp.number, '+15559564183');
  assert.equal(saved.snapshot.whatsapp.number, '+15559564183');
  assert.equal(saved.snapshot.version, 2);
  assert.equal(saved.options.reason, 'sender-number-migration');
  assert.deepEqual(saved.snapshot.patients, legacy.patients);
  assert.deepEqual(saved.snapshot.outbox, legacy.outbox);
});
