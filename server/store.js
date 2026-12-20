import fs from 'node:fs';
import path from 'node:path';

let state = null;

function dataFile() {
  const dir = process.env.DATA_DIR || path.join(process.cwd(), 'data');
  return path.join(dir, 'camp.json');
}

function defaults() {
  return {
    version: 1,
    publicView: 'registration',
    registrationOpen: true,
    slotCapacities: {},
    tokenSeq: 0,
    patients: [],
    outbox: [],
    whatsapp: { number: '', autoSend: true },
    updatedAt: new Date().toISOString(),
  };
}

export function getState() {
  if (state) return state;
  const file = dataFile();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    state = { ...defaults(), ...parsed };
    if (!Array.isArray(state.patients)) state.patients = [];
    if (!Array.isArray(state.outbox)) state.outbox = [];
    const wa = state.whatsapp && typeof state.whatsapp === 'object' ? state.whatsapp : {};
    state.whatsapp = {
      number: typeof wa.number === 'string' ? wa.number : '',
      autoSend: wa.autoSend !== false,
    };
    if (!state.slotCapacities || typeof state.slotCapacities !== 'object' || Array.isArray(state.slotCapacities)) {
      state.slotCapacities = {};
    }
  } catch {
    state = defaults();
  }
  // Keep the token sequence ahead of every stored patient.
  const maxToken = state.patients.reduce((max, p) => Math.max(max, Number(p.token) || 0), 0);
  state.tokenSeq = Math.max(Number(state.tokenSeq) || 0, maxToken);
  return state;
}

export function save() {
  if (!state) return false;
  state.updatedAt = new Date().toISOString();
  const file = dataFile();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    console.warn('[store] unable to persist camp data:', err.message);
    return false;
  }
}

export function resetStoreForTests() {
  state = null;
}
