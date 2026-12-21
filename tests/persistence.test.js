import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

delete process.env.DATABASE_URL;
delete process.env.NODE_ENV;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
process.env.STAFF_PASSCODE = 'test-staff-pass';

const { registerPatient } = await import('../server/domain.js');
const {
  flushPersistence,
  getState,
  initializeStore,
  resetStoreForTests,
} = await import('../server/store.js');
const { createApp } = await import('../server/app.js');

const PATIENT = {
  name: 'Persistence Test Patient',
  age: 36,
  gender: 'Female',
  phone: '9876500199',
  storedPhone: '+919876500199',
  address: '44 Durable Road, Nagpur',
  slotId: 'S1',
  specialties: ['ent'],
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function freshDir() {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-persist-'));
}

class FakeRemote {
  constructor() {
    this.main = null;
    this.backups = [];
    this.delayMs = 0;
    this.failSave = false;
    this.saveCount = 0;
    this.lastSignature = null;
    this.lastBackupAt = 0;
  }

  async migrate() {}

  async load() {
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.main) {
      return { state: clone(this.main), source: 'database', restoredFromBackup: false };
    }
    if (this.backups.length) {
      const latest = this.backups[this.backups.length - 1];
      this.main = clone(latest.snapshot);
      return {
        state: clone(latest.snapshot),
        source: 'database-backup',
        restoredFromBackup: true,
      };
    }
    return { state: null, source: 'empty', restoredFromBackup: false };
  }

  async save(snapshot, { forceBackup = false } = {}) {
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.failSave) throw new Error('simulated durable storage outage');
    const copy = clone(snapshot);
    this.main = copy;
    this.saveCount += 1;
    const signature = (copy.patients || [])
      .map((patient) => String(patient.id || patient.token || ''))
      .sort()
      .join('|');
    const due =
      forceBackup ||
      this.backups.length === 0 ||
      signature !== this.lastSignature ||
      Date.now() - this.lastBackupAt >= 30 * 60 * 1000;
    if (due) {
      this.backups.push({ id: this.backups.length + 1, snapshot: copy, createdAt: new Date() });
      this.lastSignature = signature;
      this.lastBackupAt = Date.now();
    }
    return { backedUp: due };
  }
}

test('registrations are stored durably and restored in a fresh deployment container', async () => {
  const remote = new FakeRemote();
  freshDir();
  resetStoreForTests();
  const first = await initializeStore({ backend: remote });
  assert.equal(first.mode, 'postgres');

  const result = registerPatient(getState(), PATIENT);
  assert.equal(result.ok, true);
  await flushPersistence();
  assert.equal(remote.main.patients.length, 1);
  assert.equal(remote.main.patients[0].phone, PATIENT.storedPhone);
  assert.ok(remote.backups.length >= 1, 'a backup snapshot should be written');

  // Simulate a brand-new deployment container with an empty local directory.
  freshDir();
  resetStoreForTests();
  const second = await initializeStore({ backend: remote });
  assert.equal(second.mode, 'postgres');
  assert.equal(second.source, 'database');
  const restored = getState();
  assert.equal(restored.patients.length, 1);
  assert.equal(restored.patients[0].phone, PATIENT.storedPhone);
  assert.equal(restored.patients[0].name, PATIENT.name);
});

test('startup automatically restores the latest backup if the main database row is missing', async () => {
  const remote = new FakeRemote();
  freshDir();
  resetStoreForTests();
  await initializeStore({ backend: remote });
  const result = registerPatient(getState(), PATIENT);
  assert.equal(result.ok, true);
  await flushPersistence();
  assert.equal(remote.main.patients.length, 1);

  remote.main = null;
  freshDir();
  resetStoreForTests();
  const info = await initializeStore({ backend: remote });
  assert.equal(info.source, 'database-backup');
  assert.equal(info.restoredFromBackup, true);
  const restored = getState();
  assert.equal(restored.patients.length, 1);
  assert.equal(restored.patients[0].phone, PATIENT.storedPhone);
  assert.equal(remote.main.patients.length, 1, 'main row should be restored from backup');
});

test('local backup restores registrations if the main data file is removed', async () => {
  freshDir();
  resetStoreForTests();
  const first = await initializeStore({ backend: null });
  assert.equal(first.mode, 'local');
  const result = registerPatient(getState(), PATIENT);
  assert.equal(result.ok, true);
  await flushPersistence();

  const mainFile = path.join(process.env.DATA_DIR, 'camp.json');
  const backups = fs.readdirSync(path.join(process.env.DATA_DIR, 'backups'));
  assert.ok(backups.length >= 1, 'local backup should exist');
  fs.unlinkSync(mainFile);

  resetStoreForTests();
  const info = await initializeStore({ backend: null });
  assert.equal(info.source, 'local-backup');
  assert.equal(info.restoredFromBackup, true);
  assert.equal(getState().patients[0].phone, PATIENT.storedPhone);
});

test('public registration waits for the durable write before responding', async (t) => {
  const remote = new FakeRemote();
  freshDir();
  resetStoreForTests();
  await initializeStore({ backend: remote });
  remote.delayMs = 120;

  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '0.0.0.0', () => resolve(instance));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const started = Date.now();
  const response = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(PATIENT),
  });
  const elapsed = Date.now() - started;
  assert.equal(response.status, 201);
  assert.ok(elapsed >= 100, `response should wait for durable persistence (elapsed ${elapsed}ms)`);
  assert.equal(remote.main.patients.length, 1);
  assert.equal(remote.main.patients[0].phone, PATIENT.storedPhone);
});

test('registration returns an error instead of success when durable storage fails', async (t) => {
  const remote = new FakeRemote();
  freshDir();
  resetStoreForTests();
  await initializeStore({ backend: remote });
  remote.failSave = true;

  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '0.0.0.0', () => resolve(instance));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const response = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(PATIENT),
  });
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.code, 'storage_unavailable');
});

test('authorized cleanup removes only the legacy sample patient once and persists the empty queue', async () => {
  const remote = new FakeRemote();
  remote.main = {
    version: 1,
    publicView: 'registration',
    registrationOpen: true,
    slotCapacities: {},
    tokenSeq: 1,
    patients: [
      {
        id: '2f354085-a2ce-4fe5-873c-868bca3fa60c',
        token: 1,
        name: 'Mobile Multi Patient',
        phone: '+919876500031',
        status: 'waiting',
      },
    ],
    outbox: [{ id: 'legacy-outbox', patientId: '2f354085-a2ce-4fe5-873c-868bca3fa60c' }],
    updatedAt: '2026-12-20T08:07:56.634Z',
  };
  freshDir();
  resetStoreForTests();
  const info = await initializeStore({ backend: remote });
  assert.equal(info.source, 'database');
  assert.equal(getState().patients.length, 0);
  assert.equal(getState().outbox.length, 0);
  assert.equal(getState().tokenSeq, 0);
  assert.equal(getState().legacySeedResetApplied, true);
  assert.equal(remote.main.patients.length, 0, 'cleaned queue should be saved durably');
  assert.equal(remote.main.legacySeedResetApplied, true);

  const registered = registerPatient(getState(), PATIENT);
  assert.equal(registered.ok, true);
  await flushPersistence();

  // A later deployment must keep genuine registrations untouched.
  freshDir();
  resetStoreForTests();
  await initializeStore({ backend: remote });
  assert.equal(getState().patients.length, 2 === 2 ? 1 : 0);
  assert.equal(getState().patients[0].phone, PATIENT.storedPhone);
});
