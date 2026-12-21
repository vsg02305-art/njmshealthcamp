import pg from 'pg';
import { EVENT, SLOTS, SPECIALTIES } from './constants.js';

const STATE_ID = 'camp';
const BACKUP_INTERVAL_MS = 30 * 60 * 1000;
const MAX_BACKUPS = 50;
const MAX_REGISTRATIONS = 500;

const REGISTRATION_COLUMNS = [
  'id',
  'token',
  'name',
  'age',
  'gender',
  'phone',
  'phone_local',
  'address',
  'specialty',
  'specialties',
  'specialty_labels',
  'department',
  'doctor',
  'slot_id',
  'slot_label',
  'symptoms',
  'source',
  'status',
  'event_name',
  'event_date',
  'event_time',
  'event_venue',
  'created_at',
  'called_at',
  'completed_at',
  'absent_at',
];

const REGISTRATION_TABLE_DDL = `
  CREATE TABLE IF NOT EXISTS public.registration (
    id uuid PRIMARY KEY,
    token integer NOT NULL UNIQUE,
    name text NOT NULL,
    age integer NOT NULL,
    gender text NOT NULL,
    phone text NOT NULL,
    phone_local text NOT NULL DEFAULT '',
    address text NOT NULL,
    specialty text NOT NULL,
    specialties text[] NOT NULL DEFAULT ARRAY[]::text[],
    specialty_labels text[] NOT NULL DEFAULT ARRAY[]::text[],
    department text,
    doctor text,
    slot_id text NOT NULL,
    slot_label text NOT NULL,
    symptoms text NOT NULL DEFAULT '',
    source text NOT NULL,
    status text NOT NULL,
    event_name text NOT NULL DEFAULT ${quoteSql(EVENT.appName)},
    event_date text NOT NULL DEFAULT ${quoteSql(EVENT.dateShort)},
    event_time text NOT NULL DEFAULT ${quoteSql(EVENT.time)},
    event_venue text NOT NULL DEFAULT ${quoteSql(EVENT.venue)},
    created_at timestamptz NOT NULL DEFAULT now(),
    called_at timestamptz,
    completed_at timestamptz,
    absent_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS registration_status_idx ON public.registration (status);
  CREATE INDEX IF NOT EXISTS registration_slot_idx ON public.registration (slot_id);
  CREATE INDEX IF NOT EXISTS registration_phone_idx ON public.registration (phone);
`;

const REGISTRATION_UPSERT_SQL = `
  INSERT INTO public.registration (${REGISTRATION_COLUMNS.join(', ')})
  VALUES (${REGISTRATION_COLUMNS.map((_, index) => `$${index + 1}`).join(', ')})
  ON CONFLICT (id) DO UPDATE SET
    ${REGISTRATION_COLUMNS.filter((column) => column !== 'id')
      .map((column) => `${column} = EXCLUDED.${column}`)
      .join(',\n    ')},
    updated_at = now()
`;

const REGISTRATION_SELECT_SQL = `
  SELECT ${REGISTRATION_COLUMNS.join(', ')}, updated_at
  FROM public.registration
  ORDER BY token ASC
  LIMIT $1
`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SPECIALTY_BY_ID = new Map(SPECIALTIES.map((specialty) => [specialty.id, specialty]));
const SLOT_BY_ID = new Map(SLOTS.map((slot) => [slot.id, slot]));

function quoteSql(value) {
  return `'${String(value ?? '').replace(/'/g, "''")}'`;
}

function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : [values]).map((value) => String(value ?? '').trim()).filter(Boolean))];
}

function timestampOrNull(value) {
  if (!value) return null;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function phoneLocalFrom(patient) {
  if (patient.phoneLocal) return String(patient.phoneLocal).replace(/\D/g, '');
  let digits = String(patient.phone || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

function registrationRow(patient) {
  const specialties = Array.isArray(patient.specialties) && patient.specialties.length
    ? uniqueStrings(patient.specialties)
    : uniqueStrings([patient.specialty]);
  const primarySpecialty = String(patient.specialty || specialties[0] || '');
  const specialtyLabels = specialties.map((id) => (SPECIALTY_BY_ID.get(id) || {}).formLabel || id);
  const departments = uniqueStrings(
    specialties.map((id) => (SPECIALTY_BY_ID.get(id) || {}).department).filter(Boolean),
  );
  const doctors = uniqueStrings(
    specialties.map((id) => (SPECIALTY_BY_ID.get(id) || {}).doctor).filter(Boolean),
  );
  const slot = SLOT_BY_ID.get(String(patient.slotId || ''));
  const createdAt = timestampOrNull(patient.createdAt) || new Date().toISOString();
  return {
    id: String(patient.id || ''),
    token: Math.trunc(Number(patient.token) || 0),
    name: String(patient.name || ''),
    age: Math.trunc(Number(patient.age) || 0),
    gender: String(patient.gender || ''),
    phone: String(patient.phone || ''),
    phone_local: phoneLocalFrom(patient),
    address: String(patient.address || ''),
    specialty: primarySpecialty,
    specialties,
    specialty_labels: specialtyLabels,
    department: departments.length ? departments.join(', ') : null,
    doctor: doctors.length ? doctors.join(', ') : null,
    slot_id: String(patient.slotId || ''),
    slot_label: slot ? slot.label : String(patient.slotId || ''),
    symptoms: String(patient.symptoms || ''),
    source: String(patient.source || 'online'),
    status: String(patient.status || 'waiting'),
    event_name: EVENT.appName,
    event_date: EVENT.dateShort,
    event_time: EVENT.time,
    event_venue: EVENT.venue,
    created_at: createdAt,
    called_at: timestampOrNull(patient.calledAt),
    completed_at: timestampOrNull(patient.completedAt),
    absent_at: timestampOrNull(patient.absentAt),
  };
}

async function syncRegistrations(client, snapshot) {
  const patients = Array.isArray(snapshot && snapshot.patients) ? snapshot.patients : [];
  const rows = patients
    .filter((patient) => patient && UUID_RE.test(String(patient.id || '')) && Number(patient.token) > 0)
    .map(registrationRow);

  for (const row of rows) {
    await client.query(
      REGISTRATION_UPSERT_SQL,
      REGISTRATION_COLUMNS.map((column) => row[column]),
    );
  }
  await client.query(
    'DELETE FROM public.registration WHERE NOT (id = ANY($1::uuid[]))',
    [rows.map((row) => row.id)],
  );
  return rows.length;
}

function normalizeCa(cert) {
  if (!cert) return undefined;
  return String(cert).replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
}

function connectionUrlWithTls(raw) {
  const url = new URL(raw);
  // node-postgres uses the explicit ssl object below; keep sslmode out of the URL.
  url.searchParams.delete('sslmode');
  return url.toString();
}

function parsePayload(payload) {
  if (typeof payload === 'string') return JSON.parse(payload);
  return payload;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (key === 'updatedAt') continue;
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

function stateSignature(state) {
  try {
    return JSON.stringify(canonicalize(state));
  } catch {
    return '';
  }
}

function backupReasonLabel(state, reason) {
  return {
    reason: String(reason || 'automatic').slice(0, 80),
    patientCount: Array.isArray(state?.patients) ? state.patients.length : 0,
  };
}

export function createPostgresBackend(options = {}) {
  const connectionString = options.connectionString ?? process.env.DATABASE_URL;
  if (!connectionString) return null;

  const ca = options.ca ?? process.env.SUPABASE_DB_CA_CERT;
  const PoolImpl = options.Pool || pg.Pool;
  const pool = new PoolImpl({
    connectionString: connectionUrlWithTls(connectionString),
    ssl: {
      rejectUnauthorized: true,
      ...(ca ? { ca: normalizeCa(ca) } : {}),
    },
    max: 3,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    application_name: 'njms-health-camp',
  });
  if (typeof pool.on === 'function') {
    pool.on('error', (err) => {
      console.error('[store] idle database connection error:', err.message);
    });
  }

  let schemaPromise = null;
  let lastBackupSignature = null;
  let lastBackupAt = 0;

  async function migrate() {
    if (!schemaPromise) {
      schemaPromise = (async () => {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS public.camp_state (
            id text PRIMARY KEY,
            payload jsonb NOT NULL,
            version bigint NOT NULL DEFAULT 1,
            updated_at timestamptz NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS public.camp_backups (
            id bigserial PRIMARY KEY,
            reason text NOT NULL DEFAULT 'automatic',
            patient_count integer NOT NULL DEFAULT 0,
            payload jsonb NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS camp_backups_created_at_idx
            ON public.camp_backups (created_at DESC);
          ${REGISTRATION_TABLE_DDL}
          ALTER TABLE public.camp_state ENABLE ROW LEVEL SECURITY;
          ALTER TABLE public.camp_backups ENABLE ROW LEVEL SECURITY;
          ALTER TABLE public.registration ENABLE ROW LEVEL SECURITY;
          REVOKE ALL ON TABLE public.camp_state, public.camp_backups, public.registration FROM PUBLIC;
        `);

        // Backfill the normalized registration table from the existing JSON state
        // without changing or deleting the saved state itself.
        const current = await pool.query(
          'SELECT payload FROM public.camp_state WHERE id = $1',
          [STATE_ID],
        );
        if (current.rows[0]) {
          const client = await pool.connect();
          try {
            await client.query('BEGIN');
            const backfilled = await syncRegistrations(client, parsePayload(current.rows[0].payload));
            await client.query('COMMIT');
            console.log(`[store] public.registration backfilled with ${backfilled} rows`);
          } catch (err) {
            try {
              await client.query('ROLLBACK');
            } catch {
              // Ignore rollback errors; report the original failure.
            }
            throw err;
          } finally {
            client.release();
          }
        }
      })().catch((err) => {
        schemaPromise = null;
        throw err;
      });
    }
    return schemaPromise;
  }

  async function refreshBackupMeta(currentSnapshot = null) {
    const latest = await pool.query(
      'SELECT payload, created_at FROM public.camp_backups ORDER BY id DESC LIMIT 1',
    );
    if (!latest.rows[0]) {
      lastBackupSignature = null;
      lastBackupAt = 0;
      return Boolean(currentSnapshot);
    }
    const snapshot = parsePayload(latest.rows[0].payload);
    lastBackupSignature = stateSignature(snapshot);
    lastBackupAt = new Date(latest.rows[0].created_at).getTime() || Date.now();
    if (!currentSnapshot) return false;
    return lastBackupSignature !== stateSignature(currentSnapshot);
  }

  async function load() {
    await migrate();
    const main = await pool.query(
      'SELECT payload, updated_at FROM public.camp_state WHERE id = $1',
      [STATE_ID],
    );
    if (main.rows[0]) {
      const snapshot = parsePayload(main.rows[0].payload);
      const backupNeedsSync = await refreshBackupMeta(snapshot);
      return {
        state: snapshot,
        source: 'database',
        restoredFromBackup: false,
        backupNeedsSync,
      };
    }

    const backup = await pool.query(
      'SELECT id, payload, created_at FROM public.camp_backups ORDER BY id DESC LIMIT 1',
    );
    if (!backup.rows[0]) {
      return { state: null, source: 'empty', restoredFromBackup: false };
    }

    const snapshot = parsePayload(backup.rows[0].payload);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO public.camp_state (id, payload, version, updated_at)
         VALUES ($1, $2::jsonb, 1, now())
         ON CONFLICT (id) DO UPDATE
           SET payload = EXCLUDED.payload,
               version = public.camp_state.version + 1,
               updated_at = now()`,
        [STATE_ID, JSON.stringify(snapshot)],
      );
      await syncRegistrations(client, snapshot);
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback errors; report the original failure.
      }
      throw err;
    } finally {
      client.release();
    }
    lastBackupSignature = stateSignature(snapshot);
    lastBackupAt = new Date(backup.rows[0].created_at).getTime() || Date.now();
    return {
      state: snapshot,
      source: 'database-backup',
      restoredFromBackup: true,
      backupId: backup.rows[0].id,
    };
  }

  async function save(snapshot, { forceBackup = false, reason = 'automatic' } = {}) {
    await migrate();
    const payload = JSON.stringify(snapshot);
    const signature = stateSignature(snapshot);
    const now = Date.now();
    const shouldBackup =
      forceBackup ||
      lastBackupSignature === null ||
      signature !== lastBackupSignature ||
      now - lastBackupAt >= BACKUP_INTERVAL_MS;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO public.camp_state (id, payload, version, updated_at)
         VALUES ($1, $2::jsonb, 1, now())
         ON CONFLICT (id) DO UPDATE
           SET payload = EXCLUDED.payload,
               version = public.camp_state.version + 1,
               updated_at = now()`,
        [STATE_ID, payload],
      );

      if (shouldBackup) {
        const meta = backupReasonLabel(snapshot, reason);
        const inserted = await client.query(
          `INSERT INTO public.camp_backups (reason, patient_count, payload)
           VALUES ($1, $2, $3::jsonb)
           RETURNING id, created_at`,
          [meta.reason, meta.patientCount, payload],
        );
        await client.query(
          `DELETE FROM public.camp_backups
           WHERE id NOT IN (
             SELECT id FROM public.camp_backups ORDER BY id DESC LIMIT $1
           )`,
          [MAX_BACKUPS],
        );
        lastBackupAt = new Date(inserted.rows[0].created_at).getTime() || now;
        lastBackupSignature = signature;
      }
      await syncRegistrations(client, snapshot);
      await client.query('COMMIT');
      return { version: 1, backedUp: shouldBackup };
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback errors; report the original failure.
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async function listBackups(limit = 20) {
    await migrate();
    const safeLimit = Math.max(1, Math.min(Number(limit) || 20, MAX_BACKUPS));
    const result = await pool.query(
      `SELECT id, reason, patient_count, created_at
       FROM public.camp_backups ORDER BY id DESC LIMIT $1`,
      [safeLimit],
    );
    return result.rows;
  }

  async function listRegistrations(limit = MAX_REGISTRATIONS) {
    await migrate();
    const safeLimit = Math.max(1, Math.min(Number(limit) || MAX_REGISTRATIONS, MAX_REGISTRATIONS));
    const result = await pool.query(REGISTRATION_SELECT_SQL, [safeLimit]);
    return result.rows;
  }

  return {
    kind: 'postgres',
    migrate,
    load,
    save,
    listBackups,
    listRegistrations,
    async close() {
      await pool.end();
    },
  };
}
