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
