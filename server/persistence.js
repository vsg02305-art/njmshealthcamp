import pg from 'pg';

const STATE_ID = 'camp';
const BACKUP_INTERVAL_MS = 30 * 60 * 1000;
const MAX_BACKUPS = 50;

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
          ALTER TABLE public.camp_state ENABLE ROW LEVEL SECURITY;
          ALTER TABLE public.camp_backups ENABLE ROW LEVEL SECURITY;
          REVOKE ALL ON TABLE public.camp_state, public.camp_backups FROM PUBLIC;
        `);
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
    await pool.query(
      `INSERT INTO public.camp_state (id, payload, version, updated_at)
       VALUES ($1, $2::jsonb, 1, now())
       ON CONFLICT (id) DO UPDATE
         SET payload = EXCLUDED.payload,
             version = public.camp_state.version + 1,
             updated_at = now()`,
      [STATE_ID, JSON.stringify(snapshot)],
    );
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

  return {
    kind: 'postgres',
    migrate,
    load,
    save,
    listBackups,
    async close() {
      await pool.end();
    },
  };
}
