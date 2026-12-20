import { useCallback, useEffect, useRef, useState } from 'react';

const STAFF_TOKEN_KEY = 'njms-staff-token';

export function getStaffToken() {
  try {
    return localStorage.getItem(STAFF_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStaffToken(token) {
  try {
    localStorage.setItem(STAFF_TOKEN_KEY, token);
  } catch {
    /* storage unavailable */
  }
}

export function clearStaffToken() {
  try {
    localStorage.removeItem(STAFF_TOKEN_KEY);
  } catch {
    /* storage unavailable */
  }
}

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data || {};
  }
}

export async function apiDownload(path, fallbackFilename, { staff = false } = {}) {
  const headers = {};
  if (staff) {
    const token = getStaffToken();
    if (token) headers['x-staff-token'] = token;
  }
  let res;
  try {
    res = await fetch(path, { method: 'GET', headers });
  } catch {
    throw new ApiError('Unable to reach the camp server. Check your connection and try again.', 0, {});
  }
  if (!res.ok) {
    const contentType = res.headers.get('content-type') || '';
    let data = {};
    if (contentType.includes('application/json')) {
      data = await res.json().catch(() => ({}));
    } else {
      const text = await res.text().catch(() => '');
      data = { error: text || undefined };
    }
    const message = (data && data.error) || `Request failed with status ${res.status}.`;
    throw new ApiError(message, res.status, data);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  let filename = fallbackFilename;
  const match = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disposition);
  if (match && match[1]) {
    try {
      filename = decodeURIComponent(match[1].replace(/"/g, '').trim());
    } catch {
      filename = match[1].replace(/"/g, '').trim() || fallbackFilename;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { filename, size: blob.size };
}

export async function apiRequest(path, { method = 'GET', body, staff = false, asText = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (staff) {
    const token = getStaffToken();
    if (token) headers['x-staff-token'] = token;
  }
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Unable to reach the camp server. Check your connection and try again.', 0, {});
  }
  const contentType = res.headers.get('content-type') || '';
  const data = asText || !contentType.includes('application/json') ? await res.text() : await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (data && data.error) || `Request failed with status ${res.status}.`;
    throw new ApiError(message, res.status, data);
  }
  return data;
}

/** Downloads an authenticated staff file (PDF/XLSX export) and saves it in the browser. */
export async function downloadStaffFile(path, fallbackName = 'export') {
  const headers = {};
  const token = getStaffToken();
  if (token) headers['x-staff-token'] = token;
  let res;
  try {
    res = await fetch(path, { headers });
  } catch {
    throw new ApiError('Unable to reach the camp server. Check your connection and try again.', 0, {});
  }
  if (!res.ok) {
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json().catch(() => ({})) : {};
    throw new ApiError((data && data.error) || `Export failed with status ${res.status}.`, res.status, data);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1]) : fallbackName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return filename;
}

/** Loads data immediately and optionally re-polls on an interval. */
export function usePolling(loader, intervalMs = 0) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const refresh = useCallback(async () => {
    try {
      const result = await loaderRef.current();
      setData(result);
      setError(null);
      return result;
    } catch (err) {
      setError(err);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const run = async () => {
      try {
        const result = await loaderRef.current();
        if (alive) {
          setData(result);
          setError(null);
        }
      } catch (err) {
        if (alive) setError(err);
      } finally {
        if (alive) setLoading(false);
      }
    };
    run();
    if (!intervalMs) {
      return () => {
        alive = false;
      };
    }
    const id = setInterval(run, intervalMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [intervalMs]);

  return { data, setData, error, loading, refresh };
}

/** Ticking clock for elapsed-wait labels. */
export function useNow(intervalMs = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function formatElapsed(fromIso, now) {
  if (!fromIso) return '—';
  const ms = Math.max(0, now - new Date(fromIso).getTime());
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
