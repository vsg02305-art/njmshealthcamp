import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  apiDownload,
  apiRequest,
  clearStaffToken,
  downloadStaffFile,
  formatDateTime,
  formatElapsed,
  getStaffToken,
  setStaffToken,
  useNow,
  usePolling,
} from './api.js';
import SpecialtyMultiSelect from './SpecialtyMultiSelect.jsx';
import { filterCompletablePatients, filterStaffQueuePatients } from './queueSearch.js';

const TABS = [
  { id: 'control', label: 'Camp Control' },
  { id: 'queue', label: 'Live Queue Console' },
  { id: 'walkin', label: 'Walk-in Registration' },
  { id: 'offline', label: 'Offline Upload' },
  { id: 'outbox', label: 'Notification Outbox' },
];

const OUTBOX_CATEGORIES = [
  { id: 'registration_confirmation', label: 'Registration Confirmation' },
  { id: 'turn_approaching', label: 'Turn Approaching' },
  { id: 'turn_called', label: 'Turn Called' },
];

const EMPTY_WALKIN = {
  name: '',
  age: '',
  gender: '',
  phone: '',
  address: '',
  specialties: [],
  slotId: '',
  symptoms: '',
};

function localPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

function defaultSlotId(slots, publicStatus) {
  const label = publicStatus && publicStatus.currentSlotLabel;
  const match = (slots || []).find((s) => s.label === label && !s.full);
  return match ? match.id : '';
}

function StatusBadge({ status, label }) {
  return <span className={`badge badge-${status}`}>{label || status}</span>;
}

function patientSpecialtyIds(patient) {
  const raw =
    Array.isArray(patient?.specialties) && patient.specialties.length
      ? patient.specialties
      : [patient?.specialty];
  return [...new Set(raw.filter(Boolean))];
}

function patientSpecialtyShort(patient, specialties, separator = ' / ') {
  const names = patientSpecialtyIds(patient).map((id) => {
    const sp = specialties.find((item) => item.id === id);
    return sp ? sp.short : id;
  });
  return names.length ? names.join(separator) : '—';
}

function notifySummary(notifications) {
  const list = (notifications || []).filter(Boolean);
  if (!list.length) return '';
  const failed = list.filter((n) => n.status === 'failed');
  if (failed.length === 0) {
    return ` ${list.length} notification${list.length === 1 ? '' : 's'} dispatched.`;
  }
  if (failed.length === list.length) {
    return ' Notification dispatch failed and was logged in the Notification Outbox.';
  }
  return ` ${list.length - failed.length} notification(s) dispatched, ${failed.length} failed and logged in the outbox.`;
}

/* ---------- Entry / auth ---------- */

export default function StaffApp() {
  const [token, setToken] = useState(() => getStaffToken());
  if (!token) {
    return (
      <StaffLogin
        onLogin={(t) => {
          setStaffToken(t);
          setToken(t);
        }}
      />
    );
  }
  return (
    <StaffDashboard
      onLogout={() => {
        clearStaffToken();
        setToken('');
      }}
    />
  );
}

function StaffLogin({ onLogin }) {
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    if (!passcode.trim()) {
      setError('Enter the staff passcode.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest('/api/staff/login', { method: 'POST', body: { passcode: passcode.trim() } });
      onLogin(res.token);
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="card login-card">
        <div className="emblem">
          <img src="/logo.jpeg?v=2" alt="Nagpur Jila Maheshwari Sabha emblem" />
        </div>
        <h1>Staff Dashboard</h1>
        <p className="muted">
          NJMS Arogya Health Camp 2026 — camp control, live queue, walk-in registration, offline upload and
          notification outbox.
        </p>
        <form onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label htmlFor="staff-passcode">Staff Passcode</label>
            <input
              id="staff-passcode"
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              autoComplete="current-password"
              placeholder="Enter staff passcode"
              disabled={busy}
              autoFocus
            />
          </div>
          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}
          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign In'}
            </button>
            <Link className="btn btn-outline" to="/">
              Back to Public Portal
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ---------- Dashboard shell ---------- */

function StaffDashboard({ onLogout }) {
  const [tab, setTab] = useState('control');
  const [busyAction, setBusyAction] = useState(false);

  const { data, setData, error, loading, refresh } = usePolling(async () => {
    try {
      return await apiRequest('/api/staff/overview', { staff: true });
    } catch (err) {
      if (err && err.status === 401) onLogout();
      throw err;
    }
  }, 5000);

  async function perform(action) {
    if (busyAction) return { ok: false, error: new Error('Another action is still in progress.') };
    setBusyAction(true);
    try {
      const result = await action();
      if (result && typeof result === 'object' && result.overview) setData(result.overview);
      await refresh();
      return { ok: true, result };
    } catch (err) {
      if (err && err.status === 401) {
        onLogout();
        return { ok: false, error: new Error('Your staff session has expired. Please sign in again.') };
      }
      refresh();
      return { ok: false, error: err };
    } finally {
      setBusyAction(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="loading">
        <div className="spinner" aria-hidden="true" />
        <span>Loading staff dashboard…</span>
      </div>
    );
  }
  if (!data && error) {
    return (
      <div className="loading">
        <strong style={{ color: 'var(--maroon-900)', fontSize: 18 }}>Unable to load the staff dashboard</strong>
        <span>{error.message || 'Please check your connection and try again.'}</span>
        <div className="btn-row" style={{ justifyContent: 'center' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => refresh()}>
            Retry
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={onLogout}>
            Sign Out
          </button>
        </div>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="staff-shell">
      <header className="site-header">
        <div className="container">
          <div className="emblem">
            <img src="/logo.jpeg?v=2" alt="Nagpur Jila Maheshwari Sabha emblem" />
          </div>
          <div className="brand-block">
            <p className="brand-title">Staff Dashboard</p>
            <p className="brand-sub">{data.event.title}</p>
          </div>
          <div className="header-links">
            <Link className="header-link" to="/">
              Public Portal
            </Link>
            <button type="button" className="btn btn-outline btn-sm header-signout" onClick={onLogout}>
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="container staff-main">
        {error && (
          <div className="alert alert-warn" role="status">
            Connection issue while refreshing: {error.message || 'request failed'}. Showing the last loaded data.
          </div>
        )}
        <div className="staff-tabs" role="tablist" aria-label="Staff sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`staff-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'control' && <ControlConsole data={data} perform={perform} busy={busyAction} />}
        {tab === 'queue' && <QueueConsole data={data} perform={perform} busy={busyAction} />}
        {tab === 'walkin' && <WalkInForm data={data} perform={perform} busy={busyAction} />}
        {tab === 'offline' && <OfflineUpload data={data} perform={perform} busy={busyAction} />}
        {tab === 'outbox' && <OutboxLog data={data} />}
      </main>
    </div>
  );
}

/* ---------- Camp control & settings ---------- */

function ActiveConsultationsPanel({ data, perform, busy }) {
  const [completeSearch, setCompleteSearch] = useState('');
  const [notice, setNotice] = useState(null);
  const now = useNow(15000);

  const patients = data.patients || [];
  const specialties = data.specialties || [];
  const slots = data.slots || [];
  const sourceLabels = data.sourceLabels || {};
  const statusLabels = data.statusLabels || {};

  const activePatients = useMemo(
    () => patients.filter((patient) => patient.status === 'in-progress'),
    [patients],
  );
  const activeFiltered = useMemo(
    () =>
      filterCompletablePatients(activePatients, completeSearch, {
        specialties,
        slots,
        sourceLabels,
        statusLabels,
      }),
    [activePatients, completeSearch, specialties, slots, sourceLabels, statusLabels],
  );
  const hasCompleteSearch = completeSearch.trim().length > 0;

  function specialtyShortList(patient) {
    const ids =
      Array.isArray(patient.specialties) && patient.specialties.length > 0
        ? patient.specialties
        : [patient.specialty];
    return ids
      .filter(Boolean)
      .map((id) => {
        const sp = specialties.find((s) => s.id === id);
        return sp ? sp.short : id;
      })
      .join(', ');
  }

  async function patientAction(patient, action) {
    setNotice(null);
    const paths = {
      complete: { path: `/api/staff/patients/${patient.id}/complete` },
      absent: { path: `/api/staff/patients/${patient.id}/absent` },
      recall: { path: `/api/staff/patients/${patient.id}/recall`, body: {} },
    };
    const target = paths[action];
    const res = await perform(() =>
      apiRequest(target.path, { method: 'POST', staff: true, body: target.body }),
    );
    if (!res.ok) {
      setNotice({ type: 'error', text: (res.error && res.error.message) || 'Action failed.' });
      return;
    }
    if (action === 'complete') {
      setNotice({ type: 'success', text: `Token #${patient.token} — ${patient.name} marked Completed.` });
    } else if (action === 'absent') {
      setNotice({ type: 'warn', text: `Token #${patient.token} — ${patient.name} marked Absent (No-Show).` });
    } else if (action === 'recall') {
      const record = res.result.notification || {};
      setNotice({
        type: record.status === 'failed' ? 'warn' : 'success',
        text:
          record.status === 'failed'
            ? `Turn call for Token #${patient.token} could not be delivered (${record.error || 'provider error'}). Logged in the outbox.`
            : `Turn call re-sent for Token #${patient.token} — ${patient.name}.`,
      });
    }
  }

  return (
    <>
      {notice && (
        <div className={`alert ${notice.type === 'error' ? 'alert-error' : notice.type === 'warn' ? 'alert-warn' : 'alert-success'}`} role="status">
          {notice.text}
        </div>
      )}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="queue-head">
          <div>
            <h3>Active Consultations — Mark Complete</h3>
            <p className="small muted" style={{ margin: 0 }}>
              {activePatients.length === 0
                ? 'No patients are currently In-Progress. Use Call Next in Live Queue Console to start a consultation.'
                : hasCompleteSearch
                  ? `${activeFiltered.length} of ${activePatients.length} In-Progress patient${activePatients.length === 1 ? '' : 's'} shown`
                  : `${activePatients.length} In-Progress patient${activePatients.length === 1 ? '' : 's'}`}
            </p>
          </div>
          <div className="field queue-console-search" style={{ marginBottom: 0, minWidth: 240 }}>
            <label htmlFor="staff-complete-search">Search In-Progress Patients</label>
            <div className="staff-queue-search-row" role="search">
              <input
                id="staff-complete-search"
                type="search"
                value={completeSearch}
                onChange={(e) => setCompleteSearch(e.target.value)}
                placeholder="Token #, name, phone or specialty"
                aria-label="Search in-progress patients to mark complete"
                autoComplete="off"
                inputMode="search"
              />
              {completeSearch && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setCompleteSearch('')}
                  aria-label="Clear active consultation search"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        {activePatients.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            No patients are currently In-Progress. Started consultations will appear here with a Mark Completed action.
          </p>
        ) : activeFiltered.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            No In-Progress patients match this search. Try another token, name, phone number or specialty.
          </p>
        ) : (
          <div className="active-complete-grid">
            {activeFiltered.map((p) => {
              const slot = slots.find((s) => s.id === p.slotId);
              return (
                <div className="active-complete-card" key={p.id}>
                  <div>
                    <div className="active-complete-top">
                      <span className="eyebrow">Token #{p.token}</span>
                      <StatusBadge status={p.status} label={statusLabels[p.status] || p.status} />
                    </div>
                    <h4>{p.name}</h4>
                    <p className="small muted">
                      {specialtyShortList(p)} · {slot ? slot.label : p.slotLabel || '—'} · {p.phone}
                    </p>
                    <p className="small muted">In consultation for {formatElapsed(p.calledAt, now)}</p>
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => patientAction(p, 'complete')}
                    >
                      Mark Completed
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busy}
                      onClick={() => patientAction(p, 'absent')}
                    >
                      Mark Absent
                    </button>
                    <button
                      type="button"
                      className="btn btn-gold btn-sm"
                      disabled={busy}
                      onClick={() => patientAction(p, 'recall')}
                    >
                      Resend Turn Call
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

function viewDescription(id) {
  if (id === 'registration') return 'Patients can book timeslots and register online.';
  if (id === 'queue') return 'Visitors see live queue progress, serving tokens and specialty metrics.';
  return 'Visitors see the camp closed / not started notice with schedule details.';
}

function ControlConsole({ data, perform, busy }) {
  const [notice, setNotice] = useState(null);
  const [capDraft, setCapDraft] = useState(() =>
    Object.fromEntries(data.slots.map((s) => [s.id, String(s.capacity)])),
  );
  const [capNotice, setCapNotice] = useState(null);
  const [deptNotice, setDeptNotice] = useState(null);
  const [savingCap, setSavingCap] = useState(false);
  const [waNumber, setWaNumber] = useState((data.whatsapp && data.whatsapp.number) || '');
  const [waAutoSend, setWaAutoSend] = useState(!data.whatsapp || data.whatsapp.autoSend !== false);
  const [waNotice, setWaNotice] = useState(null);
  const [savingWa, setSavingWa] = useState(false);
  const [maxProgressDraft, setMaxProgressDraft] = useState(() =>
    String(data.state?.maxConcurrentInProgress ?? 1),
  );
  const [queueLimitNotice, setQueueLimitNotice] = useState(null);
  const [savingQueueLimit, setSavingQueueLimit] = useState(false);
  const provider = data.notificationProvider || {};
  const state = data.state;
  const ps = data.publicStatus;
  const totalCapacity = data.totalCapacity ?? data.slots.reduce((sum, s) => sum + s.capacity, 0);

  function resetCapDraft() {
    setCapDraft(Object.fromEntries(data.slots.map((s) => [s.id, String(s.capacity)])));
  }

  async function saveCapacities(e) {
    e.preventDefault();
    setCapNotice(null);
    setSavingCap(true);
    const res = await perform(() =>
      apiRequest('/api/staff/capacity', { method: 'PUT', staff: true, body: { capacities: capDraft } }),
    );
    setSavingCap(false);
    if (res.ok) {
      const r = res.result;
      setCapNotice({
        type: 'success',
        text: `Timeslot limits updated — ${r.totalCapacity} total seats across ${data.slots.length} timeslots. Public registration, walk-ins and CSV uploads now enforce the new limits.`,
      });
    } else {
      const err = res.error;
      setCapNotice({
        type: 'error',
        text: (err && err.message) || 'Unable to update timeslot limits.',
      });
    }
  }

  async function saveWhatsApp(e) {
    e.preventDefault();
    setWaNotice(null);
    setSavingWa(true);
    const res = await perform(() =>
      apiRequest('/api/staff/whatsapp', {
        method: 'PUT',
        staff: true,
        body: { number: waNumber, autoSend: waAutoSend },
      }),
    );
    setSavingWa(false);
    if (res.ok) {
      const wa = res.result.whatsapp || {};
      const p = res.result.notificationProvider || {};
      setWaNumber(wa.number || '');
      setWaAutoSend(wa.autoSend !== false);
      setWaNotice({
        type: p.manual ? 'warn' : 'success',
        text: p.manual
          ? `WhatsApp settings saved (${wa.number || 'no number set'}). ${p.note || ''}`
          : `WhatsApp settings saved. Registration confirmations will now be sent automatically from ${wa.number || 'the configured WhatsApp number'}.`,
      });
    } else {
      setWaNotice({
        type: 'error',
        text: (res.error && res.error.message) || 'Unable to save WhatsApp settings.',
      });
    }
  }

  async function saveMaxInProgress(e) {
    e.preventDefault();
    setQueueLimitNotice(null);
    const value = Number(maxProgressDraft);
    if (!Number.isInteger(value) || value < 1 || value > 20) {
      setQueueLimitNotice({ type: 'error', text: 'Enter a whole number between 1 and 20.' });
      return;
    }
    setSavingQueueLimit(true);
    const res = await perform(() =>
      apiRequest('/api/staff/state', {
        method: 'PUT',
        staff: true,
        body: { maxConcurrentInProgress: value },
      }),
    );
    setSavingQueueLimit(false);
    if (res.ok) {
      const saved = res.result.state?.maxConcurrentInProgress ?? value;
      setMaxProgressDraft(String(saved));
      setQueueLimitNotice({
        type: 'success',
        text: `Simultaneous consultations updated — up to ${saved} patient${saved === 1 ? '' : 's'} across the camp can be In-Progress at the same time.`,
      });
    } else {
      setQueueLimitNotice({
        type: 'error',
        text: (res.error && res.error.message) || 'Unable to update simultaneous consultation limit.',
      });
    }
  }

  async function toggleDepartment(sp, closed) {
    setDeptNotice(null);
    const current = Array.isArray(state.closedSpecialties) ? state.closedSpecialties : [];
    const next = closed ? current.filter((id) => id !== sp.id) : [...current, sp.id];
    const res = await perform(() =>
      apiRequest('/api/staff/state', {
        method: 'PUT',
        staff: true,
        body: { closedSpecialties: next },
      }),
    );
    if (res.ok) {
      setDeptNotice({
        type: 'success',
        text: closed
          ? `${sp.formLabel} registration is now OPEN. It will appear again on the public registration page.`
          : `${sp.formLabel} registration is now STOPPED. It is hidden from the public registration page and new registrations for it are rejected.`,
      });
    } else {
      setDeptNotice({
        type: 'error',
        text: (res.error && res.error.message) || 'Unable to update department registration availability.',
      });
    }
  }

  async function updateState(patch, messageFor) {
    setNotice(null);
    const res = await perform(() => apiRequest('/api/staff/state', { method: 'PUT', staff: true, body: patch }));
    if (res.ok) setNotice({ type: 'success', text: messageFor(res.result) });
    else setNotice({ type: 'error', text: (res.error && res.error.message) || 'Unable to update camp state.' });
  }

  function switchView(view) {
    if (view === state.publicView) return;
    updateState({ publicView: view }, (r) => `Public portal is now showing “${r.publicViewLabels[view]}” to visitors.`);
  }

  function toggleRegistration(open) {
    updateState(
      { registrationOpen: open },
      () =>
        open
          ? 'Online registration is now OPEN. Patients can book available seats.'
          : 'Online registration has been ENDED. New online submissions will be rejected with the closed notice.',
    );
  }

  function setCampCompleted(completed) {
    updateState(
      { campCompleted: completed, ...(completed ? { registrationOpen: false } : {}) },
      () =>
        completed
          ? 'Camp marked Successfully Completed. Public Live Queue is now offline and the completion message with camp statistics is live.'
          : 'Camp portal reopened. The public Live Queue is online again.',
    );
  }

  return (
    <>
      {notice && (
        <div className={`alert ${notice.type === 'error' ? 'alert-error' : 'alert-success'}`} role="status">
          {notice.text}
        </div>
      )}
      <div className="grid-2">
        <div className="card">
          <h3>Live Public Page</h3>
          <p className="small muted">
            Choose which page the public portal displays right now. Visitors are routed automatically to the active page.
          </p>
          <div className="state-options" role="radiogroup" aria-label="Active public page">
            {Object.entries(data.publicViewLabels).map(([id, label]) => (
              <label key={id} className={`state-option ${state.publicView === id ? 'active' : ''}`}>
                <input
                  type="radio"
                  name="publicView"
                  value={id}
                  checked={state.publicView === id}
                  disabled={busy}
                  onChange={() => switchView(id)}
                />
                <span>
                  <strong>{label}</strong>
                  <span className="small muted">{viewDescription(id)}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            Last changed {formatDateTime(state.updatedAt)}
          </p>
        </div>

        <div className="card">
          <h3>Registration Availability</h3>
          <p className="small muted">
            Start or end online patient registration instantly. Ending registration closes the public form without
            changing the visible page.
          </p>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" disabled={busy || state.registrationOpen} onClick={() => toggleRegistration(true)}>
              Start Registration
            </button>
            <button type="button" className="btn btn-gold" disabled={busy || !state.registrationOpen} onClick={() => toggleRegistration(false)}>
              End Registration
            </button>
          </div>
          <div className={`alert ${state.registrationOpen ? 'alert-success' : 'alert-warn'}`} role="status" style={{ marginTop: 14 }}>
            {state.registrationOpen ? (
              <>
                <strong>Registration is OPEN.</strong> {ps.total} of {totalCapacity} pre-registration seats booked so far.
              </>
            ) : (
              <>
                <strong>Registration is ENDED.</strong> New online submissions are rejected and the closed notice is shown
                on the public form.
              </>
            )}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Camp Completion — Close All Public Pages</h3>
        <p className="small muted">
          Mark the camp successfully completed to make all public pages inactive (registration, live queue, and
          confirmation) and show only the Camp Closed thank-you page with final statistics. Online registration is
          stopped automatically. Staff access remains available.
        </p>
        {state.campCompleted ? (
          <div className="alert alert-success" role="status">
            <strong>Camp Closed — All Public Pages Inactive.</strong> Public pages are showing only the thank-you message
            and final statistics.
          </div>
        ) : (
          <div className="alert alert-warn" role="status">
            <strong>Camp is active.</strong> Registration and the public Live Queue are online.
          </div>
        )}
        <div className="btn-row" style={{ marginTop: 12 }}>
          {state.campCompleted ? (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setCampCompleted(false)}>
              Reopen Public Pages
            </button>
          ) : (
            <button type="button" className="btn btn-gold" disabled={busy} onClick={() => setCampCompleted(true)}>
              Mark Camp Completed &amp; Close All Public Pages
            </button>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Department Registration Availability</h3>
        <p className="small muted">
          Stop registration for a category or department to hide it from the public registration page. Closed departments
          stay visible in the admin panel so they can be reopened at any time.
        </p>
        {deptNotice && (
          <div className={`alert ${deptNotice.type === 'error' ? 'alert-error' : 'alert-success'}`} role="status">
            {deptNotice.text}
          </div>
        )}
        <div style={{ display: 'grid', gap: 10 }}>
          {(data.specialties || []).map((sp) => {
            const closed = (state.closedSpecialties || []).includes(sp.id);
            return (
              <div
                key={sp.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  padding: '10px 12px',
                  border: '1px solid var(--line)',
                  borderRadius: 10,
                }}
              >
                <div style={{ minWidth: 180 }}>
                  <strong>{sp.formLabel}</strong>
                  <div className="small muted">{sp.doctor}</div>
                  <div className="small" style={{ color: closed ? 'var(--err)' : 'var(--ok)', fontWeight: 600 }}>
                    {closed ? 'Registration stopped' : 'Registration open'}
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${closed ? 'btn-primary' : 'btn-outline'}`}
                  disabled={busy}
                  onClick={() => toggleDepartment(sp, closed)}
                >
                  {closed ? 'Start Registration' : 'Stop Registration'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Simultaneous Consultations</h3>
        <p className="small muted">
          Choose how many patients can be marked In-Progress at the same time across the entire camp. The default is 1:
          a second patient cannot be started until the current consultation is marked Completed or Absent. Raise this
          when multiple consultations should run in parallel.
        </p>
        {queueLimitNotice && (
          <div className={`alert ${queueLimitNotice.type === 'error' ? 'alert-error' : 'alert-success'}`} role="status">
            {queueLimitNotice.text}
          </div>
        )}
        <form onSubmit={saveMaxInProgress}>
          <div className="field" style={{ maxWidth: 360 }}>
            <label htmlFor="max-concurrent-in-progress">Maximum patients In-Progress across the camp</label>
            <input
              id="max-concurrent-in-progress"
              type="number"
              inputMode="numeric"
              min="1"
              max="20"
              step="1"
              value={maxProgressDraft}
              disabled={busy || savingQueueLimit}
              onChange={(e) => setMaxProgressDraft(e.target.value)}
            />
            <span className="small muted">
              Set between 1 and 20. Call Next stays available until this many patients are In-Progress across the camp.
            </span>
          </div>
          <div className="btn-row" style={{ marginTop: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={busy || savingQueueLimit}>
              {savingQueueLimit ? 'Saving…' : 'Save Limit'}
            </button>
          </div>
        </form>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Timeslot Capacity</h3>
        <p className="small muted">
          Set how many patients each timeslot can accept (1–300 seats). Changes apply immediately to online registration,
          walk-in tokens and offline CSV uploads.
        </p>
        {capNotice && (
          <div className={`alert ${capNotice.type === 'error' ? 'alert-error' : 'alert-success'}`} role="status">
            {capNotice.text}
          </div>
        )}
        <form onSubmit={saveCapacities}>
          <div className="slot-grid">
            {data.slots.map((slot) => {
              const draftVal = capDraft[slot.id] ?? '';
              const num = Number(draftVal);
              const belowTaken = capDraft[slot.id] !== '' && Number.isFinite(num) && num < slot.taken;
              const pct = slot.capacity ? Math.min(100, Math.round((slot.taken / slot.capacity) * 100)) : 0;
              return (
                <div key={slot.id} className={`slot-card static ${slot.full ? 'full' : ''}`}>
                  <span className="slot-index">Slot {slot.index}</span>
                  <span className="slot-time">{slot.label}</span>
                  <div
                    className="progress"
                    role="progressbar"
                    aria-label={`Slot ${slot.index} occupancy`}
                    aria-valuemin={0}
                    aria-valuemax={slot.capacity}
                    aria-valuenow={slot.taken}
                  >
                    <span style={{ width: `${pct}%` }} />
                  </div>
                  <span className="slot-seats">
                    {slot.taken}/{slot.capacity} seats booked{slot.customCapacity ? ' · custom limit' : ''}
                  </span>
                  <span className="slot-remaining">
                    {slot.full ? 'Slot full' : `${slot.remaining} seat${slot.remaining === 1 ? '' : 's'} remaining`}
                  </span>
                  <label className="cap-label" htmlFor={`cap-${slot.id}`}>
                    Seats allowed
                  </label>
                  <input
                    id={`cap-${slot.id}`}
                    className="cap-input"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="300"
                    step="1"
                    value={draftVal}
                    disabled={busy || savingCap}
                    onChange={(e) => {
                      const value = e.target.value;
                      setCapDraft((c) => ({ ...c, [slot.id]: value }));
                    }}
                  />
                  {belowTaken && (
                    <span className="error-text">
                      {slot.taken} already registered — limit cannot be below {slot.taken}.
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="submit" className="btn btn-primary" disabled={busy || savingCap}>
              {savingCap ? 'Saving…' : 'Save Timeslot Limits'}
            </button>
            <button type="button" className="btn btn-outline" disabled={busy || savingCap} onClick={resetCapDraft}>
              Reset to Current
            </button>
            <span className="small muted">
              Total seats across all {data.slots.length} timeslots: <strong>{totalCapacity}</strong>
            </span>
          </div>
        </form>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>WhatsApp Notifications</h3>
        <p className="small muted">
          Configure the camp&apos;s WhatsApp sending number. When automatic sending is enabled and provider credentials are
          configured, every new registration receives a WhatsApp confirmation immediately.
        </p>
        {waNotice && (
          <div
            className={`alert ${waNotice.type === 'error' ? 'alert-error' : waNotice.type === 'warn' ? 'alert-warn' : 'alert-success'}`}
            role="status"
          >
            {waNotice.text}
          </div>
        )}
        <p className="small" style={{ margin: '0 0 4px' }}>
          <strong>Current provider:</strong> {provider.label || 'Free WhatsApp link (wa.me)'}
        </p>
        <p className="small muted" style={{ margin: '0 0 10px' }}>
          {provider.note}
        </p>
        {provider.missing && provider.missing.length > 0 && (
          <div className="alert alert-warn" role="status">
            Provider setup is incomplete. Missing: {provider.missing.join(', ')}.
          </div>
        )}
        <form onSubmit={saveWhatsApp}>
          <div className="field" style={{ maxWidth: 420 }}>
            <label htmlFor="wa-number">WhatsApp Sending Number (with country code)</label>
            <input
              id="wa-number"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+91 98765 43210"
              value={waNumber}
              disabled={busy || savingWa}
              onChange={(e) => setWaNumber(e.target.value)}
            />
            <span className="small muted">
              Indian 10-digit numbers are automatically saved as +91. For Twilio this is the WhatsApp sender number; for
              Meta Cloud API it is displayed as the camp sender number linked to your WhatsApp Business phone number ID.
            </span>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '12px 0' }}>
            <input
              type="checkbox"
              checked={waAutoSend}
              disabled={busy || savingWa}
              onChange={(e) => setWaAutoSend(e.target.checked)}
            />
            <span className="small">Automatically send WhatsApp message after registration</span>
          </label>
          <div className="btn-row">
            <button type="submit" className="btn btn-primary" disabled={busy || savingWa}>
              {savingWa ? 'Saving…' : 'Save WhatsApp Settings'}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={busy || savingWa}
              onClick={() => {
                setWaNumber((data.whatsapp && data.whatsapp.number) || '');
                setWaAutoSend(!data.whatsapp || data.whatsapp.autoSend !== false);
                setWaNotice(null);
              }}
            >
              Reset
            </button>
          </div>
        </form>
        <p className="small muted" style={{ marginTop: 12 }}>
          Automatic delivery requires WhatsApp API credentials in Settings → Environment variables. Set{' '}
          <code>WHATSAPP_PROVIDER</code> to <code>meta</code> or <code>twilio</code>. For Meta use{' '}
          <code>WHATSAPP_CLOUD_TOKEN</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code>, and an approved template name such as{' '}
          <code>WHATSAPP_CLOUD_REGISTRATION_TEMPLATE_NAME</code>; for Twilio use <code>TWILIO_ACCOUNT_SID</code>,{' '}
          <code>TWILIO_AUTH_TOKEN</code>, and <code>TWILIO_WHATSAPP_FROM</code>. Set{' '}
          <code>NOTIFICATION_TEST_RECIPIENT</code> to a different personal number for test messages, or save a test number from the Notification Outbox controls. Until credentials are
          added, registrations still succeed and staff can send the one-tap wa.me link from Notification Outbox.
        </p>
      </div>

      <ActiveConsultationsPanel data={data} perform={perform} busy={busy} />

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Camp Summary</h3>
        <div className="stat-grid">
          <div className="stat">
            <span className="stat-label">Total Registered</span>
            <span className="stat-value">{ps.total}</span>
            <span className="stat-note">online, offline &amp; walk-in</span>
          </div>
          <div className="stat">
            <span className="stat-label">Completed</span>
            <span className="stat-value">{ps.completed}</span>
            <span className="stat-note">{ps.progressPercent}% of registered</span>
          </div>
          <div className="stat">
            <span className="stat-label">Waiting</span>
            <span className="stat-value">{ps.waiting}</span>
            <span className="stat-note">{ps.absent} absent</span>
          </div>
          <div className="stat maroon">
            <span className="stat-label">In Consultation</span>
            <span className="stat-value">{ps.inProgress}</span>
            <span className="stat-note">{ps.currentlyServing ? `Token #${ps.currentlyServing.token}` : 'nobody being served'}</span>
          </div>
        </div>
      </div>
    </>
  );
}

/* ---------- Live consultation & queue console ---------- */

function QueueConsole({ data, perform, busy }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [exporting, setExporting] = useState('');
  const now = useNow(15000);

  const patients = data.patients || [];
  const specialties = data.specialties || [];
  const sourceLabels = data.sourceLabels || {};
  const statusLabels = data.statusLabels || {};
  const slots = data.slots || [];

  const specialtyFiltered = useMemo(() => {
    if (filter === 'all') return patients;
    return patients.filter(
      (p) => p.specialty === filter || (Array.isArray(p.specialties) && p.specialties.includes(filter)),
    );
  }, [patients, filter]);

  const filtered = useMemo(() => {
    const matched = filterStaffQueuePatients(specialtyFiltered, search, {
      specialties,
      slots,
      sourceLabels,
      statusLabels,
    });
    const order = { 'in-progress': 0, waiting: 1, absent: 2, completed: 3 };
    return [...matched].sort((a, b) => {
      const d = (order[a.status] ?? 9) - (order[b.status] ?? 9);
      return d !== 0 ? d : a.token - b.token;
    });
  }, [specialtyFiltered, search, specialties, slots, sourceLabels, statusLabels]);

  const hasActiveFilters = filter !== 'all' || search.trim().length > 0;

  function specialtyShort(id) {
    const sp = specialties.find((s) => s.id === id);
    return sp ? sp.short : id;
  }

  function specialtyShortList(patient) {
    const ids =
      Array.isArray(patient.specialties) && patient.specialties.length > 0
        ? patient.specialties
        : [patient.specialty];
    return ids.filter(Boolean).map(specialtyShort).join(', ');
  }

  async function callNext(specialtyId) {
    setNotice(null);
    const res = await perform(() =>
      apiRequest('/api/staff/queue/next', { method: 'POST', staff: true, body: { specialty: specialtyId } }),
    );
    if (!res.ok) {
      setNotice({ type: 'error', text: (res.error && res.error.message) || 'Unable to call the next patient.' });
      return;
    }
    const { patient, following, notifications = [] } = res.result;
    const failed = notifications.filter((n) => n.status === 'failed').length;
    setNotice({
      type: failed ? 'warn' : 'success',
      text: `Called Token #${patient.token} — ${patient.name} (${specialtyShortList(patient)}).${
        following ? ` Up next: Token #${following.token}.` : ''
      }${notifySummary(notifications)}`,
    });
  }

  async function exportRoster(format) {
    setNotice(null);
    setExporting(format);
    try {
      const specialtyQuery = filter !== 'all' ? `&specialty=${encodeURIComponent(filter)}` : '';
      const filename = await downloadStaffFile(
        `/api/staff/export?format=${format}${specialtyQuery}`,
        `njms-health-camp-patients.${format}`,
      );
      setNotice({
        type: 'success',
        text: `Exported ${specialtyFiltered.length} patient record${specialtyFiltered.length === 1 ? '' : 's'} to ${filename} (${format === 'pdf' ? 'PDF' : 'Excel'}).`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: (err && err.message) || 'Export failed. Please try again.' });
    } finally {
      setExporting('');
    }
  }

  async function deletePatient(patient) {
    setNotice(null);
    setDeletingId(patient.id);
    const res = await perform(() =>
      apiRequest(`/api/staff/patients/${patient.id}`, { method: 'DELETE', staff: true }),
    );
    setDeletingId(null);
    setConfirmDeleteId(null);
    if (!res.ok) {
      setNotice({ type: 'error', text: (res.error && res.error.message) || 'Unable to delete the patient record.' });
      return;
    }
    setNotice({ type: 'success', text: `Deleted Token #${patient.token} — ${patient.name} from the registered patient list.` });
  }

  async function patientAction(patient, action) {
    setNotice(null);
    const paths = {
      call: { path: `/api/staff/patients/${patient.id}/call`, body: {} },
      complete: { path: `/api/staff/patients/${patient.id}/complete` },
      absent: { path: `/api/staff/patients/${patient.id}/absent` },
      recall: { path: `/api/staff/patients/${patient.id}/recall`, body: {} },
    };
    const target = paths[action];
    const res = await perform(() =>
      apiRequest(target.path, { method: 'POST', staff: true, body: target.body }),
    );
    if (!res.ok) {
      setNotice({ type: 'error', text: (res.error && res.error.message) || 'Action failed.' });
      return;
    }
    if (action === 'call') {
      const { patient: updated, following, notifications = [] } = res.result;
      const failed = notifications.filter((n) => n.status === 'failed').length;
      setNotice({
        type: failed ? 'warn' : 'success',
        text: `Token #${updated.token} — ${updated.name} moved to In-Progress.${following ? ` Up next: Token #${following.token}.` : ''}${notifySummary(notifications)}`,
      });
    } else if (action === 'complete') {
      setNotice({ type: 'success', text: `Token #${patient.token} — ${patient.name} marked Completed.` });
    } else if (action === 'absent') {
      setNotice({ type: 'warn', text: `Token #${patient.token} — ${patient.name} marked Absent (No-Show).` });
    } else if (action === 'recall') {
      const record = res.result.notification || {};
      setNotice({
        type: record.status === 'failed' ? 'warn' : 'success',
        text:
          record.status === 'failed'
            ? `Turn call for Token #${patient.token} could not be delivered (${record.error || 'provider error'}). Logged in the outbox.`
            : `Turn call re-sent for Token #${patient.token} — ${patient.name}.`,
      });
    }
  }

  async function exportQueue(format) {
    if (exporting) return;
    setNotice(null);
    setExporting(format);
    try {
      const params = new URLSearchParams({ format });
      if (filter !== 'all') params.set('specialty', filter);
      const fallbackName = `njms-patient-queue-${filter === 'all' ? 'all' : filter}.${format}`;
      const res = await perform(() =>
        apiDownload(`/api/staff/queue/export?${params.toString()}`, fallbackName, { staff: true }),
      );
      if (!res.ok) {
        setNotice({
          type: 'error',
          text: (res.error && res.error.message) || 'Unable to export the patient queue.',
        });
        return;
      }
      setNotice({
        type: 'success',
        text: `Patient queue exported as ${format === 'pdf' ? 'PDF' : 'Excel'} (${res.result.filename}).`,
      });
    } finally {
      setExporting('');
    }
  }

  return (
    <>
      {notice && (
        <div className={`alert ${notice.type === 'error' ? 'alert-error' : notice.type === 'warn' ? 'alert-warn' : 'alert-success'}`} role="status">
          {notice.text}
        </div>
      )}

      <div className="card">
        <h3>Doctor Consoles — Call Next</h3>
        <p className="small muted">
          Call Next moves the lowest-token waiting patient of that specialty to In-Progress, updates the public display
          and sends turn notifications. The number of patients In-Progress at once is capped across the camp by the limit
          in Control Console.
        </p>
        <div className="callnext-grid">
          {specialties.map((sp) => {
            const st = (data.publicStatus.specialties || []).find((s) => s.id === sp.id) || {
              waiting: 0,
              current: null,
              currentPatients: [],
              nextToken: null,
              completed: 0,
            };
            const activeList = Array.isArray(st.currentPatients)
              ? st.currentPatients
              : st.current
                ? [st.current]
                : [];
            const maxConcurrent = Number(data.state?.maxConcurrentInProgress) || 1;
            const campActiveCount = Array.isArray(data.publicStatus.inProgressPatients)
              ? data.publicStatus.inProgressPatients.length
              : Number(data.publicStatus.inProgress) || 0;
            const limitReached = campActiveCount >= maxConcurrent;
            return (
              <div className="callnext-card" key={sp.id}>
                <div>
                  <span className="eyebrow">{sp.short}</span>
                  <p className="small muted" style={{ margin: '4px 0 0' }}>
                    {sp.doctor} · {sp.department}
                  </p>
                  {activeList.length > 0 ? (
                    activeList.map((active) => {
                      const fullPatient = patients.find((patient) => patient.token === active.token);
                      return (
                        <p
                          key={`${active.token}-${active.calledAt || ''}`}
                          className="small now-serving-admin-row"
                          style={{ margin: '8px 0 0', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
                        >
                          <span>
                            <strong>Now serving:</strong> Token #{active.token} · {active.maskedName}
                          </span>
                          {fullPatient && (
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              disabled={busy}
                              aria-label={`Mark Token #${active.token} Completed`}
                              onClick={() => patientAction(fullPatient, 'complete')}
                            >
                              Mark Completed
                            </button>
                          )}
                        </p>
                      );
                    })
                  ) : (
                    <p className="small muted" style={{ margin: '8px 0 0' }}>
                      No active consultation
                    </p>
                  )}
                  <p className="small muted" style={{ margin: '2px 0 0' }}>
                    {st.waiting} waiting · {st.completed} completed · {activeList.length} here · {campActiveCount}/
                    {maxConcurrent} in progress camp-wide
                    {st.nextToken != null && !limitReached ? ` · next token #${st.nextToken}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy || !st.waiting || limitReached}
                  title={limitReached ? `Limit of ${maxConcurrent} in-progress consultation${maxConcurrent === 1 ? '' : 's'} reached camp-wide` : ''}
                  onClick={() => callNext(sp.id)}
                >
                  Call Next
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="queue-head">
          <div>
            <h3>Patient Queue</h3>
            <p className="small muted" style={{ margin: 0 }}>
              {hasActiveFilters
                ? `${filtered.length} of ${patients.length} patient${patients.length === 1 ? '' : 's'} shown`
                : `${filtered.length} patient${filtered.length === 1 ? '' : 's'} shown`}{' '}
              · auto-refresh every 5 seconds
            </p>
          </div>
          <div className="queue-head-actions">
            <div className="field queue-console-search" style={{ marginBottom: 0, minWidth: 240 }}>
              <label htmlFor="staff-queue-search">Search Patient Queue</label>
              <div className="staff-queue-search-row" role="search">
                <input
                  id="staff-queue-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Token #, name, phone, specialty or status"
                  aria-label="Search patient queue"
                  autoComplete="off"
                  inputMode="search"
                />
                {search && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setSearch('')}
                    aria-label="Clear patient queue search"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <div className="field" style={{ marginBottom: 0, minWidth: 240 }}>
              <label htmlFor="queue-specialty-filter">Specialty Filter</label>
              <select id="queue-specialty-filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="all">All specialties</option>
                {specialties.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.short} — {sp.doctor}
                  </option>
                ))}
              </select>
            </div>
            <div className="queue-export-actions" role="group" aria-label="Export patient queue">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={busy || Boolean(exporting)}
                onClick={() => exportQueue('pdf')}
              >
                {exporting === 'pdf' ? 'Exporting PDF…' : 'Export PDF'}
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={busy || Boolean(exporting)}
                onClick={() => exportQueue('xlsx')}
              >
                {exporting === 'xlsx' ? 'Exporting Excel…' : 'Export Excel'}
              </button>
            </div>
          </div>
          <div className="btn-row" style={{ marginBottom: 0 }} aria-label="Export patient list">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={Boolean(exporting)}
              onClick={() => exportRoster('pdf')}
            >
              {exporting === 'pdf' ? 'Preparing PDF…' : 'Export PDF'}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={Boolean(exporting)}
              onClick={() => exportRoster('xlsx')}
            >
              {exporting === 'xlsx' ? 'Preparing Excel…' : 'Export Excel'}
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="staff-table">
            <thead>
              <tr>
                <th>Token</th>
                <th>Patient</th>
                <th>Age / Gender</th>
                <th>Contact</th>
                <th>Timeslot</th>
                <th>Specialties</th>
                <th>Source</th>
                <th>Status</th>
                <th>Elapsed</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={10} className="muted center">
                    {patients.length === 0
                      ? 'No patients in this queue yet.'
                      : 'No patients match this search and specialty filter.'}
                  </td>
                </tr>
              )}
              {filtered.map((p) => {
                const slot = slots.find((s) => s.id === p.slotId);
                return (
                  <tr key={p.id} className={p.status === 'in-progress' ? 'row-active' : ''}>
                    <td className="nowrap">
                      <strong>#{p.token}</strong>
                    </td>
                    <td>
                      <strong>{p.name}</strong>
                      {p.symptoms ? <div className="small muted">“{p.symptoms}”</div> : null}
                    </td>
                    <td className="nowrap">
                      {p.age} · {p.gender}
                    </td>
                    <td className="nowrap">{p.phone}</td>
                    <td className="nowrap">{slot ? slot.label : p.slotLabel || '—'}</td>
                    <td>{specialtyShortList(p)}</td>
                    <td className="nowrap">{sourceLabels[p.source] || p.source}</td>
                    <td>
                      <StatusBadge status={p.status} label={statusLabels[p.status] || p.status} />
                    </td>
                    <td className="nowrap" title={`Registered ${formatDateTime(p.createdAt)}`}>
                      {p.status === 'waiting'
                        ? formatElapsed(p.createdAt, now)
                        : p.status === 'in-progress'
                          ? `In consult ${formatElapsed(p.calledAt, now)}`
                          : '—'}
                    </td>
                    <td>
                      <div className="row-actions">
                        {p.status === 'waiting' && (
                          <button type="button" className="btn btn-primary btn-xs" disabled={busy} onClick={() => patientAction(p, 'complete')}>
                            Mark Completed
                          </button>
                        )}
                        {p.status === 'in-progress' && (
                          <>
                            <button type="button" className="btn btn-primary btn-xs" disabled={busy} onClick={() => patientAction(p, 'complete')}>
                              Mark Completed
                            </button>
                            <button type="button" className="btn btn-outline btn-xs" disabled={busy} onClick={() => patientAction(p, 'absent')}>
                              Mark Absent
                            </button>
                            <button type="button" className="btn btn-gold btn-xs" disabled={busy} onClick={() => patientAction(p, 'recall')}>
                              Resend Turn Call
                            </button>
                          </>
                        )}
                        {p.status === 'absent' && (
                          <button type="button" className="btn btn-outline btn-xs" disabled={busy} onClick={() => patientAction(p, 'call')}>
                            Call Again
                          </button>
                        )}
                        {p.status === 'completed' && <span className="small muted">—</span>}
                        {confirmDeleteId === p.id ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-danger btn-xs"
                              disabled={busy || deletingId === p.id}
                              onClick={() => deletePatient(p)}
                            >
                              {deletingId === p.id ? 'Deleting…' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-xs"
                              disabled={deletingId === p.id}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-outline btn-xs"
                            disabled={busy}
                            title={`Delete the registration for Token #${p.token}`}
                            onClick={() => setConfirmDeleteId(p.id)}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/* ---------- Spot walk-in registration ---------- */

function WalkInForm({ data, perform, busy }) {
  const specialties = data.specialties || [];
  const slots = data.slots || [];
  const [form, setForm] = useState(() => ({ ...EMPTY_WALKIN, slotId: defaultSlotId(slots, data.publicStatus) }));
  const [allowOverflow, setAllowOverflow] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [last, setLast] = useState(null);

  function bind(key) {
    return (e) => {
      const value = e.target.value;
      setForm((f) => ({ ...f, [key]: value }));
      if (fieldErrors[key]) setFieldErrors((fe) => ({ ...fe, [key]: undefined }));
    };
  }

  function toggleSpecialty(id) {
    setForm((f) => ({
      ...f,
      specialties: f.specialties.includes(id)
        ? f.specialties.filter((item) => item !== id)
        : [...f.specialties, id],
    }));
    if (fieldErrors.specialty) setFieldErrors((fe) => ({ ...fe, specialty: undefined }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const clientErrors = {};
    const name = form.name.trim().replace(/\s+/g, ' ');
    if (!name) clientErrors.name = 'Full name is required.';
    else if (name.length < 2) clientErrors.name = 'Full name must be at least 2 characters.';
    const ageRaw = String(form.age).trim();
    const age = Number(ageRaw);
    if (!ageRaw) clientErrors.age = 'Age is required.';
    else if (!Number.isInteger(age) || age < 1 || age > 120) clientErrors.age = 'Age must be a whole number between 1 and 120.';
    if (!form.gender) clientErrors.gender = 'Select gender.';
    if (!/^[6-9]\d{9}$/.test(localPhone(form.phone))) clientErrors.phone = 'Enter a valid 10-digit Indian mobile number.';
    const address = form.address.trim();
    if (!address) clientErrors.address = 'Residential address is required.';
    else if (address.length < 5) clientErrors.address = 'Please enter a full residential address.';
    if (!form.specialties || form.specialties.length === 0) clientErrors.specialty = 'Select at least one preferred specialty.';
    if (!form.slotId) clientErrors.slotId = 'Select a timeslot for the walk-in patient.';

    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setError('Please correct the highlighted fields.');
      return;
    }

    setFieldErrors({});
    const res = await perform(() =>
      apiRequest('/api/staff/walkin', {
        method: 'POST',
        staff: true,
        body: {
          name,
          age: ageRaw,
          gender: form.gender,
          phone: form.phone.trim(),
          address,
          specialties: form.specialties,
          symptoms: form.symptoms.trim(),
          slotId: form.slotId,
          allowOverflow,
        },
      }),
    );

    if (!res.ok) {
      const err = res.error || {};
      const d = err.data || {};
      if (d.errorsByField && Object.keys(d.errorsByField).length > 0) setFieldErrors(d.errorsByField);
      setError(err.message || 'Walk-in registration failed.');
      return;
    }

    setLast({ registration: res.result.registration, notification: res.result.notification });
    setForm((f) => ({ ...EMPTY_WALKIN, slotId: f.slotId, specialties: f.specialties }));
    setAllowOverflow(false);
  }

  const selectedSlot = slots.find((s) => s.id === form.slotId) || null;
  const openSpecialties = (data.specialties || []).filter(
    (sp) => !(data.state.closedSpecialties || []).includes(sp.id),
  );

  return (
    <>
      {last && (
        <div
          className={`alert ${last.notification && last.notification.status === 'failed' ? 'alert-warn' : 'alert-success'}`}
          role="status"
        >
          <strong>
            Walk-in registered — Token #{last.registration.token}
          </strong>{' '}
          for {last.registration.name} · {last.registration.slotLabel} · {last.registration.specialtyLabel} (
          {last.registration.doctor}). Immediate queue placement confirmed.
          {last.notification && last.notification.status === 'manual' ? (
            <div>
              {last.notification.link && (
                <a className="btn btn-gold btn-sm" href={last.notification.link} target="_blank" rel="noreferrer">
                  Send confirmation on WhatsApp
                </a>
              )}
            </div>
          ) : last.notification && last.notification.status === 'failed' ? (
            <div>
              Confirmation message could not be delivered
              {last.notification.error ? ` (${last.notification.error})` : ''}; it is logged in the Notification Outbox.
            </div>
          ) : (
            <div>Confirmation message sent via {last.notification && last.notification.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}.</div>
          )}
        </div>
      )}

      <div className="card">
        <h3>Spot Walk-in Registration</h3>
        <p className="small muted">
          Register a patient at the registration desk. An instant token is generated and the patient enters the active
          queue for the selected timeslot.
        </p>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-grid">
            <div className={`field ${fieldErrors.name ? 'invalid' : ''}`}>
              <label htmlFor="wi-name">
                Full Name<span className="req"> *</span>
              </label>
              <input id="wi-name" type="text" value={form.name} onChange={bind('name')} placeholder="e.g. Sunita Wadhwa" disabled={busy} />
              {fieldErrors.name && <span className="error-text">{fieldErrors.name}</span>}
            </div>
            <div className={`field ${fieldErrors.age ? 'invalid' : ''}`}>
              <label htmlFor="wi-age">
                Age<span className="req"> *</span>
              </label>
              <input id="wi-age" type="number" inputMode="numeric" min="1" max="120" value={form.age} onChange={bind('age')} placeholder="Years" disabled={busy} />
              {fieldErrors.age && <span className="error-text">{fieldErrors.age}</span>}
            </div>
            <div className={`field ${fieldErrors.gender ? 'invalid' : ''}`}>
              <label htmlFor="wi-gender">
                Gender<span className="req"> *</span>
              </label>
              <select id="wi-gender" value={form.gender} onChange={bind('gender')} disabled={busy}>
                <option value="">Select gender</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
              {fieldErrors.gender && <span className="error-text">{fieldErrors.gender}</span>}
            </div>
            <div className={`field ${fieldErrors.phone ? 'invalid' : ''}`}>
              <label htmlFor="wi-phone">
                Phone Number<span className="req"> *</span>
              </label>
              <input id="wi-phone" type="tel" inputMode="tel" value={form.phone} onChange={bind('phone')} placeholder="e.g. 9876543210" disabled={busy} />
              {fieldErrors.phone ? <span className="error-text">{fieldErrors.phone}</span> : <span className="hint">10-digit Indian mobile number</span>}
            </div>
            <div className={`field ${fieldErrors.specialty ? 'invalid' : ''}`} style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="wi-specialty">
                Preferred Specialty / Department (select one or more)<span className="req"> *</span>
              </label>
              <div id="wi-specialty" className="check-grid" role="group" aria-label="Preferred Specialty / Department">
                {openSpecialties.length === 0 && (
                  <span className="small muted">No departments are accepting registration right now.</span>
                )}
                {openSpecialties.map((sp) => {
                  const checked = form.specialties.includes(sp.id);
                  return (
                    <label key={sp.id} className={`check-chip${checked ? ' checked' : ''}`}>
                      <input
                        type="checkbox"
                        name="wi-specialties"
                        value={sp.id}
                        checked={checked}
                        onChange={() => toggleSpecialty(sp.id)}
                        disabled={busy}
                      />
                      <span>
                        {sp.formLabel} — {sp.doctor}
                      </span>
                    </label>
                  );
                })}
              </div>
              {fieldErrors.specialty ? (
                <span className="error-text">{fieldErrors.specialty}</span>
              ) : (
                <span className="hint">One token covers all selected departments.</span>
              )}
            </div>
            <div className={`field ${fieldErrors.slotId ? 'invalid' : ''}`}>
              <label htmlFor="wi-slot">
                Timeslot<span className="req"> *</span>
              </label>
              <select id="wi-slot" value={form.slotId} onChange={bind('slotId')} disabled={busy}>
                <option value="">Select timeslot</option>
                {slots.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    Slot {slot.index}: {slot.label} ({slot.full ? 'FULL' : `${slot.remaining} left`})
                  </option>
                ))}
              </select>
              {fieldErrors.slotId && <span className="error-text">{fieldErrors.slotId}</span>}
            </div>
            <div className={`field full ${fieldErrors.address ? 'invalid' : ''}`}>
              <label htmlFor="wi-address">
                Residential Address<span className="req"> *</span>
              </label>
              <textarea id="wi-address" value={form.address} onChange={bind('address')} placeholder="House / locality, area, Nagpur" disabled={busy} />
              {fieldErrors.address && <span className="error-text">{fieldErrors.address}</span>}
            </div>
            <div className={`field full ${fieldErrors.symptoms ? 'invalid' : ''}`}>
              <label htmlFor="wi-symptoms">Symptoms / Reason for Visit</label>
              <textarea id="wi-symptoms" value={form.symptoms} onChange={bind('symptoms')} placeholder="Optional" maxLength={300} disabled={busy} />
              {fieldErrors.symptoms && <span className="error-text">{fieldErrors.symptoms}</span>}
            </div>
          </div>

          <label className="check-line">
            <input type="checkbox" checked={allowOverflow} onChange={(e) => setAllowOverflow(e.target.checked)} disabled={busy} />
            <span>
              Allow beyond the slot seat limit (walk-in overflow)
              {selectedSlot && selectedSlot.full ? (
                <span className="small" style={{ color: 'var(--warn)' }}>
                  {' '}
                  — {selectedSlot.label} is full; tick this only if the doctor has agreed to see extra patients.
                </span>
              ) : null}
            </span>
          </label>

          <div className="btn-row" style={{ marginTop: 16 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Register Walk-in & Issue Token'}
            </button>
            {selectedSlot && (
              <span className="small muted">
                {selectedSlot.label}: {selectedSlot.taken}/{selectedSlot.capacity} seats booked
              </span>
            )}
          </div>
        </form>
      </div>
    </>
  );
}

/* ---------- Offline registration upload (CSV) ---------- */

function OfflineUpload({ data, perform, busy }) {
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [inputKey, setInputKey] = useState(0);
  const [sendNotifications, setSendNotifications] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function downloadTemplate() {
    setDownloading(true);
    setDownloadError('');
    try {
      const csv = await apiRequest('/api/staff/csv-template', { staff: true, asText: true });
      const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'njms-health-camp-offline-registration-template.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setDownloadError(err.message || 'Unable to download the CSV template.');
    } finally {
      setDownloading(false);
    }
  }

  function onFileChange(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError('The file is too large. Maximum size is 2 MB.');
      return;
    }
    setError('');
    setResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
      setFileName(file.name);
    };
    reader.onerror = () => setError('Unable to read the selected file.');
    reader.readAsText(file);
  }

  async function handleImport(e) {
    e.preventDefault();
    setError('');
    setResult(null);
    if (!csvText.trim()) {
      setError('Choose a CSV file or paste CSV rows first.');
      return;
    }
    const res = await perform(() =>
      apiRequest('/api/staff/import', { method: 'POST', staff: true, body: { csv: csvText, sendNotifications } }),
    );
    if (!res.ok) {
      setError((res.error && res.error.message) || 'Import failed.');
      return;
    }
    setResult(res.result);
    setCsvText('');
    setFileName('');
    setInputKey((k) => k + 1);
  }

  return (
    <>
      <div className="card">
        <h3>Offline Registration Template</h3>
        <p className="small muted">
          Download the standard CSV template with columns for demographic details, timeslot and specialty. Fill one
          patient per row using the same shorthand as the template&apos;s example rows, then upload it below. In Excel,
          use File → Save As → CSV UTF-8 before uploading.
        </p>
        <div className="btn-row">
          <button type="button" className="btn btn-gold" onClick={downloadTemplate} disabled={downloading}>
            {downloading ? 'Preparing template…' : 'Download CSV Template'}
          </button>
          <span className="small muted">
            Required columns: full_name, age, gender, phone, address, specialty, slot. For multiple specialties, separate
            values with ; (e.g. ent;skin).
          </span>
        </div>
        {downloadError && (
          <div className="alert alert-error" role="alert" style={{ marginTop: 12 }}>
            {downloadError}
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Bulk Upload Offline Registrations</h3>
        <p className="small muted">
          Valid rows are added to the camp roster with sequential tokens. Rows with missing names, invalid phone numbers,
          duplicate phone numbers, or timeslots that would exceed a slot's seat limit are rejected and reported row by row;
          all other valid rows are still imported.
        </p>
        <form onSubmit={handleImport}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="csv-file">Upload CSV File</label>
              <input key={inputKey} id="csv-file" type="file" accept=".csv,text/csv,text/plain" onChange={onFileChange} disabled={busy} />
              <span className="hint">
                {fileName ? `Selected: ${fileName} — ${csvText.length} characters ready to import.` : 'Choose a .csv file (max 2 MB).'}
              </span>
            </div>
            <div className="field full">
              <label htmlFor="csv-text">Or paste CSV rows</label>
              <textarea
                id="csv-text"
                rows={4}
                className="mono"
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="full_name,age,gender,phone,address,specialty,symptoms,slot&#10;Example Patient,42,Male,9876543210,Hiwri Nagar Nagpur,ent,Ear pain,1"
                disabled={busy}
              />
              <span className="hint">The first row must be the header row. Changes here replace any loaded file content.</span>
            </div>
          </div>

          <label className="check-line">
            <input
              type="checkbox"
              checked={sendNotifications}
              onChange={(e) => setSendNotifications(e.target.checked)}
              disabled={busy}
            />
            <span>Send SMS/WhatsApp registration confirmation to every imported patient</span>
          </label>

          {error && (
            <div className="alert alert-error" role="alert" style={{ marginTop: 12 }}>
              {error}
            </div>
          )}

          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Importing…' : 'Validate & Import CSV'}
            </button>
            {fileName && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setCsvText('');
                  setFileName('');
                  setError('');
                  setInputKey((k) => k + 1);
                }}
                disabled={busy}
              >
                Clear
              </button>
            )}
          </div>
        </form>
      </div>

      {result && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>Import Summary</h3>
          <div className={`alert ${result.rejected ? 'alert-warn' : 'alert-success'}`} role="status">
            <strong>Import complete:</strong> {result.imported} of {result.total} row{result.total === 1 ? '' : 's'} imported,{' '}
            {result.rejected} rejected.
            {result.notificationsSent ? ` ${result.notificationsSent} confirmation message${result.notificationsSent === 1 ? '' : 's'} queued for dispatch.` : ''}
          </div>

          <h4 style={{ margin: '14px 0 8px' }}>Updated Slot Counts</h4>
          <div className="slot-grid">
            {(result.slots || []).map((slot) => (
              <div key={slot.id} className={`slot-card static ${slot.full ? 'full' : ''}`}>
                <span className="slot-index">Slot {slot.index}</span>
                <span className="slot-time">{slot.label}</span>
                <span className="slot-seats">
                  {slot.taken}/{slot.capacity} seats booked
                </span>
                <span className="slot-remaining">{slot.full ? 'Slot full' : `${slot.remaining} seat${slot.remaining === 1 ? '' : 's'} remaining`}</span>
              </div>
            ))}
          </div>

          {result.errors && result.errors.length > 0 && (
            <>
              <h4 style={{ margin: '16px 0 8px' }}>Rejected Rows ({result.errors.length})</h4>
              <div className="table-wrap">
                <table className="staff-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Name in File</th>
                      <th>Phone</th>
                      <th>Slot</th>
                      <th>Reason for Rejection</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.errors.map((er, i) => (
                      <tr key={`${er.line}-${i}`}>
                        <td className="nowrap">Line {er.line}</td>
                        <td>{er.name || <span className="muted">—</span>}</td>
                        <td className="nowrap">{er.phone || <span className="muted">—</span>}</td>
                        <td className="nowrap">{er.slot || <span className="muted">—</span>}</td>
                        <td>{(er.errors || []).join(' ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      <p className="small muted" style={{ marginTop: 14 }}>
        Current roster: {(data.patients || []).length} patient{(data.patients || []).length === 1 ? '' : 's'} registered.
      </p>
    </>
  );
}

/* ---------- Notification outbox log ---------- */

function freeWhatsAppLink(record) {
  if (record && record.link) return record.link;
  const digits = String((record && record.to) || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent((record && record.body) || '')}` : '';
}

function OutboxLog({ data }) {
  const { data: outboxData, error, loading, refresh } = usePolling(
    () => apiRequest('/api/staff/outbox', { staff: true }),
    8000,
  );
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [retrying, setRetrying] = useState('');
  const [retryError, setRetryError] = useState('');
  const [retryNotice, setRetryNotice] = useState('');
  const [bulkSending, setBulkSending] = useState(false);
  const [bulkProgress, setBulkProgress] = useState('');
  const [confirmBulk, setConfirmBulk] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [testingSend, setTestingSend] = useState(false);
  const [savingTestNumber, setSavingTestNumber] = useState(false);
  const [testNumber, setTestNumber] = useState('');
  const [batchQueue, setBatchQueue] = useState([]);
  const [batchIndex, setBatchIndex] = useState(0);
  const [batchSent, setBatchSent] = useState(0);
  const [batchSkipped, setBatchSkipped] = useState(0);
  const [batchBusy, setBatchBusy] = useState(false);
  const selectAllRef = useRef(null);

  const provider = (outboxData && outboxData.provider) || data.notificationProvider || null;
  const testRecipient = (outboxData && outboxData.testRecipient) || '+15559564183';
  const testRecipientSaved = (outboxData && outboxData.testRecipientSaved) || '';
  const outbox = (outboxData && outboxData.outbox) || [];
  const rows = outbox.filter(
    (r) => (categoryFilter === 'all' || r.category === categoryFilter) && (statusFilter === 'all' || r.status === statusFilter),
  );
  const pendingRows = rows.filter((r) => r.status === 'failed' || r.status === 'manual');
  const pendingRowIds = pendingRows.map((r) => r.id);
  const selectedSet = new Set(selectedIds);
  const selectedRows = pendingRows.filter((r) => selectedSet.has(r.id));
  const allSelectableSelected = pendingRowIds.length > 0 && pendingRowIds.every((id) => selectedSet.has(id));
  const canAutoSend = Boolean(provider && provider.configured && !provider.manual);
  const batchActive = batchQueue.length > 0 && batchIndex < batchQueue.length;
  const batchCurrent = batchActive ? batchQueue[batchIndex] : null;
  const batchCurrentLink = batchCurrent ? freeWhatsAppLink(batchCurrent) : '';
  const batchLocksControls = bulkSending || batchActive;

  useEffect(() => {
    const pendingNow = new Set(
      outbox.filter((r) => r.status === 'failed' || r.status === 'manual').map((r) => r.id),
    );
    setSelectedIds((prev) => {
      const next = prev.filter((id) => pendingNow.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [outbox]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedRows.length > 0 && !allSelectableSelected;
    }
  }, [selectedRows.length, allSelectableSelected]);

  useEffect(() => {
    setTestNumber(testRecipient);
  }, [testRecipient]);

  function toggleSelection(id) {
    if (batchLocksControls) return;
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  function toggleSelectAllPending() {
    if (batchLocksControls) return;
    setSelectedIds((prev) => {
      if (allSelectableSelected) {
        const visible = new Set(pendingRowIds);
        return prev.filter((id) => !visible.has(id));
      }
      return [...new Set([...prev, ...pendingRowIds])];
    });
  }

  function changeCategoryFilter(value) {
    setCategoryFilter(value);
    setSelectedIds([]);
    setConfirmBulk('');
  }

  function changeStatusFilter(value) {
    setStatusFilter(value);
    setSelectedIds([]);
    setConfirmBulk('');
  }

  async function retry(record) {
    setRetrying(record.id);
    setRetryError('');
    setRetryNotice('');
    try {
      const res = await apiRequest(`/api/staff/outbox/${record.id}/retry`, { method: 'POST', staff: true, body: {} });
      const n = res.notification || {};
      if (n.status === 'failed') {
        setRetryNotice(`Retry for Token #${n.token} failed again: ${n.error || 'provider error'}.`);
      } else {
        setRetryNotice(
          n.status === 'manual'
            ? `Message for Token #${n.token} (${n.to}) is ready — tap “Send on WhatsApp”, then “Mark Sent”.`
            : `Message for Token #${n.token} (${n.to}) re-sent — status ${n.status}.`,
        );
      }
      await refresh();
    } catch (err) {
      setRetryError(err.message || 'Retry failed.');
    } finally {
      setRetrying('');
    }
  }

  async function retryPendingBatch(ids) {
    if (batchActive) return;
    if (!canAutoSend) {
      setRetryError('Bulk retry needs an automatic messaging provider.');
      return;
    }
    if (!ids.length || bulkSending) return;
    setBulkSending(true);
    setBulkProgress('');
    setRetryError('');
    setRetryNotice('');
    let processed = 0;
    let sent = 0;
    let failed = 0;
    let manual = 0;
    let skipped = 0;
    try {
      for (let start = 0; start < ids.length; start += 20) {
        const chunk = ids.slice(start, start + 20);
        setBulkProgress(`Sending ${Math.min(start + chunk.length, ids.length)} of ${ids.length}…`);
        const res = await apiRequest('/api/staff/outbox/retry-batch', {
          method: 'POST',
          staff: true,
          body: { ids: chunk },
        });
        processed += res.processed || 0;
        sent += res.sent || 0;
        failed += res.failed || 0;
        manual += res.manual || 0;
        skipped += res.skipped || 0;
      }
      const parts = [`${sent} sent`];
      if (failed) parts.push(`${failed} failed again`);
      if (manual) parts.push(`${manual} still ready for manual WhatsApp sending`);
      if (skipped) parts.push(`${skipped} skipped`);
      setRetryNotice(`Bulk retry finished for ${processed} pending notification(s): ${parts.join(', ')}.`);
      setSelectedIds([]);
      await refresh();
    } catch (err) {
      setRetryError(err.message || 'Bulk retry failed.');
      await refresh();
    } finally {
      setBulkSending(false);
      setBulkProgress('');
      setConfirmBulk('');
    }
  }

  function confirmBulkSend() {
    if (confirmBulk === 'selected') {
      retryPendingBatch(selectedRows.map((r) => r.id));
      return;
    }
    retryPendingBatch(pendingRowIds);
  }

  function startFreeBatch(ids) {
    if (batchActive || bulkSending) return;
    const byId = new Map(outbox.map((r) => [r.id, r]));
    const queue = ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .filter((r) => r.status === 'manual' || r.status === 'failed');
    if (!queue.length) {
      setRetryError('Select at least one Failed or Ready to Send message for the free batch sender.');
      return;
    }
    setConfirmBulk('');
    setRetryError('');
    setRetryNotice('');
    setBatchQueue(queue.map((r) => ({ ...r })));
    setBatchIndex(0);
    setBatchSent(0);
    setBatchSkipped(0);
  }

  function advanceFreeBatch(wasSent) {
    const nextSent = batchSent + (wasSent ? 1 : 0);
    const nextSkipped = batchSkipped + (wasSent ? 0 : 1);
    if (batchIndex + 1 >= batchQueue.length) {
      setRetryNotice(
        `Free batch finished: ${nextSent} message(s) marked sent, ${nextSkipped} skipped. Skipped messages remain pending in the outbox.`,
      );
      setBatchQueue([]);
      setBatchIndex(0);
      setBatchSent(0);
      setBatchSkipped(0);
      return;
    }
    setBatchSent(nextSent);
    setBatchSkipped(nextSkipped);
    setBatchIndex((index) => index + 1);
  }

  function skipFreeBatchCurrent() {
    if (!batchActive || batchBusy) return;
    advanceFreeBatch(false);
  }

  function stopFreeBatch() {
    if (batchBusy) return;
    setRetryNotice(
      `Free batch stopped: ${batchSent} message(s) marked sent, ${batchSkipped} skipped. Remaining messages stay pending.`,
    );
    setBatchQueue([]);
    setBatchIndex(0);
    setBatchSent(0);
    setBatchSkipped(0);
  }

  async function markFreeBatchCurrentSent() {
    if (!batchCurrent || batchBusy) return;
    setBatchBusy(true);
    setRetryError('');
    setRetryNotice('');
    try {
      await apiRequest(`/api/staff/outbox/${batchCurrent.id}/mark-sent`, {
        method: 'POST',
        staff: true,
        body: {},
      });
      advanceFreeBatch(true);
      await refresh();
    } catch (err) {
      setRetryError(
        err.message || 'Unable to mark the current message sent. The batch is paused on this recipient.' ,
      );
    } finally {
      setBatchBusy(false);
    }
  }

  async function updateTestRecipient(recipient, successPrefix) {
    if (savingTestNumber || testingSend) return;
    setSavingTestNumber(true);
    setRetryError('');
    setRetryNotice('');
    try {
      const res = await apiRequest('/api/staff/notifications/test-recipient', {
        method: 'PUT',
        staff: true,
        body: { recipient },
      });
      const next = res.testRecipient || recipient;
      setTestNumber(next);
      setRetryNotice(`${successPrefix}: ${next}.`);
      await refresh();
    } catch (err) {
      setRetryError(err.message || 'Unable to save the test number.');
    } finally {
      setSavingTestNumber(false);
    }
  }

  async function saveTestNumber() {
    const recipient = testNumber.trim();
    if (!recipient) {
      setRetryError('Enter a WhatsApp test number before saving.');
      return;
    }
    await updateTestRecipient(recipient, 'Test number saved');
  }

  async function resetTestNumber() {
    await updateTestRecipient('', 'Test number reset to default');
  }

  async function sendTestMessage() {
    if (testingSend || savingTestNumber) return;
    setTestingSend(true);
    setRetryError('');
    setRetryNotice('');
    try {
      const customRecipient = testNumber.trim();
      const res = await apiRequest('/api/staff/notifications/test', {
        method: 'POST',
        staff: true,
        body: customRecipient ? { recipient: customRecipient } : {},
      });
      const n = res.notification || {};
      const recipient = res.testRecipient || n.to || testRecipient;
      const providerId = n.providerSid;
      if (n.status === 'failed') {
        setRetryError(
          `Test message to ${recipient} failed: ${n.error || 'provider error'}.`,
        );
      } else if (n.status === 'manual') {
        setRetryNotice(`Test message to ${recipient} is ready for manual sending in the outbox.`);
      } else {
        setRetryNotice(
          `Test message accepted for ${recipient}${providerId ? ` — provider ID ${providerId}` : ''}. Check your provider delivery report to confirm delivery.`,
        );
      }
      await refresh();
    } catch (err) {
      setRetryError(err.message || 'Unable to send test message.');
    } finally {
      setTestingSend(false);
    }
  }

  async function markSent(record) {
    setRetrying(record.id);
    setRetryError('');
    setRetryNotice('');
    try {
      const res = await apiRequest(`/api/staff/outbox/${record.id}/mark-sent`, {
        method: 'POST',
        staff: true,
        body: {},
      });
      const n = res.notification || {};
      setRetryNotice(`Message for Token #${n.token} (${n.to}) marked as sent on WhatsApp.`);
      await refresh();
    } catch (err) {
      setRetryError(err.message || 'Unable to mark the message as sent.');
    } finally {
      setRetrying('');
    }
  }

  return (
    <>
      {provider && provider.configured && !provider.manual && (
        <div className="alert alert-success" role="status">
          <strong>{provider.label || 'Messaging provider'} connected.</strong>{' '}
          {provider.note || `Messages are sent automatically via ${(provider.channels || ['whatsapp']).join(', ')}.`}
        </div>
      )}
      {provider && provider.configured && provider.manual && (
        <div className="alert alert-info" role="status">
          <strong>Free WhatsApp mode active — no Twilio or paid provider needed.</strong>{' '}
          {provider.note || 'Each message shows a one-tap WhatsApp link (wa.me); open it from any WhatsApp number and press send.'}
          <div className="small" style={{ marginTop: 6 }}>
            Tip: use the camp&apos;s alternate WhatsApp number — open “Send on WhatsApp”, press send in WhatsApp, then tap
            “Mark Sent” here. To log in from another number, set WHATSAPP_NUMBER in deployment environment variables.
          </div>
        </div>
      )}
      {provider && !provider.configured && (
        <div className="alert alert-warn" role="status">
          <strong>SMS/WhatsApp provider not configured.</strong> Every registration and queue call is still logged here,
          but delivery is marked <em>Failed</em> until credentials are added
          {provider.missing && provider.missing.length ? ` (missing: ${provider.missing.join(', ')})` : ''}.
        </div>
      )}

      {batchActive && batchCurrent && (
        <div className="card free-batch-runner" role="region" aria-label="Free batch WhatsApp sender">
          <div className="queue-head">
            <div>
              <h3>Free Batch WhatsApp Sender</h3>
              <p className="small muted" style={{ margin: 0 }}>
                Message {batchIndex + 1} of {batchQueue.length} · open WhatsApp, press Send, then click Sent &amp; Next.
              </p>
            </div>
            <div className="btn-row" style={{ margin: 0 }}>
              <button type="button" className="btn btn-outline btn-sm" disabled={batchBusy} onClick={stopFreeBatch}>
                Stop Batch
              </button>
            </div>
          </div>
          <div className="free-batch-progress" aria-label={`Batch progress ${batchIndex} of ${batchQueue.length}`}>
            <div
              className="free-batch-progress-bar"
              style={{ width: `${Math.round((batchIndex / batchQueue.length) * 100)}%` }}
            />
          </div>
          <div className="free-batch-meta">
            <span>
              <strong>Recipient:</strong> {batchCurrent.patientName} · {batchCurrent.to}
            </span>
            <span>
              <strong>Token:</strong> #{batchCurrent.token}
            </span>
            <span>
              <strong>Category:</strong> {batchCurrent.categoryLabel || batchCurrent.category}
            </span>
            <span>
              <strong>Progress:</strong> {batchSent} sent · {batchSkipped} skipped
            </span>
          </div>
          <div className="free-batch-message">{batchCurrent.body}</div>
          <div className="btn-row" style={{ marginTop: 12 }}>
            {batchCurrentLink && (
              <a className="btn btn-gold btn-sm" href={batchCurrentLink} target="_blank" rel="noreferrer">
                Open WhatsApp for #{batchCurrent.token}
              </a>
            )}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={batchBusy}
              onClick={markFreeBatchCurrentSent}
            >
              {batchBusy ? 'Saving…' : 'Sent & Next'}
            </button>
            <button type="button" className="btn btn-outline btn-sm" disabled={batchBusy} onClick={skipFreeBatchCurrent}>
              Skip
            </button>
          </div>
          <p className="small muted" style={{ margin: '10px 0 0' }}>
            Free sending works one message at a time through WhatsApp Web or the phone app. Sign in with the camp number{' '}
            {provider && provider.senderNumber ? provider.senderNumber : data.whatsapp?.number || ''} before starting, and keep
            this tab open.
          </p>
        </div>
      )}

      {retryNotice && (
        <div className="alert alert-warn" role="status">
          {retryNotice}
        </div>
      )}
      {retryError && (
        <div className="alert alert-error" role="alert">
          {retryError}
        </div>
      )}

      <div className="card">
        <div className="queue-head">
          <div>
            <h3>Notification Outbox</h3>
            <p className="small muted" style={{ margin: 0 }}>
              All SMS/WhatsApp messages with recipient phone, category, timestamp and delivery status · newest first · auto-refresh every 8 seconds
            </p>
          </div>
          <div className="filter-row">
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="outbox-category">Category</label>
              <select id="outbox-category" value={categoryFilter} onChange={(e) => changeCategoryFilter(e.target.value)}>
                <option value="all">All categories</option>
                {OUTBOX_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="outbox-status">Status</label>
              <select id="outbox-status" value={statusFilter} onChange={(e) => changeStatusFilter(e.target.value)}>
                <option value="all">All statuses</option>
                <option value="manual">Ready to Send (WhatsApp link)</option>
                <option value="sent">Sent</option>
                <option value="delivered">Delivered</option>
                <option value="failed">Failed</option>
              </select>
            </div>
          </div>
        </div>

        <div
          className="alert alert-info"
          role="status"
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
        >
          <div>
            <strong>Select pending messages to retry or send all pending messages.</strong>
            <div className="small" style={{ marginTop: 4 }}>
              Tick individual recipients and choose <b>Send Selected</b>, or use <b>Send All Pending</b> for every Failed and
              Ready to Send message in the current filter. For free one-by-one sending, choose <b>Free Batch Selected</b> or{' '}
              <b>Free Batch All Pending</b>. Sent and Delivered messages are skipped.
            </div>
            <div className="small" style={{ marginTop: 4 }}>
              Selected: <strong>{selectedRows.length}</strong> of {pendingRows.length} pending in current filter
            </div>
            {!canAutoSend && pendingRows.length > 0 && (
              <div className="small" style={{ marginTop: 4 }}>
                Bulk retry needs an automatic messaging provider (currently unavailable).
              </div>
            )}
          </div>
          <div className="btn-row" style={{ margin: 0 }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={testingSend || batchLocksControls || selectedRows.length === 0}
              onClick={() => startFreeBatch(selectedRows.map((r) => r.id))}
            >
              Free Batch Selected ({selectedRows.length})
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={testingSend || batchLocksControls || pendingRows.length === 0}
              onClick={() => startFreeBatch(pendingRowIds)}
            >
              Free Batch All Pending ({pendingRows.length})
            </button>
            <div className="field" style={{ marginBottom: 0, minWidth: 180 }}>
              <label htmlFor="notification-test-number" className="small">
                Test WhatsApp number
              </label>
              <input
                id="notification-test-number"
                type="tel"
                inputMode="tel"
                className="input"
                placeholder={testRecipient}
                value={testNumber}
                disabled={testingSend || savingTestNumber || batchLocksControls}
                onChange={(event) => setTestNumber(event.target.value)}
              />
              <span className="small muted">
                {testRecipientSaved ? `Saved test number: ${testRecipientSaved}` : `Default test number: ${testRecipient}`}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={testingSend || savingTestNumber || batchLocksControls || !testNumber.trim()}
              onClick={saveTestNumber}
            >
              {savingTestNumber ? 'Saving…' : 'Save Test Number'}
            </button>
            {testRecipientSaved ? (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={testingSend || savingTestNumber || batchLocksControls}
                onClick={resetTestNumber}
              >
                Reset to Default
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-gold btn-sm"
              disabled={testingSend || savingTestNumber || batchLocksControls}
              onClick={sendTestMessage}
            >
              {testingSend ? 'Sending test…' : `Send Test Message (${testNumber.trim() || testRecipient})`}
            </button>
            {confirmBulk ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={batchLocksControls || !canAutoSend || (confirmBulk === 'selected' && selectedRows.length === 0)}
                  onClick={confirmBulkSend}
                >
                  {bulkSending
                    ? bulkProgress || 'Sending…'
                    : confirmBulk === 'selected'
                      ? `Confirm Send ${selectedRows.length} Selected`
                      : `Confirm Send ${pendingRows.length} Pending`}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={batchLocksControls}
                  onClick={() => setConfirmBulk('')}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={batchLocksControls || !canAutoSend || selectedRows.length === 0}
                  onClick={() => setConfirmBulk('selected')}
                >
                  {bulkSending ? bulkProgress || 'Sending…' : `Send Selected (${selectedRows.length})`}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={batchLocksControls || !canAutoSend || pendingRows.length === 0}
                  onClick={() => setConfirmBulk('all')}
                >
                  {bulkSending ? bulkProgress || 'Sending…' : `Send All Pending (${pendingRows.length})`}
                </button>
              </>
            )}
          </div>
        </div>

        {loading && !outboxData ? (
          <div className="loading">
            <div className="spinner" aria-hidden="true" />
            <span>Loading notification outbox…</span>
          </div>
        ) : error && !outboxData ? (
          <div className="alert alert-error" role="alert">
            Unable to load the outbox: {error.message || 'request failed'}.
            <div style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => refresh()}>
                Retry
              </button>
            </div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="staff-table">
              <thead>
                <tr>
                  <th className="outbox-select-cell">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      aria-label="Select all pending messages in current filter"
                      checked={allSelectableSelected}
                      disabled={batchLocksControls || pendingRowIds.length === 0}
                      onChange={toggleSelectAllPending}
                    />
                  </th>
                  <th>Recipient Phone</th>
                  <th>Token / Patient</th>
                  <th>Category</th>
                  <th>Channel</th>
                  <th>Message</th>
                  <th>Timestamp</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="muted center">
                      No notification messages {outbox.length ? 'match the selected filters' : 'have been logged yet'}.
                    </td>
                  </tr>
                )}
                {rows.map((r) => (
                  <tr key={r.id} className={selectedSet.has(r.id) ? 'outbox-row-selected' : undefined}>
                    <td className="outbox-select-cell">
                      {r.status === 'failed' || r.status === 'manual' ? (
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.categoryLabel || r.category} message for token ${r.token} (${r.to})`}
                          checked={selectedSet.has(r.id)}
                          disabled={batchLocksControls}
                          onChange={() => toggleSelection(r.id)}
                        />
                      ) : (
                        <span className="small muted">—</span>
                      )}
                    </td>
                    <td className="nowrap">{r.to}</td>
                    <td className="nowrap">
                      #{r.token} · {r.patientName}
                    </td>
                    <td className="nowrap">{r.categoryLabel || r.category}</td>
                    <td className="nowrap">{r.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'}</td>
                    <td className="message-cell">
                      {r.body}
                      {r.error ? <div className="small" style={{ color: 'var(--err)', marginTop: 4 }}>{r.error}</div> : null}
                      {r.providerSid ? (
                        <div className="small muted" style={{ marginTop: 4 }}>
                          Provider ID: {r.providerSid}
                        </div>
                      ) : null}
                    </td>
                    <td className="nowrap">{formatDateTime(r.createdAt)}</td>
                    <td className="nowrap">
                      <StatusBadge
                        status={r.status}
                        label={
                          r.status === 'failed'
                            ? 'Failed'
                            : r.status === 'delivered'
                              ? 'Delivered'
                              : r.status === 'manual'
                                ? 'Ready to Send'
                                : 'Sent'
                        }
                      />
                    </td>
                    <td>
                      <div className="row-actions">
                        {(r.status === 'manual' || r.status === 'failed') && freeWhatsAppLink(r) && (
                          <a
                            className="btn btn-gold btn-xs"
                            href={freeWhatsAppLink(r)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Send on WhatsApp
                          </a>
                        )}
                        {(r.status === 'manual' || r.status === 'failed') && (
                          <button
                            type="button"
                            className="btn btn-outline btn-xs"
                            disabled={batchLocksControls || retrying === r.id}
                            onClick={() => markSent(r)}
                          >
                            {retrying === r.id ? 'Saving…' : 'Mark Sent'}
                          </button>
                        )}
                        {(r.status === 'failed' || (r.status === 'manual' && canAutoSend)) && (
                          <button
                            type="button"
                            className="btn btn-outline btn-xs"
                            disabled={batchLocksControls || retrying === r.id}
                            onClick={() => retry(r)}
                          >
                            {retrying === r.id ? 'Retrying…' : 'Retry'}
                          </button>
                        )}
                        {r.status === 'sent' && !r.providerSid && canAutoSend && (
                          <button
                            type="button"
                            className="btn btn-outline btn-xs"
                            disabled={batchLocksControls || retrying === r.id}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Resend this message to ${r.to}? If the earlier message reached them, they may receive it twice.`,
                                )
                              ) {
                                retry(r);
                              }
                            }}
                          >
                            {retrying === r.id ? 'Resending…' : 'Resend'}
                          </button>
                        )}
                        {r.status !== 'manual' &&
                          r.status !== 'failed' &&
                          !(r.status === 'sent' && !r.providerSid && canAutoSend) && <span className="small muted">—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
