import { SLOTS } from './constants.js';
import { save } from './store.js';
import {
  createPatientRecord,
  normalizePhone,
  slotAvailability,
  slotCapacity,
  slotOccupied,
  validatePatientInput,
} from './domain.js';

export const CSV_COLUMNS = ['full_name', 'age', 'gender', 'phone', 'address', 'specialty', 'symptoms', 'slot'];
export const REQUIRED_COLUMNS = ['full_name', 'age', 'gender', 'phone', 'address', 'specialty', 'slot'];

const HEADER_ALIASES = {
  full_name: ['full_name', 'fullname', 'name', 'patient_name', 'patientname', 'patient name', 'full name'],
  age: ['age', 'years', 'age_years', 'age (years)'],
  gender: ['gender', 'sex'],
  phone: ['phone', 'mobile', 'phone_number', 'mobile_number', 'contact', 'contact_number', 'whatsapp', 'phone number', 'mobile number'],
  address: ['address', 'residential_address', 'residence', 'address_line', 'full_address'],
  specialty: ['specialty', 'speciality', 'department', 'preferred_specialty', 'preferred_speciality', 'preferred specialty'],
  symptoms: ['symptoms', 'reason', 'reason_for_visit', 'complaint', 'complaints', 'symptom'],
  slot: ['slot', 'timeslot', 'time_slot', 'slot_no', 'slot_number', 'slot_id', 'time_slot_no'],
};

function normalizeHeader(raw) {
  const key = String(raw || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some((alias) => alias.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ') === key)) return canonical;
  }
  return null;
}

export function buildTemplateCsv() {
  return `${CSV_COLUMNS.join(',')}\r\n`;
}

export function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else if (ch === '\r') {
      if (src[i + 1] !== '\n') {
        row.push(field);
        field = '';
        rows.push(row);
        row = [];
      }
    } else field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));
}

/**
 * Imports offline registrations. Valid rows are added to the camp roster with
 * sequential tokens; invalid, duplicate and over-capacity rows are reported.
 */
export function importCsv(state, csvText) {
  const rows = parseCsv(csvText);
  if (!rows.length) {
    return { ok: false, error: 'The uploaded file is empty.' };
  }
  const header = rows[0].map(normalizeHeader);
  const missingColumns = REQUIRED_COLUMNS.filter((col) => !header.includes(col));
  if (missingColumns.length) {
    return {
      ok: false,
      error: `Missing required column(s): ${missingColumns.join(', ')}. Download the template and map your file to it.`,
      headers: rows[0],
    };
  }
  const dataRows = rows.slice(1);
  if (!dataRows.length) {
    return { ok: false, error: 'The file has a header row but no patient rows.' };
  }

  const seenPhones = new Map(state.patients.map((p) => [p.phoneLocal, p]));
  const occupied = Object.fromEntries(SLOTS.map((slot) => [slot.id, slotOccupied(state, slot.id)]));
  const capacities = Object.fromEntries(SLOTS.map((slot) => [slot.id, slotCapacity(state, slot.id)]));
  const errors = [];
  const importedPatients = [];
  let imported = 0;

  dataRows.forEach((cells, index) => {
    const line = index + 2;
    const raw = {};
    header.forEach((key, i) => {
      if (key) raw[key] = cells[i] === undefined ? '' : String(cells[i]).trim();
    });

    const validation = validatePatientInput(raw);
    const rowErrors = validation.errors.map((e) => e.message);
    const normalizedPhone = normalizePhone(raw.phone);

    if (normalizedPhone && seenPhones.has(normalizedPhone.local)) {
      const existing = seenPhones.get(normalizedPhone.local);
      rowErrors.push(
        existing && existing.token
          ? `Phone number already registered on the roster (token #${existing.token}).`
          : 'Phone number appears more than once in the uploaded file.',
      );
    }

    if (validation.value) {
      const slot = SLOTS.find((s) => s.id === validation.value.slotId);
      if (occupied[slot.id] >= capacities[slot.id]) {
        rowErrors.push(`Slot ${slot.index} (${slot.label}) has reached its ${capacities[slot.id]}-seat capacity.`);
      }
    }

    if (rowErrors.length) {
      errors.push({
        line,
        name: raw.full_name || '',
        phone: raw.phone || '',
        slot: raw.slot || '',
        errors: rowErrors,
      });
      return;
    }

    const patient = createPatientRecord(state, validation.value, 'offline');
    occupied[patient.slotId] += 1;
    seenPhones.set(patient.phoneLocal, patient);
    importedPatients.push(patient);
    imported += 1;
  });

  save();
  return {
    ok: true,
    total: dataRows.length,
    imported,
    rejected: errors.length,
    errors,
    importedPatients,
    slots: slotAvailability(state),
  };
}
