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
  listBackups,
  resetStoreForTests,
  save,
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

function snapshotSignature(snapshot) {
  const copy = clone(snapshot);
  delete copy.updatedAt;
  return JSON.stringify(copy);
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
      const latest = this.backups[this.backups.length - 1];
      this.lastSignature = latest ? snapshotSignature(latest.snapshot) : null;
      this.lastBackupAt = latest ? new Date(latest.createdAt).getTime() : 0;
      return {
        state: clone(this.main),
        source: 'database',
        restoredFromBackup: false,
        backupNeedsSync: !latest || snapshotSignature(latest.snapshot) !== snapshotSignature(this.main),
      };
    }
    if (this.backups.length) {
      const latest = this.backups[this.backups.length - 1];
      this.main = clone(latest.snapshot);
      this.lastSignature = snapshotSignature(latest.snapshot);
      this.lastBackupAt = new Date(latest.createdAt).getTime();
      return {
        state: clone(latest.snapshot),
        source: 'database-backup',
        restoredFromBackup: true,
        backupNeedsSync: false,
      };
    }
    return { state: null, source: 'empty', restoredFromBackup: false, backupNeedsSync: false };
  }

  async save(snapshot, { forceBackup = false, reason = 'automatic' } = {}) {
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.failSave) throw new Error('simulated durable storage outage');
    const copy = clone(snapshot);
    this.main = copy;
    this.saveCount += 1;
    const signature = snapshotSignature(copy);
    const due =
      forceBackup ||
      this.backups.length === 0 ||
      signature !== this.lastSignature ||
      Date.now() - this.lastBackupAt >= 30 * 60 * 1000;
    if (due) {
      this.backups.push({ id: this.backups.length + 1, reason, snapshot: clone(copy), createdAt: new Date() });
      this.lastSignature = signature;
      this.lastBackupAt = Date.now();
    }
    return { backedUp: due };
  }

  async listBackups(limit = 20) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
    return this.backups
      .slice(-safeLimit)
      .reverse()
      .map((backup) => ({
        id: backup.id,
        reason: backup.reason,
        patient_count: Array.isArray(backup.snapshot.patients) ? backup.snapshot.patients.length : 0,
        created_at: backup.createdAt,
      }));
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

test('every meaningful patient change is backed up immediately, including status-only updates', async () => {
  const remote = new FakeRemote();
  freshDir();
  resetStoreForTests();
  await initializeStore({ backend: remote });
  const initialCount = remote.backups.length;
  assert.equal(initialCount, 1, 'fresh remote gets an initial migration backup');

  const registered = registerPatient(getState(), PATIENT);
  assert.equal(registered.ok, true);
  await flushPersistence();
  assert.equal(remote.backups.length, initialCount + 1);

  getState().patients[0].status = 'completed';
  save();
  await flushPersistence();
  assert.equal(remote.backups.length, initialCount + 2, 'status change should create a backup');
  assert.equal(remote.backups.at(-1).snapshot.patients[0].status, 'completed');

  getState().patients[0].address = 'Updated Backup Road';
  save();
  await flushPersistence();
  assert.equal(remote.backups.length, initialCount + 3, 'address change should create a backup');
  assert.equal(remote.backups.at(-1).snapshot.patients[0].address, 'Updated Backup Road');

  const unchangedCount = remote.backups.length;
  save();
  await flushPersistence();
  assert.equal(remote.backups.length, unchangedCount, 'updatedAt-only save must not duplicate a backup');

  const listed = await listBackups(5);
  assert.equal(listed.length, initialCount + 3);
  assert.equal(listed[0].patient_count, 1);
});

test('startup sync backs up main state when the latest backup is older or missing', async () => {
  const remote = new FakeRemote();
  freshDir();
  resetStoreForTests();
  await initializeStore({ backend: remote });
  const registered = registerPatient(getState(), PATIENT);
  assert.equal(registered.ok, true);
  await flushPersistence();
  const beforeStartup = remote.backups.length;
  assert.equal(beforeStartup, 2);

  remote.main.patients[0].status = 'completed';
  freshDir();
  resetStoreForTests();
  const info = await initializeStore({ backend: remote });
  assert.equal(info.source, 'database');
  assert.equal(remote.backups.length, beforeStartup + 1, 'startup should back up the newer main state');
  assert.equal(remote.backups.at(-1).reason, 'startup-sync');
  assert.equal(remote.backups.at(-1).snapshot.patients[0].status, 'completed');
});

test('staff backup history requires authentication and returns snapshot metadata', async (t) => {
  const remote = new FakeRemote();
  freshDir();
  resetStoreForTests();
  await initializeStore({ backend: remote });
  const registered = registerPatient(getState(), PATIENT);
  assert.equal(registered.ok, true);
  await flushPersistence();

  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '0.0.0.0', () => resolve(instance));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const unauthorized = await fetch(`${base}/api/staff/backups`);
  assert.equal(unauthorized.status, 401);

  const login = await fetch(`${base}/api/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: process.env.STAFF_PASSCODE }),
  });
  const { token } = await login.json();
  const response = await fetch(`${base}/api/staff/backups?limit=5`, {
    headers: { 'x-staff-token': token },
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(body.backups.length >= 1);
  assert.equal(body.backups[0].patient_count, 1);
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
  assert.equal(getState().patients.length, 1);
  assert.equal(getState().patients[0].phone, PATIENT.storedPhone);
});
