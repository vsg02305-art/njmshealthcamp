import crypto from 'node:crypto';
import {
  SLOTS,
  SPECIALTIES,
  EVENT,
  MIN_SLOT_CAPACITY,
  MAX_SLOT_CAPACITY,
  MIN_CONCURRENT_IN_PROGRESS,
  MAX_CONCURRENT_IN_PROGRESS,
  DEFAULT_MAX_CONCURRENT_IN_PROGRESS,
} from './constants.js';
import { getState, save } from './store.js';

export const GENDERS = ['Male', 'Female', 'Other'];

export function slotById(id) {
  return SLOTS.find((s) => s.id === normalizeSlotId(id)) || null;
}

export function specialtyById(id) {
  return SPECIALTIES.find((s) => s.id === normalizeSpecialty(id)) || null;
}

export function normalizeClosedSpecialties(value) {
  const list = Array.isArray(value) ? value : [];
  const ids = list
    .map((id) => normalizeSpecialty(id))
    .filter((id) => SPECIALTIES.some((sp) => sp.id === id));
  return [...new Set(ids)];
}

export function availableSpecialties(state) {
  const closed = new Set(normalizeClosedSpecialties(state && state.closedSpecialties));
  return SPECIALTIES.filter((sp) => !closed.has(sp.id));
}

export function closedSpecialtiesForSelection(state, ids = []) {
  const closed = new Set(normalizeClosedSpecialties(state && state.closedSpecialties));
  return [...new Set((Array.isArray(ids) ? ids : []).map((id) => normalizeSpecialty(id)))].filter((id) => closed.has(id));
}

export function slotLabel(id) {
  const slot = slotById(id);
  return slot ? slot.label : '—';
}

export function specialtyLabel(id) {
  const sp = specialtyById(id);
  return sp ? `${sp.formLabel} (${sp.doctor})` : '—';
}

/** All preferred specialties of a patient as an array (older records store only `specialty`). */
export function patientSpecialties(patient) {
  const list = Array.isArray(patient && patient.specialties)
    ? patient.specialties.filter(Boolean)
    : [];
  if (list.length) return list;
  return patient && patient.specialty ? [patient.specialty] : [];
}

export function specializesIn(patient, specialtyId) {
  if (!specialtyId) return true;
  return patientSpecialties(patient).includes(specialtyId);
}

export function patientSpecialtiesLabel(patient) {
  const list = patientSpecialties(patient);
  if (!list.length) return '—';
  return list.map((id) => {
    const sp = specialtyById(id);
    return sp ? sp.formLabel : String(id);
  }).join(', ');
}

export function patientSpecialtiesDoctor(patient) {
  const list = patientSpecialties(patient);
  const doctors = list.map((id) => {
    const sp = specialtyById(id);
    return sp ? sp.doctor : '';
  }).filter(Boolean);
  return doctors.length ? doctors.join(', ') : '—';
}

/**
 * Accepts one specialty id/label or several (array, or a string separated by
 * ';', '|', newline or comma). Returns de-duplicated canonical ids.
 */
export function normalizeSpecialtyList(value) {
  const rawList = Array.isArray(value) ? value : [value];
  const tokens = [];
  for (const item of rawList) {
    if (item === null || item === undefined) continue;
    const text = String(item).trim();
    if (!text) continue;
    const whole = normalizeSpecialty(text);
    if (whole) {
      tokens.push(whole);
      continue;
    }
    for (const piece of text.split(/[;|\n]+/).map((p) => p.trim()).filter(Boolean)) {
      const single = normalizeSpecialty(piece);
      if (single) tokens.push(single);
      else {
        for (const part of piece.split(/\s*,\s*/)) {
          const one = normalizeSpecialty(part);
          if (one) tokens.push(one);
          else {
            for (const sub of part.split(/\s*\/\s*/)) {
              const two = normalizeSpecialty(sub);
              if (two) tokens.push(two);
            }
          }
        }
      }
    }
  }
  return [...new Set(tokens)];
}

export function normalizeSlotId(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const compact = raw.toUpperCase().replace(/\s+/g, '');
  if (/^[1-5]$/.test(compact)) return `S${compact}`;
  if (/^S[1-5]$/.test(compact)) return compact;
  if (/^SLOT[1-5]$/.test(compact)) return `S${compact.slice(-1)}`;
  if (/^TIMESLOT[1-5]$/.test(compact)) return `S${compact.slice(-1)}`;
  const byLabel = SLOTS.find((s) => s.label.replace(/\s+/g, '').toUpperCase() === compact);
  if (byLabel) return byLabel.id;
  const byStart = SLOTS.find((s) => s.start.replace(/\s+/g, '').toUpperCase() === compact);
  if (byStart) return byStart.id;
  return null;
}

export function normalizeSpecialty(value) {
  if (value === null || value === undefined) return null;
  const key = String(value).trim().toLowerCase().replace(/\s+/g, ' ');
  if (!key) return null;
  const map = {
    ent: 'ent',
    'e.n.t': 'ent',
    'ear nose throat': 'ent',
    'ear, nose, throat': 'ent',
    'ear, nose, throat (ent)': 'ent',
    'ent / ear, nose, throat': 'ent',
    'ent/ear, nose, throat': 'ent',
    skin: 'skin',
    'skin/hair/cosmetology': 'skin',
    'skin / hair / cosmetology': 'skin',
    'skin, hair & aesthetics': 'skin',
    'skin & hair': 'skin',
    'skin and hair': 'skin',
    'trichology & cosmetology': 'skin',
    'trichology and cosmetology': 'skin',
    'trichology & cosmetology (skin, hair & aesthetics)': 'skin',
    cosmetology: 'skin',
    hair: 'skin',
    pulmo: 'pulmo',
    pulmonology: 'pulmo',
    'pulmonology/chest': 'pulmo',
    'pulmonology / chest': 'pulmo',
    chest: 'pulmo',
    'interventional pulmonology': 'pulmo',
    'interventional pulmonology (respiratory & chest diseases)': 'pulmo',
    'respiratory & chest diseases': 'pulmo',
    'respiratory and chest diseases': 'pulmo',
  };
  if (map[key]) return map[key];
  const sp = SPECIALTIES.find(
    (x) => x.id === key || x.formLabel.toLowerCase() === key || x.department.toLowerCase() === key,
  );
  return sp ? sp.id : null;
}

function collectSpecialtyTokens(value, out) {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    value.forEach((item) => collectSpecialtyTokens(item, out));
    return;
  }
  const raw = String(value).trim();
  if (!raw) return;
  const direct = normalizeSpecialty(raw);
  if (direct) {
    out.push({ raw, id: direct });
    return;
  }
  const parts = raw
    .split(/[;,|]/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    parts.forEach((part) => collectSpecialtyTokens(part, out));
    return;
  }
  out.push({ raw, id: null });
}

export function parseSpecialtySelection(values = []) {
  const tokens = [];
  const list = Array.isArray(values) ? values : [values];
  list.forEach((value) => collectSpecialtyTokens(value, tokens));
  const ids = [];
  const invalid = [];
  for (const token of tokens) {
    if (token.id) {
      if (!ids.includes(token.id)) ids.push(token.id);
    } else if (!invalid.includes(token.raw)) {
      invalid.push(token.raw);
    }
  }
  return { ids, invalid };
}

export function normalizeSpecialties(...values) {
  return parseSpecialtySelection(values).ids;
}

export function patientSpecialtyIds(patient) {
  if (!patient) return [];
  const raw =
    Array.isArray(patient.specialties) && patient.specialties.length
      ? patient.specialties
      : [patient.specialty];
  return parseSpecialtySelection(raw).ids;
}

export function patientHasSpecialty(patient, specialtyId) {
  const id = normalizeSpecialty(specialtyId);
  return Boolean(id && patientSpecialtyIds(patient).includes(id));
}

export function patientSpecialtyNames(patient, separator = ', ') {
  const ids = patientSpecialtyIds(patient);
  const names = ids.map((id) => (specialtyById(id) || {}).formLabel || id);
  return names.length ? names.join(separator) : '—';
}

export function patientSpecialtyDetails(patient, separator = ', ') {
  const ids = patientSpecialtyIds(patient);
  const labels = ids.map((id) => specialtyLabel(id)).filter((label) => label !== '—');
  return labels.length ? labels.join(separator) : '—';
}

export function patientShortNames(patient, separator = ' / ') {
  const ids = patientSpecialtyIds(patient);
  const names = ids.map((id) => (specialtyById(id) || {}).short || id);
  return names.length ? names.join(separator) : '—';
}

export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  let local = digits;
  if (local.length === 12 && local.startsWith('91')) local = local.slice(2);
  else if (local.length === 11 && local.startsWith('0')) local = local.slice(1);
  if (!/^[6-9]\d{9}$/.test(local)) return null;
  return { local, e164: `+91${local}` };
}

/** First letter, asterisk, last letter of the first name + first two letters of the surname. */
export function maskName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  const first = parts[0];
  const masked =
    first.length === 1 ? `${first}*` : `${first[0]}*${first[first.length - 1]}`;
  if (parts.length === 1) return masked;
  const last = parts[parts.length - 1];
  return `${masked} ${last.slice(0, 2)}`;
}

function fail(status, code, error, extra = {}) {
  return { ok: false, status, code, error, ...extra };
}

export function validatePatientInput(input = {}) {
  const errors = [];
  const name = String(input.name ?? input.full_name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) errors.push({ field: 'name', message: 'Full name is required.' });
  else if (name.length < 2) errors.push({ field: 'name', message: 'Full name must be at least 2 characters.' });
  else if (name.length > 80) errors.push({ field: 'name', message: 'Full name must be under 80 characters.' });

  const ageRaw = String(input.age ?? '').trim();
  const age = Number(ageRaw);
  if (!ageRaw) errors.push({ field: 'age', message: 'Age is required.' });
  else if (!Number.isInteger(age) || age < 1 || age > 120) {
    errors.push({ field: 'age', message: 'Age must be a whole number between 1 and 120.' });
  }

  const genderRaw = String(input.gender ?? '').trim().toLowerCase();
  const gender = GENDERS.find((g) => g.toLowerCase() === genderRaw || (genderRaw === 'm' && g === 'Male') || (genderRaw === 'f' && g === 'Female'));
  if (!gender) errors.push({ field: 'gender', message: 'Gender must be Male, Female or Other.' });

  const phone = normalizePhone(input.phone);
  if (!phone) errors.push({ field: 'phone', message: 'Enter a valid 10-digit Indian mobile number.' });

  const address = String(input.address ?? '').trim();
  if (!address) errors.push({ field: 'address', message: 'Residential address is required.' });
  else if (address.length < 5) errors.push({ field: 'address', message: 'Please enter a full residential address.' });
  else if (address.length > 240) errors.push({ field: 'address', message: 'Address must be under 240 characters.' });

  const specialtyRaw = input.specialties ?? input.specialty ?? input.department ?? input.preferred_specialty;
  const selection = parseSpecialtySelection(
    Array.isArray(specialtyRaw) ? specialtyRaw : specialtyRaw === undefined || specialtyRaw === null ? [] : [specialtyRaw],
  );
  const specialties = selection.ids;
  if (!specialties.length || selection.invalid.length) {
    errors.push({
      field: 'specialty',
      message: `Select at least one preferred specialty/department: ${SPECIALTIES.map((s) => s.formLabel).join(', ')}.`,
    });
  }

  const slotRaw = input.slotId ?? input.slot ?? input.timeslot;
  const slotId = normalizeSlotId(slotRaw);
  if (!slotId) {
    errors.push({ field: 'slotId', message: 'Select one of the 5 available timeslots.' });
  }

  const symptoms = String(input.symptoms ?? '').trim();
  if (symptoms.length > 300) errors.push({ field: 'symptoms', message: 'Symptoms must be under 300 characters.' });

  return {
    ok: errors.length === 0,
    errors,
    value: errors.length
      ? null
      : { name, age, gender, phone, address, specialty: specialties[0], specialties, slotId, symptoms },
  };
}

export function slotOccupied(state, slotId) {
  return state.patients.filter((p) => p.slotId === slotId).length;
}

/** Effective capacity for a slot: staff override when set, otherwise the default. */
export function slotCapacity(state, slotId) {
  const override = state && state.slotCapacities ? Number(state.slotCapacities[slotId]) : NaN;
  if (Number.isFinite(override) && override > 0) return Math.floor(override);
  const slot = SLOTS.find((s) => s.id === slotId);
  return slot ? slot.capacity : 0;
}

export function totalCapacity(state) {
  return SLOTS.reduce((sum, slot) => sum + slotCapacity(state, slot.id), 0);
}

export function slotAvailability(state) {
  const slots = SLOTS.map((slot) => {
    const capacity = slotCapacity(state, slot.id);
    const taken = slotOccupied(state, slot.id);
    const remaining = Math.max(0, capacity - taken);
    return { ...slot, capacity, defaultCapacity: slot.capacity, customCapacity: capacity !== slot.capacity, taken, remaining, full: taken >= capacity };
  });
  return { slots, allSlotsFull: slots.every((s) => s.full), totalCapacity: slots.reduce((sum, s) => sum + s.capacity, 0) };
}

/**
 * Applies staff-defined seat limits per timeslot. Every slot that is present in
 * `capacities` must be a whole number within [MIN_SLOT_CAPACITY, MAX_SLOT_CAPACITY]
 * and never below the number of patients already registered for that slot.
 */
export function updateSlotCapacities(state, capacities = {}) {
  const errors = [];
  const next = { ...(state.slotCapacities || {}) };
  let changed = 0;
  for (const slot of SLOTS) {
    if (!capacities || !Object.prototype.hasOwnProperty.call(capacities, slot.id)) continue;
    const raw = capacities[slot.id];
    const value = typeof raw === 'string' && raw.trim() === '' ? NaN : Number(raw);
    if (!Number.isInteger(value) || value < MIN_SLOT_CAPACITY || value > MAX_SLOT_CAPACITY) {
      errors.push(`Slot ${slot.index} (${slot.label}) capacity must be a whole number between ${MIN_SLOT_CAPACITY} and ${MAX_SLOT_CAPACITY}.`);
      continue;
    }
    const taken = slotOccupied(state, slot.id);
    if (value < taken) {
      errors.push(`Slot ${slot.index} (${slot.label}) already has ${taken} registered patients — capacity cannot be less than ${taken}.`);
      continue;
    }
    if (value === slot.capacity) delete next[slot.id];
    else next[slot.id] = value;
    changed += 1;
  }
  if (errors.length) return { ok: false, errors };
  state.slotCapacities = next;
  save();
  return { ok: true, changed };
}

export function summarizeRegistration(patient) {
  const specialtyIds = patientSpecialtyIds(patient);
  return {
    token: patient.token,
    maskedName: maskName(patient.name),
    slotId: patient.slotId,
    slotLabel: slotLabel(patient.slotId),
    specialtyId: patient.specialty,
    specialties: patientSpecialties(patient),
    specialtyLabel: patientSpecialtiesLabel(patient),
    status: patient.status,
    createdAt: patient.createdAt,
  };
}

export function findExistingByPhone(state, phone) {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  return state.patients.find((p) => p.phoneLocal === normalized.local) || null;
}

export function createPatientRecord(state, data, source) {
  const usedTokens = new Set(
    state.patients.map((p) => Number(p.token)).filter((value) => Number.isInteger(value) && value > 0),
  );
  let token = 1;
  while (usedTokens.has(token)) token += 1;
  state.tokenSeq = Math.max(token, ...usedTokens);
  const patient = {
    id: crypto.randomUUID(),
    token,
    name: data.name,
    age: data.age,
    gender: data.gender,
    phone: data.phone.e164,
    phoneLocal: data.phone.local,
    address: data.address,
    specialty: data.specialty,
    specialties: Array.isArray(data.specialties) && data.specialties.length
      ? [...data.specialties]
      : [data.specialty].filter(Boolean),
    slotId: data.slotId,
    symptoms: data.symptoms || '',
    source,
    status: 'waiting',
    createdAt: new Date().toISOString(),
    calledAt: null,
    completedAt: null,
    absentAt: null,
  };
  state.patients.push(patient);
  return patient;
}

export function registerPatient(state, payload, { source = 'online', allowOverflow = false } = {}) {
  if (source === 'online') {
    if (!state.registrationOpen || state.publicView === 'closed') {
      return fail(409, 'registration_closed', 'Registration has closed for this camp');
    }
  }

  const validation = validatePatientInput(payload);
  if (!validation.ok) {
    const first = validation.errors[0];
    return fail(400, 'invalid', first ? first.message : 'Please correct the highlighted fields.', {
      errors: validation.errors,
      errorsByField: Object.fromEntries(validation.errors.map((e) => [e.field, e.message])),
    });
  }
  const data = validation.value;

  const closedSelection = closedSpecialtiesForSelection(state, data.specialties);
  if (closedSelection.length) {
    const labels = closedSelection.map((id) => specialtyLabel(id)).join(', ');
    const message = `Registration is closed for: ${labels}. Please choose another department.`;
    return fail(400, 'department_closed', message, {
      errors: [{ field: 'specialty', message }],
      errorsByField: { specialty: message },
    });
  }

  const slot = slotById(data.slotId);
  const taken = slotOccupied(state, data.slotId);
  const capacity = slotCapacity(state, data.slotId);
  const overflowAllowed = source === 'walkin' && allowOverflow;
  if (taken >= capacity && !overflowAllowed) {
    const { allSlotsFull } = slotAvailability(state);
    return fail(
      409,
      allSlotsFull ? 'all_slots_full' : 'slot_full',
      `Slot ${slot.label} is full (${capacity}/${capacity} seats). Please choose another timeslot.`,
      { allSlotsFull, slotId: slot.id },
    );
  }

  const patient = createPatientRecord(state, data, source);
  save();
  return { ok: true, patient, slot };
}

export function registrationPayload(patient) {
  const specialtyIds = patientSpecialtyIds(patient);
  const primaryId = specialtyIds[0] || patient.specialty;
  const sp = specialtyById(primaryId);
  const slot = slotById(patient.slotId);
  const specialties = specialtyIds.map((id) => {
    const item = specialtyById(id);
    return {
      id,
      label: item ? item.formLabel : id,
      department: item ? item.department : null,
      doctor: item ? item.doctor : null,
    };
  });
  return {
    id: patient.id,
    token: patient.token,
    name: patient.name,
    age: patient.age,
    gender: patient.gender,
    phone: patient.phone,
    address: patient.address,
    symptoms: patient.symptoms,
    specialtyId: patient.specialty,
    specialtyIds,
    specialtyLabel: patientSpecialtiesLabel(patient),
    specialties,
    specialtyLabels: patientSpecialties(patient).map((id) => {
      const item = specialtyById(id);
      return item ? item.formLabel : String(id);
    }),
    department: sp ? sp.department : null,
    doctor: patientSpecialtiesDoctor(patient),
    slotId: patient.slotId,
    slotLabel: slot ? slot.label : patient.slotId,
    status: patient.status,
    source: patient.source,
    date: EVENT.dateShort,
    time: EVENT.time,
    venue: EVENT.venue,
    createdAt: patient.createdAt,
  };
}

function latest(list) {
  return [...list].sort((a, b) => String(b.calledAt || '').localeCompare(String(a.calledAt || '')))[0] || null;
}

function lowestToken(list) {
  return [...list].sort((a, b) => a.token - b.token)[0] || null;
}

/**
 * Coordinator live dashboard payload: aggregate counts plus the minimal patient
 * list needed for lookup (name, contact number, token, slot and status).
 * Addresses, symptoms and other private details are deliberately excluded.
 */
export function buildCoordinatorDashboard(state) {
  const status = buildPublicStatus(state);
  const { slots, allSlotsFull } = slotAvailability(state);
  const patients = Array.isArray(state.patients) ? state.patients : [];
  const capacity = totalCapacity(state);
  const occupied = slots.reduce((sum, slot) => sum + Number(slot.taken || 0), 0);

  const sourceCounts = { online: 0, walkin: 0, offline: 0, other: 0 };
  for (const patient of patients) {
    const source = String(patient.source || 'online').toLowerCase();
    if (source === 'online' || source === 'public') sourceCounts.online += 1;
    else if (source === 'walkin' || source === 'walk-in' || source === 'staff') sourceCounts.walkin += 1;
    else if (source === 'offline') sourceCounts.offline += 1;
    else sourceCounts.other += 1;
  }

  const lastRegisteredAt = patients.reduce((latest, patient) => {
    if (!patient.createdAt) return latest;
    return !latest || patient.createdAt > latest ? patient.createdAt : latest;
  }, null);

  const contactPatients = [...patients]
    .sort((a, b) => Number(a.token) - Number(b.token))
    .map((patient) => {
      const rawPhone = String(patient.phoneLocal || patient.phone || '');
      const normalized = normalizePhone(rawPhone);
      return {
        id: patient.id,
        token: patient.token,
        name: patient.name || '',
        phone: normalized ? normalized.local : rawPhone.replace(/\D/g, ''),
        specialtyLabel: patientSpecialtiesLabel(patient),
        slotLabel: slotLabel(patient.slotId),
        status: patient.status || 'waiting',
        createdAt: patient.createdAt || null,
      };
    });

  return {
    event: {
      title: EVENT.title,
      programme: EVENT.programme,
      organiser: EVENT.organiser,
      date: EVENT.date,
      time: EVENT.time,
      venue: EVENT.venue,
    },
    state: {
      publicView: state.publicView,
      registrationOpen: Boolean(state.registrationOpen),
      updatedAt: state.updatedAt || null,
    },
    summary: {
      total: status.total,
      waiting: status.waiting,
      inProgress: status.inProgress,
      completed: status.completed,
      absent: status.absent,
      progressPercent: status.progressPercent,
      totalCapacity: capacity,
      occupied,
      remainingSeats: Math.max(0, capacity - occupied),
      seatsFilledPercent: capacity ? Math.min(100, Math.round((occupied / capacity) * 100)) : 0,
      allSlotsFull,
      slotsFullCount: slots.filter((slot) => slot.full).length,
      sourceCounts,
      lastRegisteredAt,
    },
    patients: contactPatients,
    slots: slots.map((slot) => ({
      id: slot.id,
      index: slot.index,
      label: slot.label,
      taken: slot.taken,
      capacity: slot.capacity,
      remaining: slot.remaining,
      full: slot.full,
    })),
    specialties: status.specialties.map((specialty) => ({
      id: specialty.id,
      short: specialty.short,
      formLabel: specialty.formLabel,
      registered: specialty.registered,
      waiting: specialty.waiting,
      inProgress: specialty.inProgress,
      completed: specialty.completed,
    })),
    generatedAt: status.generatedAt,
  };
}

export function normalizeMaxConcurrentInProgress(value, fallback = DEFAULT_MAX_CONCURRENT_IN_PROGRESS) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(
    MAX_CONCURRENT_IN_PROGRESS,
    Math.max(MIN_CONCURRENT_IN_PROGRESS, Math.round(num)),
  );
}

function publicActivePatient(patient) {
  const ids = patientSpecialtyIds(patient);
  const activeShorts = ids.map((id) => (specialtyById(id) || {}).short || id);
  const activeDoctors = ids.map((id) => (specialtyById(id) || {}).doctor).filter(Boolean);
  return {
    token: patient.token,
    maskedName: maskName(patient.name),
    specialtyId: ids[0] || patient.specialty,
    specialtyIds: ids,
    specialtyLabel: activeShorts.join(' + ') || patient.specialty,
    doctor: activeDoctors.join(', '),
    calledAt: patient.calledAt,
  };
}

function publicCompletedPatient(patient) {
  const ids = patientSpecialtyIds(patient);
  return {
    token: patient.token,
    maskedName: maskName(patient.name),
    specialtyId: ids[0] || patient.specialty,
    specialtyIds: ids,
    specialtyLabel: patientSpecialtiesLabel(patient),
    completedAt: patient.completedAt || null,
  };
}

export function buildPublicStatus(state) {
  const patients = state.patients;
  const total = patients.length;
  const completedList = patients
    .filter((p) => p.status === 'completed')
    .sort((a, b) => {
      const timeDiff = (Date.parse(b.completedAt || 0) || 0) - (Date.parse(a.completedAt || 0) || 0);
      return timeDiff !== 0 ? timeDiff : Number(b.token) - Number(a.token);
    });
  const completed = completedList.length;
  const waiting = patients.filter((p) => p.status === 'waiting').length;
  const inProgress = patients.filter((p) => p.status === 'in-progress');
  const absent = patients.filter((p) => p.status === 'absent').length;
  const progressPercent = total ? Math.round((completed / total) * 100) : 0;

  const current = latest(inProgress);
  const activePatients = [...inProgress].sort((a, b) => {
    const timeDiff = (Date.parse(b.calledAt || 0) || 0) - (Date.parse(a.calledAt || 0) || 0);
    return timeDiff !== 0 ? timeDiff : Number(b.token) - Number(a.token);
  });
  const specialties = SPECIALTIES.map((sp) => {
    const mine = patients.filter((p) => specializesIn(p, sp.id));
    const activeForSpecialty = [...mine]
      .filter((p) => p.status === 'in-progress')
      .sort((a, b) => {
        const timeDiff = (Date.parse(b.calledAt || 0) || 0) - (Date.parse(a.calledAt || 0) || 0);
        return timeDiff !== 0 ? timeDiff : Number(b.token) - Number(a.token);
      });
    const currentForSpecialty = activeForSpecialty[0] || null;
    const nextWaiting = lowestToken(mine.filter((p) => p.status === 'waiting'));
    return {
      id: sp.id,
      short: sp.short,
      formLabel: sp.formLabel,
      department: sp.department,
      doctor: sp.doctor,
      photo: sp.photo || null,
      current: currentForSpecialty
        ? { token: currentForSpecialty.token, maskedName: maskName(currentForSpecialty.name), calledAt: currentForSpecialty.calledAt }
        : null,
      currentPatients: activeForSpecialty.map(publicActivePatient),
      nextToken: nextWaiting ? nextWaiting.token : null,
      completed: mine.filter((p) => p.status === 'completed').length,
      waiting: mine.filter((p) => p.status === 'waiting').length,
      inProgress: mine.filter((p) => p.status === 'in-progress').length,
      registered: mine.length,
    };
  });

  const { slots, allSlotsFull } = slotAvailability(state);
  const busiest = [...SLOTS].sort((a, b) => slotOccupied(state, b.id) - slotOccupied(state, a.id))[0];
  const activeIds = current ? patientSpecialtyIds(current) : [];
  const activeShorts = activeIds.map((id) => (specialtyById(id) || {}).short || id);
  const activeDoctors = activeIds.map((id) => (specialtyById(id) || {}).doctor).filter(Boolean);
  const publicPatients = [...patients]
    .sort((a, b) => Number(a.token) - Number(b.token))
    .map((patient) => ({
      token: patient.token,
      maskedName: maskName(patient.name),
      specialtyIds: patientSpecialtyIds(patient),
      specialtyLabel: patientSpecialtiesLabel(patient),
      status: patient.status || 'waiting',
    }));

  return {
    publicView: state.publicView,
    registrationOpen: state.registrationOpen,
    total,
    completed,
    waiting,
    inProgress: inProgress.length,
    inProgressPatients: activePatients.map(publicActivePatient),
    completedPatients: completedList.map(publicCompletedPatient),
    maxConcurrentInProgress: normalizeMaxConcurrentInProgress(state.maxConcurrentInProgress),
    absent,
    progressPercent,
    currentlyServing: current
      ? {
          token: current.token,
          maskedName: maskName(current.name),
          specialtyId: activeIds[0] || current.specialty,
          specialtyIds: activeIds,
          specialtyLabel: activeShorts.join(' + ') || current.specialty,
          doctor: activeDoctors.join(', '),
          calledAt: current.calledAt,
        }
      : null,
    specialties,
    patients: publicPatients,
    currentSlotLabel: allSlotsFull ? null : busiest ? busiest.label : null,
    generatedAt: new Date().toISOString(),
  };
}

/** Queue transitions ------------------------------------------------------ */

export function callNextForSpecialty(state, specialtyInput) {
  const specialtyId = normalizeSpecialty(specialtyInput);
  if (!specialtyId) return fail(400, 'invalid_specialty', 'Choose a valid specialty to call the next patient.');
  const sp = specialtyById(specialtyId);
  const activePatients = state.patients
    .filter((p) => specializesIn(p, specialtyId) && p.status === 'in-progress')
    .sort((a, b) => Number(a.token) - Number(b.token));
  const maxConcurrent = normalizeMaxConcurrentInProgress(state.maxConcurrentInProgress);
  if (activePatients.length >= maxConcurrent) {
    const active = activePatients[0];
    const message =
      maxConcurrent === 1
        ? `Token #${active.token} is still in consultation for ${sp.short}. Mark it completed or absent before calling the next patient.`
        : `${maxConcurrent} consultations are already in progress for ${sp.short} (Tokens ${activePatients
            .map((p) => `#${p.token}`)
            .join(', ')}). Mark one completed or absent before calling the next patient.`;
    return fail(409, 'consultation_in_progress', message, {
      activeToken: active.token,
      activeTokens: activePatients.map((p) => p.token),
      maxConcurrentInProgress: maxConcurrent,
    });
  }
  const nextPatient = lowestToken(state.patients.filter((p) => specializesIn(p, specialtyId) && p.status === 'waiting'));
  if (!nextPatient) return fail(404, 'no_waiting_patients', `No patients are waiting for ${sp.short}.`);

  nextPatient.status = 'in-progress';
  nextPatient.calledAt = new Date().toISOString();

  const following = lowestToken(
    state.patients.filter(
      (p) => specializesIn(p, specialtyId) && p.status === 'waiting' && p.token > nextPatient.token,
    ),
  );
  save();
  return { ok: true, patient: nextPatient, following, specialty: sp };
}

export function callSpecificPatient(state, patientId, { ignoreExisting = false } = {}) {
  const patient = state.patients.find((p) => p.id === patientId);
  if (!patient) return fail(404, 'not_found', 'Patient record not found.');
  if (patient.status === 'completed' || patient.status === 'absent') {
    return fail(409, 'invalid_state', `Token #${patient.token} is already marked ${patient.status}.`);
  }
  if (patient.status === 'in-progress') {
    return fail(409, 'already_in_progress', `Token #${patient.token} is already in consultation.`);
  }
  const selectedIds = patientSpecialtyIds(patient);
  const primaryId = selectedIds[0] || patient.specialty;
  const sp = specialtyById(primaryId) || { short: patient.specialty };
  const maxConcurrent = normalizeMaxConcurrentInProgress(state.maxConcurrentInProgress);
  const specialtyIds = selectedIds.length ? selectedIds : [primaryId];
  const activePatients = state.patients
    .filter(
      (p) =>
        p.id !== patient.id &&
        p.status === 'in-progress' &&
        specialtyIds.some((id) => patientHasSpecialty(p, id)),
    )
    .sort((a, b) => Number(a.token) - Number(b.token));
  let blockingActive = null;
  let blockingSpecialty = null;
  for (const id of specialtyIds) {
    const activeForSpecialty = activePatients.filter((p) => patientHasSpecialty(p, id));
    if (activeForSpecialty.length >= maxConcurrent) {
      blockingActive = activeForSpecialty[0];
      blockingSpecialty = specialtyById(id) || { short: patientShortNames(patient) };
      break;
    }
  }
  if (blockingActive && !ignoreExisting) {
    const message =
      maxConcurrent === 1
        ? `Token #${blockingActive.token} is still in consultation for ${patientShortNames(blockingActive)}. Mark it completed or absent first.`
        : `${maxConcurrent} consultations are already in progress for ${blockingSpecialty.short}. Mark one completed or absent first.`;
    return fail(409, 'consultation_in_progress', message, {
      activeToken: blockingActive.token,
      maxConcurrentInProgress: maxConcurrent,
    });
  }
  patient.status = 'in-progress';
  patient.calledAt = new Date().toISOString();
  const following = lowestToken(
    state.patients.filter(
      (p) => p.status === 'waiting' && p.token > patient.token && patientSpecialties(patient).some((id) => specializesIn(p, id)),
    ),
  );
  save();
  return { ok: true, patient, following, specialty: sp };
}

export function finishPatient(state, patientId, outcome) {
  const patient = state.patients.find((p) => p.id === patientId);
  if (!patient) return fail(404, 'not_found', 'Patient record not found.');
  if (outcome === 'completed') {
    if (patient.status !== 'in-progress') {
      return fail(409, 'invalid_state', 'Only a patient currently in consultation can be marked completed.');
    }
    patient.status = 'completed';
    patient.completedAt = new Date().toISOString();
  } else if (outcome === 'absent') {
    if (patient.status === 'completed' || patient.status === 'absent') {
      return fail(409, 'invalid_state', `Token #${patient.token} is already marked ${patient.status}.`);
    }
    patient.status = 'absent';
    patient.absentAt = new Date().toISOString();
  } else {
    return fail(400, 'invalid_outcome', 'Outcome must be "completed" or "absent".');
  }
  save();
  return { ok: true, patient };
}

export function deletePatient(state, patientId) {
  const index = state.patients.findIndex((p) => p.id === patientId);
  if (index === -1) return fail(404, 'not_found', 'Patient record not found.');
  const [patient] = state.patients.splice(index, 1);
  state.outbox = (state.outbox || []).filter((record) => record.patientId !== patient.id);
  save();
  return { ok: true, patient, publicStatus: buildPublicStatus(state) };
}

export function waitingPatientFor(state, specialtyId, afterToken) {
  return lowestToken(
    state.patients.filter(
      (p) => specializesIn(p, specialtyId) && p.status === 'waiting' && (afterToken === undefined || p.token > afterToken),
    ),
  );
}

export function loadCampState() {
  return getState();
}

/**
 * Public self-service cancellation: the caller must know both the registered
 * phone number and the token number, so a stranger cannot delete someone
 * else's registration just by guessing a phone number.
 */
export function cancelRegistrationByPhoneToken(state, { phone, token, id } = {}) {
  const normalized = normalizePhone(phone);
  if (!normalized) return { ok: false, status: 400, code: 'invalid', error: 'Enter the 10-digit mobile number used at registration.' };
  const tokenNumber = Number(token);
  if (!Number.isInteger(tokenNumber) || tokenNumber < 1) {
    return { ok: false, status: 400, code: 'invalid', error: 'Enter the token number issued at registration.' };
  }
  const patient = state.patients.find(
    (p) => p.phoneLocal === normalized.local && Number(p.token) === tokenNumber,
  );
  if (!patient) {
    return { ok: false, status: 404, code: 'not_found', error: 'No registration found for that mobile number and token.' };
  }
  if (id && patient.id !== id) {
    return { ok: false, status: 404, code: 'not_found', error: 'No registration found for that mobile number and token.' };
  }
  return deletePatient(state, patient.id);
}
