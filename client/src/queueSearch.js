export function normalizeQueueSearch(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function extractQueueTokenQuery(value) {
  const normalized = normalizeQueueSearch(value);
  const tokenQuery = normalized.replace(/^token\s*/i, '').replace(/^#/, '').trim();
  return /^\d+$/.test(tokenQuery) ? tokenQuery : null;
}

export function filterQueuePatients(patients, rawQuery) {
  const list = Array.isArray(patients) ? patients : [];
  const query = normalizeQueueSearch(rawQuery);
  if (!query) return list;

  const tokenQuery = extractQueueTokenQuery(query);
  if (tokenQuery) {
    return list.filter((patient) => String(patient?.token ?? '') === tokenQuery);
  }

  const compactQuery = query.replace(/\s+/g, '');
  return list.filter((patient) => {
    const masked = normalizeQueueSearch(patient?.maskedName);
    return masked.includes(query) || masked.replace(/\s+/g, '').includes(compactQuery);
  });
}

function normalizeTokenDigits(value) {
  return String(value ?? '').trim().replace(/^0+(?=\d)/, '');
}

function normalizePhoneDigits(value) {
  return normalizeQueueSearch(value).replace(/\D+/g, '');
}

function buildStaffSearchText(patient, { specialtyById, slots, sourceLabels, statusLabels }) {
  const specialtyIds =
    Array.isArray(patient?.specialties) && patient.specialties.length
      ? patient.specialties
      : [patient?.specialty];
  const specialtyText = specialtyIds
    .filter(Boolean)
    .flatMap((id) => {
      const specialty = specialtyById.get(id);
      return [id, specialty?.short, specialty?.department, specialty?.doctor];
    });
  const slot = slots.find((item) => item.id === patient?.slotId);

  return [
    patient?.token != null ? `#${patient.token}` : '',
    patient?.token,
    patient?.name,
    patient?.phone,
    normalizePhoneDigits(patient?.phone),
    patient?.symptoms,
    patient?.address,
    patient?.slotId,
    slot?.label,
    patient?.slotLabel,
    patient?.specialty,
    ...specialtyText,
    patient?.status,
    statusLabels?.[patient?.status],
    patient?.source,
    sourceLabels?.[patient?.source],
  ]
    .filter((item) => item !== undefined && item !== null && item !== '')
    .map((item) => normalizeQueueSearch(item))
    .join(' ');
}

export function filterCompletablePatients(patients, rawQuery, options = {}) {
  const active = (Array.isArray(patients) ? patients : []).filter(
    (patient) => patient?.status === 'in-progress',
  );
  return filterStaffQueuePatients(active, rawQuery, options).sort((a, b) => a.token - b.token);
}

export function filterStaffQueuePatients(patients, rawQuery, options = {}) {
  const list = Array.isArray(patients) ? patients : [];
  const query = normalizeQueueSearch(rawQuery);
  if (!query) return list;

  const { specialties = [], slots = [], sourceLabels = {}, statusLabels = {} } = options || {};
  const specialtyById = new Map((Array.isArray(specialties) ? specialties : []).map((sp) => [sp.id, sp]));

  const explicitToken = /^#|^token\b/i.test(query);
  const tokenQuery = query.replace(/^token\s*/i, '').replace(/^#/, '').trim();
  if (explicitToken) {
    if (!/^\d+$/.test(tokenQuery)) return [];
    const expectedToken = normalizeTokenDigits(tokenQuery);
    return list.filter((patient) => normalizeTokenDigits(patient?.token) === expectedToken);
  }

  if (/^\d+$/.test(query)) {
    const expectedToken = normalizeTokenDigits(query);
    const shortTokenQuery = query.length <= 4;
    return list.filter((patient) => {
      if (normalizeTokenDigits(patient?.token) === expectedToken) return true;
      if (shortTokenQuery) return false;
      return normalizePhoneDigits(patient?.phone).includes(query);
    });
  }

  const terms = query.split(/\s+/).filter(Boolean);
  return list.filter((patient) => {
    const text = buildStaffSearchText(patient, {
      specialtyById,
      slots: Array.isArray(slots) ? slots : [],
      sourceLabels,
      statusLabels,
    });
    const compactText = text.replace(/\s+/g, '');
    return terms.every((term) => text.includes(term) || compactText.includes(term.replace(/\s+/g, '')));
  });
}
