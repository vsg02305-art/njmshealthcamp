import test from 'node:test';
import assert from 'node:assert/strict';

import { createPostgresBackend } from '../server/persistence.js';

const PATIENT = {
  id: '11111111-1111-4111-8111-111111111111',
  token: 1,
  name: 'Registration Table Patient',
  age: 42,
  gender: 'Male',
  phone: '+919876501234',
  phoneLocal: '9876501234',
  address: '12 SQL Road, Nagpur',
  specialty: 'ent',
  specialties: ['ent', 'skin'],
  slotId: 'S2',
  symptoms: 'Ear pain and skin rash',
  source: 'online',
  status: 'waiting',
  createdAt: '2026-12-21T07:30:00.000Z',
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class RecordingPool {
  constructor() {
    this.queries = [];
    this.campState = null;
    this.backups = [];
    this.registrations = [];
    this.nextBackupId = 1;
  }

  on() {}

  async end() {}

  async connect() {
    return {
      query: (sql, params = []) => this.execute(sql, params),
      release: () => {},
    };
  }

  async query(sql, params = []) {
    return this.execute(sql, params);
  }

  async execute(rawSql, params = []) {
    const sql = String(rawSql).trim();
    this.queries.push({ sql, params });

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };

    if (sql.startsWith('CREATE TABLE IF NOT EXISTS public.camp_state')) {
      this.ddl = sql;
      return { rows: [] };
    }
    if (sql.startsWith('SELECT payload FROM public.camp_state WHERE id = $1')) {
      return {
        rows: this.campState ? [{ payload: JSON.stringify(this.campState) }] : [],
      };
    }
    if (sql.startsWith('SELECT payload, updated_at FROM public.camp_state WHERE id = $1')) {
      return {
        rows: this.campState
          ? [{ payload: JSON.stringify(this.campState), updated_at: new Date() }]
          : [],
      };
    }
    if (sql.startsWith('SELECT payload, created_at FROM public.camp_backups')) {
      const latest = this.backups.at(-1);
      return {
        rows: latest ? [{ payload: JSON.stringify(latest.snapshot), created_at: latest.createdAt }] : [],
      };
    }
    if (sql.startsWith('SELECT id, payload, created_at FROM public.camp_backups')) {
      const latest = this.backups.at(-1);
      return { rows: latest ? [latest] : [] };
    }
    if (sql.startsWith('INSERT INTO public.camp_state')) {
      this.campState = JSON.parse(params[1]);
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO public.camp_backups')) {
      if (/RETURNING id, created_at/.test(sql)) {
        const backup = {
          id: this.nextBackupId++,
          snapshot: JSON.parse(params[2]),
          createdAt: new Date(),
        };
        this.backups.push(backup);
        return { rows: [{ id: backup.id, created_at: backup.createdAt }] };
      }
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM public.camp_backups')) return { rows: [] };
    if (sql.startsWith('INSERT INTO public.registration')) {
      const columnMatch = /INSERT INTO public\.registration \(([^)]+)\)/.exec(sql);
      const columns = columnMatch[1].split(',').map((column) => column.trim());
      const row = Object.fromEntries(columns.map((column, index) => [column, params[index]]));
      const existing = this.registrations.findIndex((item) => item.id === row.id);
      if (existing >= 0) this.registrations[existing] = row;
      else this.registrations.push(row);
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM public.registration')) {
      const keepIds = new Set(params[0] || []);
      this.registrations = this.registrations.filter((row) => keepIds.has(row.id));
      return { rows: [] };
    }
    if (sql.includes('FROM public.registration')) {
      return { rows: this.registrations.slice(0, params[0] || this.registrations.length) };
    }
    return { rows: [] };
  }
}

function createBackendWithPool(pool) {
  const Pool = function FakePool() {
    return pool;
  };
  return createPostgresBackend({
    connectionString: 'postgresql://user:pass@localhost:5432/test?sslmode=require',
    ca: '-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----',
    Pool,
  });
}

test('migration defines public.registration with all registration field columns', async () => {
  const pool = new RecordingPool();
  const backend = createBackendWithPool(pool);
  await backend.migrate();

  const ddl = pool.ddl;
  assert.match(ddl, /CREATE TABLE IF NOT EXISTS public\.registration/);
  for (const column of [
    'id uuid PRIMARY KEY',
    'token integer NOT NULL UNIQUE',
    'name text NOT NULL',
    'age integer NOT NULL',
    'gender text NOT NULL',
    'phone text NOT NULL',
    'phone_local text NOT NULL',
    'address text NOT NULL',
    'specialty text NOT NULL',
    'specialties text[]',
    'specialty_labels text[]',
    'department text',
    'doctor text',
    'slot_id text NOT NULL',
    'slot_label text NOT NULL',
    'symptoms text NOT NULL',
    'source text NOT NULL',
    'status text NOT NULL',
    'event_name text NOT NULL',
    'event_date text NOT NULL',
    'event_time text NOT NULL',
    'event_venue text NOT NULL',
    'created_at timestamptz NOT NULL',
    'called_at timestamptz',
    'completed_at timestamptz',
    'absent_at timestamptz',
    'updated_at timestamptz NOT NULL',
  ]) {
    assert.ok(ddl.includes(column), `missing registration column definition: ${column}`);
  }
  assert.match(ddl, /ALTER TABLE public\.registration ENABLE ROW LEVEL SECURITY/);
  assert.match(ddl, /REVOKE ALL ON TABLE public\.camp_state, public\.camp_backups, public\.registration FROM PUBLIC/);
});

test('startup migration backfills existing registrations into the registration table', async () => {
  const pool = new RecordingPool();
  const snapshot = {
    version: 1,
    patients: [clone(PATIENT)],
    slotCapacities: { S1: 40, S2: 40, S3: 40, S4: 40, S5: 40 },
    queue: { currentToken: null, activeBySpecialty: {} },
    publicViews: { registration: 'open', queue: 'open', closed: 'open' },
  };
  pool.campState = snapshot;

  const backend = createBackendWithPool(pool);
  await backend.migrate();

  assert.equal(pool.registrations.length, 1);
  const row = pool.registrations[0];
  assert.equal(row.id, PATIENT.id);
  assert.equal(row.token, 1);
  assert.equal(row.name, PATIENT.name);
  assert.equal(row.age, 42);
  assert.equal(row.phone_local, '9876501234');
  assert.deepEqual(row.specialties, ['ent', 'skin']);
  assert.deepEqual(row.specialty_labels, ['ENT', 'Skin/Hair/Cosmetology']);
  assert.equal(row.slot_id, 'S2');
  assert.equal(row.slot_label, '10:00 AM – 11:00 AM');
  assert.equal(row.status, 'waiting');
  assert.equal(row.source, 'online');
  assert.equal(row.event_name, 'NJMS Arogya Health Camp 2026');
});

test('new registrations are inserted immediately and updated/deleted rows stay in sync', async () => {
  const pool = new RecordingPool();
  const backend = createBackendWithPool(pool);
  const base = {
    version: 1,
    patients: [clone(PATIENT)],
    slotCapacities: { S1: 40, S2: 40, S3: 40, S4: 40, S5: 40 },
    queue: { currentToken: null, activeBySpecialty: {} },
    publicViews: { registration: 'open', queue: 'open', closed: 'open' },
  };

  await backend.save(base);
  await backend.save(base);
  assert.equal(pool.registrations.length, 1);

  const second = {
    ...PATIENT,
    id: '22222222-2222-4222-8222-222222222222',
    token: 2,
    name: 'Second Registration Patient',
    phone: '+919876505678',
    phoneLocal: '9876505678',
    specialties: ['pulmo'],
    specialty: 'pulmo',
    slotId: 'S5',
    symptoms: 'Breathing difficulty',
    status: 'waiting',
  };
  const withSecond = clone(base);
  withSecond.patients.push(second);
  await backend.save(withSecond);

  assert.equal(pool.registrations.length, 2);
  const inserted = pool.registrations.find((row) => row.id === second.id);
  assert.equal(inserted.name, 'Second Registration Patient');
  assert.equal(inserted.token, 2);
  assert.deepEqual(inserted.specialties, ['pulmo']);
  assert.equal(inserted.slot_id, 'S5');
  assert.equal(inserted.symptoms, 'Breathing difficulty');

  const firstCallInsert = pool.queries.find(
    (query) => query.sql.startsWith('INSERT INTO public.registration') && query.params[0] === second.id,
  );
  assert.ok(firstCallInsert, 'new registration should be inserted into public.registration');
  assert.equal(firstCallInsert.params.length, 26);

  const listed = await backend.listRegistrations(10);
  assert.equal(listed.length, 2);
  assert.equal(listed[0].name, PATIENT.name);

  const onlySecond = clone(withSecond);
  onlySecond.patients = [second];
  await backend.save(onlySecond);
  assert.equal(pool.registrations.length, 1);
  assert.equal(pool.registrations[0].id, second.id);
});
