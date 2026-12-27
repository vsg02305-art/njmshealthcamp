import fs from 'node:fs';
import path from 'node:path';
import { createPostgresBackend } from './persistence.js';
import {
  SPECIALTIES,
  MIN_CONCURRENT_IN_PROGRESS,
  MAX_CONCURRENT_IN_PROGRESS,
  DEFAULT_MAX_CONCURRENT_IN_PROGRESS,
} from './constants.js';

const SPECIALTY_IDS = new Set(SPECIALTIES.map((item) => item.id));
import { DEFAULT_CAMP_WHATSAPP_NUMBER, LEGACY_CAMP_WHATSAPP_NUMBER } from './whatsapp.js';

const BACKUP_INTERVAL_MS = 30 * 60 * 1000;
const MAX_LOCAL_BACKUPS = 20;

let state = null;
let backend = null;
let persistChain = Promise.resolve();
let persistFailure = null;
let localBackupSequence = 0;
let lastLocalBackupSignature = null;
let lastLocalBackupAt = 0;
let initInfo = { mode: 'local', source: 'uninitialized', restoredFromBackup: false };

function dataDir() {
  return process.env.DATA_DIR || path.join(process.cwd(), 'data');
}

function dataFile() {
  return path.join(dataDir(), 'camp.json');
}

function backupDir() {
  return path.join(dataDir(), 'backups');
}

function defaults() {
  return {
    version: 2,
    publicView: 'registration',
    registrationOpen: true,
    campCompleted: false,
    closedSpecialties: [],
    maxConcurrentInProgress: DEFAULT_MAX_CONCURRENT_IN_PROGRESS,
    slotCapacities: {},
    tokenSeq: 0,
    patients: [],
    outbox: [],
    whatsapp: { number: DEFAULT_CAMP_WHATSAPP_NUMBER, autoSend: true },
    updatedAt: new Date().toISOString(),
  };
}

function needsSenderNumberMigration(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const storedVersion = Number(snapshot.version) || 1;
  const storedNumber = snapshot.whatsapp && typeof snapshot.whatsapp === 'object' ? snapshot.whatsapp.number : '';
  return storedVersion < 2 || storedNumber === LEGACY_CAMP_WHATSAPP_NUMBER;
}

function normalizeState(raw) {
  const parsed = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const storedVersion = Number(parsed.version) || 1;
  const next = { ...defaults(), ...parsed };
  if (!Array.isArray(next.patients)) next.patients = [];
  if (!Array.isArray(next.outbox)) next.outbox = [];
  next.campCompleted = next.campCompleted === true;
  if (next.campCompleted) {
    next.registrationOpen = false;
    next.publicView = 'closed';
  }
  const rawConcurrent = Number(next.maxConcurrentInProgress);
  next.maxConcurrentInProgress = Number.isFinite(rawConcurrent)
    ? Math.min(MAX_CONCURRENT_IN_PROGRESS, Math.max(MIN_CONCURRENT_IN_PROGRESS, Math.round(rawConcurrent)))
    : DEFAULT_MAX_CONCURRENT_IN_PROGRESS;
  if (!Array.isArray(next.closedSpecialties)) next.closedSpecialties = [];
  next.closedSpecialties = [...new Set(next.closedSpecialties.map((id) => String(id || '').trim().toLowerCase()))].filter((id) =>
    SPECIALTY_IDS.has(id),
  );
  const wa = next.whatsapp && typeof next.whatsapp === 'object' ? next.whatsapp : {};
  next.whatsapp = {
    number: typeof wa.number === 'string' ? wa.number : '',
    autoSend: wa.autoSend !== false,
    testRecipient: typeof wa.testRecipient === 'string' ? wa.testRecipient : '',
  };
  // Default sender number migration: migrate legacy/default saved state once
  // without overwriting a number that staff deliberately chose later.
  if (storedVersion < 2 || next.whatsapp.number === LEGACY_CAMP_WHATSAPP_NUMBER) {
    if (!next.whatsapp.number || next.whatsapp.number === LEGACY_CAMP_WHATSAPP_NUMBER) {
      next.whatsapp.number = DEFAULT_CAMP_WHATSAPP_NUMBER;
    }
    next.version = 2;
  }
  if (!next.slotCapacities || typeof next.slotCapacities !== 'object' || Array.isArray(next.slotCapacities)) {
    next.slotCapacities = {};
  }
  // Keep the token sequence ahead of every stored patient.
  const maxToken = next.patients.reduce((max, p) => Math.max(max, Number(p.token) || 0), 0);
  next.tokenSeq = Math.max(Number(next.tokenSeq) || 0, maxToken);
  return next;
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

function stateSignature(snapshot) {
  try {
    return JSON.stringify(canonicalize(snapshot));
  } catch {
    return '';
  }
}

function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Best effort; some mounted filesystems ignore directory modes.
  }
}

function writeJsonAtomic(file, value) {
  ensurePrivateDir(path.dirname(file));
  localBackupSequence += 1;
  const tmp = `${file}.${process.pid}.${localBackupSequence}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function writeLocalState(snapshot) {
  try {
    writeJsonAtomic(dataFile(), snapshot);
    return true;
  } catch (err) {
    console.warn('[store] unable to persist local camp data:', err.message);
    return false;
  }
}

function listLocalBackupFiles() {
  try {
    return fs
      .readdirSync(backupDir())
      .filter((name) => /^camp-\d{10,}-\d+\.json$/.test(name))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

function maybeWriteLocalBackup(snapshot, { force = false, reason = 'automatic' } = {}) {
  const signature = stateSignature(snapshot);
  const now = Date.now();
  const due =
    force ||
    lastLocalBackupSignature === null ||
    signature !== lastLocalBackupSignature ||
    now - lastLocalBackupAt >= BACKUP_INTERVAL_MS;
  if (!due) return false;

  try {
    ensurePrivateDir(backupDir());
    localBackupSequence += 1;
    const stamp = String(now).padStart(13, '0');
    const seq = String(localBackupSequence).padStart(4, '0');
    const file = path.join(backupDir(), `camp-${stamp}-${seq}.json`);
    writeJsonAtomic(file, {
      reason,
      patientCount: Array.isArray(snapshot.patients) ? snapshot.patients.length : 0,
      snapshot,
    });
    lastLocalBackupSignature = signature;
    lastLocalBackupAt = now;
    for (const old of listLocalBackupFiles().slice(MAX_LOCAL_BACKUPS)) {
      try {
        fs.unlinkSync(path.join(backupDir(), old));
      } catch {
        // Ignore cleanup failures; retention is best effort.
      }
    }
    return true;
  } catch (err) {
    console.warn('[store] unable to write local backup:', err.message);
    return false;
  }
}

// Local backup files contain a wrapper for metadata; accept both wrapped and raw snapshots.
function unwrapLocalBackup(parsed) {
  if (parsed && typeof parsed === 'object' && parsed.snapshot && typeof parsed.snapshot === 'object') {
    return parsed.snapshot;
  }
  return parsed;
}

function readBackupSnapshotFile(file) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return unwrapLocalBackup(parsed);
}

function readLatestLocalBackup() {
  for (const name of listLocalBackupFiles().slice(0, 5)) {
    const file = path.join(backupDir(), name);
    try {
      const restored = normalizeState(readBackupSnapshotFile(file));
      let mtime = Date.now();
      try {
        mtime = fs.statSync(file).mtimeMs;
      } catch {
        // Use current time when the file metadata is unavailable.
      }
      lastLocalBackupSignature = stateSignature(restored);
      lastLocalBackupAt = mtime;
      return { state: restored, source: 'local-backup', file };
    } catch {
      // Try the next older backup if this snapshot is unreadable.
    }
  }
  return null;
}

function loadLocalState() {
  const file = dataFile();
  if (fs.existsSync(file)) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const normalized = normalizeState(raw);
      if (needsSenderNumberMigration(raw)) writeLocalState(normalized);
      return {
        state: normalized,
        source: 'local-file',
      };
    } catch (err) {
      console.warn('[store] local camp data unreadable, trying backup:', err.message);
    }
  }
  const backup = readLatestLocalBackup();
  if (backup) {
    writeLocalState(backup.state);
    return backup;
  }
  return { state: defaults(), source: 'defaults' };
}

const LEGACY_SAMPLE_PATIENT_ID = '2f354085-a2ce-4fe5-873c-868bca3fa60c';

// One-time cleanup for the built-in sample patient approved for removal from the live queue.
// Never runs again once applied, so future registrations cannot be touched by deployment.
function applyLegacySampleReset(snapshot) {
  if (snapshot.legacySeedResetApplied) return false;
  const onlyLegacySample =
    snapshot.patients.length === 1 && snapshot.patients[0]?.id === LEGACY_SAMPLE_PATIENT_ID;
  if (!onlyLegacySample) return false;
  snapshot.patients = [];
  snapshot.outbox = [];
  snapshot.tokenSeq = 0;
  snapshot.legacySeedResetApplied = true;
  snapshot.updatedAt = new Date().toISOString();
  return true;
}

export async function initializeStore(options = {}) {
  state = null;
  backend = null;
  persistChain = Promise.resolve();
  persistFailure = null;
  lastLocalBackupSignature = null;
  lastLocalBackupAt = 0;
  localBackupSequence = 0;

  const backendProvided = Object.prototype.hasOwnProperty.call(options, 'backend');
  const targetBackend = backendProvided ? options.backend : createPostgresBackend();
  const local = loadLocalState();
  let nextState = normalizeState(local.state);
  let source = local.source;

  if (!targetBackend) {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_EPHEMERAL_STORAGE !== 'true') {
      throw new Error(
        'Durable storage is not configured. Verify the Supabase database connection before running the production server.',
      );
    }
    if (applyLegacySampleReset(nextState)) writeLocalState(nextState);
    state = nextState;
    initInfo = { mode: 'local', source, restoredFromBackup: source === 'local-backup' };
    return initInfo;
  }

  if (typeof targetBackend.migrate === 'function') {
    await targetBackend.migrate();
  }
  const remote = await targetBackend.load();
  if (remote && remote.state) {
    const remoteNeedsMigration = needsSenderNumberMigration(remote.state);
    nextState = normalizeState(remote.state);
    source = remote.source || 'database';
    if (applyLegacySampleReset(nextState)) {
      await targetBackend.save(nextState, { forceBackup: true, reason: 'authorized-legacy-sample-reset' });
    } else if (remoteNeedsMigration || remote.backupNeedsSync) {
      await targetBackend.save(nextState, { reason: remoteNeedsMigration ? 'sender-number-migration' : 'startup-sync' });
    }
    writeLocalState(nextState);
  } else {
    await targetBackend.save(nextState, { forceBackup: true, reason: 'initial-migration' });
    writeLocalState(nextState);
    source = 'local-migrated';
  }

  backend = targetBackend;
  state = nextState;
  initInfo = {
    mode: 'postgres',
    source,
    restoredFromBackup: Boolean(remote?.restoredFromBackup || source === 'local-backup'),
  };
  return initInfo;
}

export function getState() {
  if (state) return state;
  const local = loadLocalState();
  state = normalizeState(local.state);
  initInfo = {
    mode: backend ? 'postgres' : 'local',
    source: local.source,
    restoredFromBackup: local.source === 'local-backup',
  };
  return state;
}

export function save() {
  if (!state) return false;
  state.updatedAt = new Date().toISOString();
  const localSaved = writeLocalState(state);
  maybeWriteLocalBackup(state);

  if (backend) {
    const snapshot = JSON.parse(JSON.stringify(state));
    const operation = persistChain.then(async () => {
      await backend.save(snapshot);
      persistFailure = null;
      return true;
    });
    persistChain = operation.catch((err) => {
      persistFailure = err;
      console.error('[store] durable save failed:', err.message);
      return false;
    });
  }
  return localSaved;
}

export async function flushPersistence() {
  await persistChain;
  if (persistFailure) throw persistFailure;
}

export async function listBackups(limit = 20) {
  await flushPersistence();
  if (!backend || typeof backend.listBackups !== 'function') return [];
  return backend.listBackups(limit);
}

export async function listRegistrations(limit = 500) {
  await flushPersistence();
  if (!backend || typeof backend.listRegistrations !== 'function') return [];
  return backend.listRegistrations(limit);
}

export function getPersistenceInfo() {
  return { ...initInfo, durable: Boolean(backend) };
}

export function resetStoreForTests() {
  state = null;
  backend = null;
  persistChain = Promise.resolve();
  persistFailure = null;
  lastLocalBackupSignature = null;
  lastLocalBackupAt = 0;
  localBackupSequence = 0;
  initInfo = { mode: 'local', source: 'uninitialized', restoredFromBackup: false };
}
