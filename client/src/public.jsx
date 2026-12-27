import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  apiRequest,
  clearStaffToken,
  formatDateTime,
  formatTime,
  getStaffToken,
  setStaffToken,
  usePolling,
} from './api.js';
import SpecialtyMultiSelect from './SpecialtyMultiSelect.jsx';
import { filterQueuePatients } from './queueSearch.js';

const CONFIRM_KEY = 'njms-last-registration';

const QUEUE_STATUS_LABELS = {
  waiting: 'Waiting',
  'in-progress': 'In Consultation',
  completed: 'Completed',
  absent: 'Absent',
};

const FALLBACK_EVENT = {
  title: 'NJMS Arogya Health Camp 2026',
  programme: 'Arogya Seva Abhiyan',
  memorial: 'Held in pious memory of Late Smt. Sushiladevi Gopaladasji Daga',
  organiser: {
    name: 'Nagpur Jila Maheshwari Sabha',
    nameMr: 'नागपूर जिल्हा माहेश्वरी सभा',
    parent: 'Vidarbha Pradeshik Maheshwari Sangathan',
  },
  date: 'Sunday, 27 December 2026',
  time: '9:00 AM to 2:00 PM',
  venue: 'Shri Badi Marwadi Maheshwari Bhavan, Hiwri Nagar, Nagpur',
};

const EMPTY_FORM = {
  name: '',
  age: '',
  gender: '',
  phone: '',
  address: '',
  specialties: [],
  symptoms: '',
};

function localPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

/* ---------- Shared public chrome ---------- */

export function LoadingBlock({ label = 'Loading…' }) {
  return (
    <div className="loading">
      <div className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function PublicError({ error, onRetry }) {
  return (
    <div className="loading">
      <strong style={{ color: 'var(--maroon-900)', fontSize: 18 }}>Unable to load the camp portal</strong>
      <span>{error?.message || 'Please try again in a moment.'}</span>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => (onRetry ? onRetry() : window.location.reload())}>
        Retry
      </button>
    </div>
  );
}

export function SiteHeader({ event, state }) {
  const activeView = state ? state.publicView : '';
  return (
    <header className="site-header">
      <div className="container">
        <div className="emblem">
          <img src="/logo.jpeg?v=2" alt="Nagpur Jila Maheshwari Sabha emblem" />
        </div>
        <div className="brand-block">
          <p className="brand-title">{event.title}</p>
          <p className="brand-sub">
            {event.programme} · {event.organiser.name}
          </p>
        </div>
        {!state?.campCompleted && (
          <nav className="header-links" aria-label="Public portal navigation">
            <Link className={`header-link ${activeView === 'registration' ? 'active' : ''}`} to="/register">
              Register
            </Link>
            <Link className={`header-link ${activeView === 'queue' ? 'active' : ''}`} to="/queue">
              Live Queue
            </Link>
            <Link className="header-link" to="/staff">
              Staff
            </Link>
          </nav>
        )}
      </div>
    </header>
  );
}

export function SiteFooter({ event }) {
  return (
    <footer className="footer">
      <div className="container">
        <p>
          <strong>{event.title}</strong> · {event.programme}
        </p>
        <p>{event.memorial}</p>
        <p>
          {event.organiser.name} ({event.organiser.nameMr}) under {event.organiser.parent}
        </p>
        <p>
          {event.date} · {event.time} · {event.venue}
        </p>
      </div>
    </footer>
  );
}

export function PublicShell({ event, state, children }) {
  return (
    <div>
      <SiteHeader event={event} state={state} />
      <main>{children}</main>
      <SiteFooter event={event} />
    </div>
  );
}

/* ---------- Hero / doctors ---------- */

export function EventHero({ event }) {
  return (
    <section className="hero">
      <div className="container hero-grid">
        <div className="hero-copy">
        <span className="eyebrow">
          {event.programme} · {event.dateShort}
        </span>
        <h1>{event.title}</h1>
        <div className="memorial-tribute">
          {event.memorialPhoto && (
            <span className="memorial-photo">
              <img src={event.memorialPhoto} alt={event.memorialName || 'Late Smt. Sushiladevi Gopaladasji Daga'} />
            </span>
          )}
          <div>
            <span className="memorial-name">{event.memorialName || 'Late Smt. Sushiladevi Gopaladasji Daga'}</span>
            <p className="memorial">{event.memorial}</p>
          </div>
        </div>
        <p className="organiser">
          Organised by <strong>{event.organiser.name}</strong> ({event.organiser.nameMr})<br />
          under {event.organiser.parent}
        </p>
        <div className="hero-meta">
          <div className="meta-card">
            <span className="label">Date</span>
            <span className="value">{event.date}</span>
          </div>
          <div className="meta-card">
            <span className="label">Time</span>
            <span className="value">{event.time}</span>
          </div>
          <div className="meta-card">
            <span className="label">Venue</span>
            <span className="value">{event.venue}</span>
          </div>
        </div>
        {Array.isArray(event.officeBearers) && event.officeBearers.length > 0 && (
          <div>
            <span className="eyebrow" style={{ marginBottom: 8 }}>
              Office Bearers
            </span>
            <div className="office-bearers">
              {event.officeBearers.map((b, i) => (
                <div className="bearer" key={`${b.role}-${b.name}-${i}`}>
                  <span>{b.role}</span>
                  <strong>{b.name}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
        </div>
        {event.poster && (
          <aside className="hero-poster">
            <img src={event.poster} alt={`${event.title} official poster`} />
            <span className="poster-caption">Official camp poster — share with family &amp; friends</span>
          </aside>
        )}
      </div>
    </section>
  );
}

export function DoctorsGrid({ specialties }) {
  return (
    <div className="grid-3">
      {specialties.map((sp) => (
        <article className="doctor-card" key={sp.id}>
          <div className="doctor-photo-wrap">
            {sp.photo ? (
              <img className="doctor-photo" src={sp.photo} alt={sp.doctor} loading="lazy" />
            ) : (
              <span className="doctor-photo placeholder" aria-hidden="true">
                {String(sp.short || sp.doctor || 'DR').slice(0, 2)}
              </span>
            )}
          </div>
          <span className="tag">{sp.formLabel}</span>
          <span className="doctor">{sp.doctor}</span>
          <span className="dept">{sp.department}</span>
          <p className="summary">{sp.summary}</p>
        </article>
      ))}
    </div>
  );
}

/* ---------- Inactive / closed notices ---------- */

function InactiveNotice({ event, state, requested }) {
  const target =
    state.publicView === 'queue'
      ? { to: '/queue', label: 'Open Live Queue Status' }
      : state.publicView === 'registration'
        ? { to: '/register', label: 'Open Camp Registration' }
        : { to: '/closed', label: 'View Camp Notice' };
  const title =
    state.publicView === 'closed'
      ? 'The camp portal is not active right now'
      : `${requested} is not currently active`;
  return (
    <section className="section">
      <div className="container" style={{ maxWidth: 820 }}>
        <div className="card">
          <span className="eyebrow">Portal Notice</span>
          <h2>{title}</h2>
          <p className="muted">
            {state.publicView === 'closed'
              ? 'The camp has not started or is concluded. Please check the schedule below and visit again during camp hours.'
              : `This page is currently unavailable. The active public page is “${state.publicViewLabel}”.`}
          </p>
          <dl className="detail-list" style={{ marginTop: 14 }}>
            <div>
              <dt>Camp</dt>
              <dd>{event.title}</dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>{event.date}</dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd>{event.time}</dd>
            </div>
            <div>
              <dt>Venue</dt>
              <dd>{event.venue}</dd>
            </div>
          </dl>
          <div className="btn-row" style={{ marginTop: 18 }}>
            <Link className="btn btn-primary" to={target.to}>
              {target.label}
            </Link>
            <Link className="btn btn-outline" to="/">
              Go to Active Portal Page
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function PublicStatsGrid({ status }) {
  if (!status) return null;
  const specialties = Array.isArray(status.specialties) ? status.specialties : [];
  return (
    <>
      <div className="stat-grid">
        <div className="stat">
          <span className="stat-label">Total Registered</span>
          <span className="stat-value">{status.total ?? 0}</span>
          <span className="stat-note">across all specialties</span>
        </div>
        <div className="stat">
          <span className="stat-label">Completed / Evaluated</span>
          <span className="stat-value">{status.completed ?? 0}</span>
          <span className="stat-note">consultations finished</span>
        </div>
        <div className="stat">
          <span className="stat-label">Waiting</span>
          <span className="stat-value">{status.waiting ?? 0}</span>
          <span className="stat-note">
            {status.inProgress ?? 0} in progress · {status.absent ?? 0} absent
          </span>
        </div>
        <div className="stat maroon">
          <span className="stat-label">Consultation Progress</span>
          <span className="stat-value">{status.progressPercent ?? 0}%</span>
          <span className="stat-note">completed out of registered</span>
        </div>
      </div>
      {specialties.length > 0 && (
        <div className="grid-3" style={{ marginBottom: 18 }}>
          {specialties.map((sp) => (
            <div className="card" key={sp.id}>
              <span className="eyebrow">{sp.short || sp.formLabel || sp.id}</span>
              <h3 style={{ marginBottom: 6 }}>{sp.registered ?? 0} registered</h3>
              <p className="small muted" style={{ marginBottom: 0 }}>
                {sp.completed ?? 0} completed · {sp.waiting ?? 0} waiting · {sp.inProgress ?? 0} in progress
              </p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function CampCompletedPage({ event: eventProp, state: stateProp }) {
  const { data: boot, error, refresh } = usePolling(() => apiRequest('/api/public/bootstrap'), 15000);
  const event = eventProp || boot?.event || FALLBACK_EVENT;
  const state = stateProp || boot?.state || null;
  const stats = boot?.stats || null;

  return (
    <PublicShell event={event} state={state}>
      <section className="section">
        <div className="container">
          <div
            className="card"
            style={{
              textAlign: 'center',
              marginBottom: 18,
              borderColor: 'var(--gold, #c79a2b)',
              boxShadow: '0 10px 30px rgba(120, 20, 20, 0.08)',
            }}
          >
            <span className="eyebrow">Camp Closed · Live Queue Offline</span>
            <h2>Camp Successfully Completed</h2>
            <p style={{ fontSize: '1.45rem', fontWeight: 700, color: 'var(--maroon-700)', margin: '8px 0' }}>
              Thank you everyone for your participation.
            </p>
            <p className="muted" style={{ marginBottom: 0 }}>
              {event.title} · {event.date} · {event.venue}
            </p>
          </div>

          {error && !boot ? (
            <PublicError error={error} onRetry={refresh} />
          ) : !stats ? (
            <LoadingBlock label="Loading camp statistics…" />
          ) : (
            <>
              <div className="section-head">
                <div>
                  <span className="eyebrow">Camp Statistics</span>
                  <h2>Camp at a Glance</h2>
                  <p>The camp is completed and the live queue is now offline. Here are the final statistics.</p>
                </div>
                <button type="button" className="btn btn-outline btn-sm" onClick={refresh}>
                  Refresh
                </button>
              </div>
              <PublicStatsGrid status={stats} />
              <div className="card" style={{ marginBottom: 0 }}>
                <h3>Thank You</h3>
                <p className="muted" style={{ marginBottom: 0 }}>
                  Thank you everyone for your participation.
                </p>
              </div>
            </>
          )}
        </div>
      </section>
    </PublicShell>
  );
}

export function ClosedPage() {
  const { data, loading, error, refresh } = usePolling(() => apiRequest('/api/public/state'), 15000);
  if (loading) return <LoadingBlock label="Loading camp status…" />;
  if (error) return <PublicError error={error} onRetry={refresh} />;
  if (data.campCompleted) return <CampCompletedPage event={data.event} state={data} />;
  if (data.publicView !== 'closed') {
    return <Navigate to={data.publicView === 'queue' ? '/queue' : '/register'} replace />;
  }
  const { event } = data;
  return (
    <PublicShell event={event} state={data}>
      <section className="section">
        <div className="container" style={{ maxWidth: 860 }}>
          <div className="card">
            <span className="eyebrow">Camp Closed / Not Started</span>
            <h2>{event.title}</h2>
            <p className="memorial" style={{ fontStyle: 'italic', color: 'var(--maroon-700)' }}>
              {event.memorial}
            </p>
            <p className="muted">
              The live camp portal is not active right now. Online registration, the live queue display and staff controls
              will open when the camp goes live.
            </p>
            <dl className="detail-list" style={{ marginTop: 14 }}>
              <div>
                <dt>Camp Date</dt>
                <dd>{event.date}</dd>
              </div>
              <div>
                <dt>Camp Time</dt>
                <dd>{event.time}</dd>
              </div>
              <div>
                <dt>Venue</dt>
                <dd>{event.venue}</dd>
              </div>
              <div>
                <dt>Programme</dt>
                <dd>{event.programme}</dd>
              </div>
            </dl>
            <p className="small muted" style={{ marginTop: 16 }}>
              {event.organiser.name} ({event.organiser.nameMr}) under {event.organiser.parent}
            </p>
            <p className="small muted" style={{ marginBottom: 0 }}>
              Staff can still sign in to the <Link to="/staff">Staff Dashboard</Link> to reopen the portal.
            </p>
          </div>
        </div>
      </section>
    </PublicShell>
  );
}

/* ---------- Public live status gateway ---------- */

export function PublicStateGateway() {
  const { data, loading, error, refresh } = usePolling(() => apiRequest('/api/public/state'), 0);
  if (loading) return <LoadingBlock label="Loading camp portal…" />;
  if (error) return <PublicError error={error} onRetry={refresh} />;
  const target = data.campCompleted
    ? '/closed'
    : data.publicView === 'registration'
      ? '/register'
      : data.publicView === 'queue'
        ? '/queue'
        : '/closed';
  return <Navigate to={target} replace />;
}

export function RegistrationGate() {
  const { data, loading, error, refresh } = usePolling(() => apiRequest('/api/public/state'), 15000);
  if (loading) return <LoadingBlock label="Loading camp registration…" />;
  if (error) return <PublicError error={error} onRetry={refresh} />;
  if (data.campCompleted) return <CampCompletedPage event={data.event} state={data} />;
  if (data.publicView !== 'registration') {
    return (
      <PublicShell event={data.event} state={data}>
        <InactiveNotice event={data.event} state={data} requested="Camp Registration" />
      </PublicShell>
    );
  }
  return <RegistrationPage />;
}

/* ---------- Registration page ---------- */

function Field({ label, htmlFor, required, error, hint, full, children }) {
  return (
    <div className={`field ${error ? 'invalid' : ''} ${full ? 'full' : ''}`}>
      <label htmlFor={htmlFor}>
        {label}
        {required && <span className="req"> *</span>}
      </label>
      {children}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="error-text">{error}</span>}
    </div>
  );
}

export function RegistrationPage() {
  const navigate = useNavigate();
  const { data: boot, error, loading, refresh } = usePolling(() => apiRequest('/api/public/bootstrap'), 15000);
  const [selectedSlot, setSelectedSlot] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [specialtyOpen, setSpecialtyOpen] = useState(false);
  const specialtyBoxRef = useRef(null);

  const slots = boot?.slots || [];
  const selectedSlotData = slots.find((s) => s.id === selectedSlot) || null;

  useEffect(() => {
    if (!selectedSlot || !slots.length) return;
    const slot = slots.find((s) => s.id === selectedSlot);
    if (!slot || slot.full || (boot && !boot.state.registrationOpen)) setSelectedSlot('');
  }, [slots, selectedSlot, boot]);

  useEffect(() => {
    if (!boot) return;
    const openIds = new Set((boot.specialties || []).map((sp) => sp.id));
    setForm((f) => {
      const available = f.specialties.filter((id) => openIds.has(id));
      return available.length === f.specialties.length ? f : { ...f, specialties: available };
    });
  }, [boot]);

  useEffect(() => {
    if (!specialtyOpen) return undefined;
    function handlePointerDown(event) {
      if (specialtyBoxRef.current && !specialtyBoxRef.current.contains(event.target)) setSpecialtyOpen(false);
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') setSpecialtyOpen(false);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [specialtyOpen]);

  if (loading) return <LoadingBlock label="Loading camp registration…" />;
  if (error) return <PublicError error={error} onRetry={refresh} />;
  if (!boot) return null;

  const { event, state, specialties, allSlotsFull, totalCapacity } = boot;
  const registrationOpen = state.registrationOpen;
  const booked = slots.reduce((sum, s) => sum + s.taken, 0);
  const openSpecialties = specialties || [];
  const formActive = registrationOpen && !allSlotsFull && openSpecialties.length > 0;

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
    if (submitting) return;
    setFormError('');

    const clientErrors = {};
    if (!selectedSlot) clientErrors.slotId = `Select one of the ${slots.length} available timeslots.`;
    const name = form.name.trim().replace(/\s+/g, ' ');
    if (!name) clientErrors.name = 'Full name is required.';
    else if (name.length < 2) clientErrors.name = 'Full name must be at least 2 characters.';
    else if (name.length > 80) clientErrors.name = 'Full name must be under 80 characters.';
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

    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setFormError('Please correct the highlighted fields.');
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await apiRequest('/api/public/registrations', {
        method: 'POST',
        body: {
          name,
          age: ageRaw,
          gender: form.gender,
          phone: form.phone.trim(),
          address,
          specialties: form.specialties,
          symptoms: form.symptoms.trim(),
          slotId: selectedSlot,
        },
      });
      const payload = { registration: res.registration, notification: res.notification };
      try {
        sessionStorage.setItem(CONFIRM_KEY, JSON.stringify(payload));
      } catch {
        /* session storage unavailable */
      }
      navigate('/confirmation', { state: payload });
    } catch (err) {
      const data = err.data || {};
      if (data.errorsByField && Object.keys(data.errorsByField).length > 0) setFieldErrors(data.errorsByField);
      setFormError(err.message || 'Registration failed. Please try again.');
      refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PublicShell event={event} state={state}>
      <EventHero event={event} />
      <section className="section">
        <div className="container">
          <div className="section-head">
            <div>
              <span className="eyebrow">Live Camp Statistics</span>
              <h2>Camp Statistics</h2>
              <p>Live registration and consultation progress for {event.title}.</p>
            </div>
          </div>
          {boot?.stats ? <PublicStatsGrid status={boot.stats} /> : <LoadingBlock label="Loading camp statistics…" />}
        </div>
      </section>
      <section className="section">
        <div className="container">
          <div className="section-head">
            <div>
              <h2>Consulting Doctors &amp; Specialties</h2>
              <p>Free consultation at the camp · Choose one or more preferred departments while registering</p>
            </div>
          </div>
          <DoctorsGrid specialties={specialties} />
        </div>
      </section>

      <section className="section" id="register" style={{ paddingTop: 0 }}>
        <div className="container">
          <div className="section-head">
            <div>
              <h2>Register for the Camp</h2>
              <p>
                {booked} of {totalCapacity} pre-registration seats booked across {slots.length} timeslots
              </p>
            </div>
          </div>

          {!registrationOpen && (
            <div className="alert alert-warn" role="status">
              <strong>Registration Closed.</strong> Registration has closed for this camp. Please contact the registration
              desk at the venue for assistance.
            </div>
          )}
          {registrationOpen && allSlotsFull && (
            <div className="alert alert-warn" role="status">
              <strong>All pre-registration slots are full.</strong> All {slots.length} timeslots have reached their seat limit. Walk-in
              registration is available at the venue on camp day.
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate>
            <div className="card" style={{ marginBottom: 16 }}>
              <h3>1. Select a Timeslot</h3>
              <p className="small muted">Each timeslot has a fixed number of seats. Full slots cannot be selected.</p>
              <div className="slot-grid" role="group" aria-label="Available timeslots">
                {slots.map((slot) => {
                  const disabled = slot.full || !formActive || submitting;
                  const selected = slot.id === selectedSlot;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      className={`slot-card ${selected ? 'selected' : ''} ${slot.full ? 'full' : ''}`}
                      disabled={disabled}
                      aria-pressed={selected}
                      onClick={() => {
                        setSelectedSlot(slot.id);
                        if (fieldErrors.slotId) setFieldErrors((fe) => ({ ...fe, slotId: undefined }));
                      }}
                    >
                      <span className="slot-index">Slot {slot.index}</span>
                      <span className="slot-time">{slot.label}</span>
                      <span className="slot-seats">
                        {slot.taken}/{slot.capacity} seats booked
                      </span>
                      <span className="slot-remaining">
                        {slot.full ? 'Slot full' : `${slot.remaining} seat${slot.remaining === 1 ? '' : 's'} remaining`}
                      </span>
                    </button>
                  );
                })}
              </div>
              {fieldErrors.slotId && (
                <p className="error-text" style={{ color: 'var(--err)', fontWeight: 600, marginTop: 10, marginBottom: 0 }}>
                  {fieldErrors.slotId}
                </p>
              )}
            </div>

            <div className="card">
              <h3>2. Patient Details</h3>
              {formError && (
                <div className="alert alert-error" role="alert">
                  {formError}
                </div>
              )}
              <div className="form-grid">
                <Field label="Full Name" htmlFor="reg-name" required error={fieldErrors.name}>
                  <input
                    id="reg-name"
                    type="text"
                    autoComplete="name"
                    value={form.name}
                    onChange={bind('name')}
                    placeholder="e.g. Rakesh Sharma"
                    disabled={!formActive || submitting}
                  />
                </Field>
                <Field label="Age" htmlFor="reg-age" required error={fieldErrors.age}>
                  <input
                    id="reg-age"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="120"
                    value={form.age}
                    onChange={bind('age')}
                    placeholder="Years"
                    disabled={!formActive || submitting}
                  />
                </Field>
                <Field label="Gender" htmlFor="reg-gender" required error={fieldErrors.gender}>
                  <select id="reg-gender" value={form.gender} onChange={bind('gender')} disabled={!formActive || submitting}>
                    <option value="">Select gender</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </Field>
                <Field
                  label="Phone Number"
                  htmlFor="reg-phone"
                  required
                  error={fieldErrors.phone}
                  hint="10-digit Indian mobile number — confirmation is sent here"
                >
                  <input
                    id="reg-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={form.phone}
                    onChange={bind('phone')}
                    placeholder="e.g. 9876543210"
                    disabled={!formActive || submitting}
                  />
                </Field>
                <Field
                  label="Preferred Specialty / Department (select one or more)"
                  htmlFor="reg-specialty"
                  required
                  error={fieldErrors.specialty}
                  hint="Choose one or more departments — the same token works for all selected consultations."
                  full
                >
                  <div className="multi-select" ref={specialtyBoxRef}>
                    <button
                      type="button"
                      id="reg-specialty"
                      className={`multi-select-trigger${specialtyOpen ? ' open' : ''}`}
                      aria-haspopup="true"
                      aria-expanded={specialtyOpen}
                      aria-controls="reg-specialty-panel"
                      disabled={!formActive || submitting}
                      onClick={() => setSpecialtyOpen((open) => !open)}
                    >
                      <span className="multi-select-value">
                        {form.specialties.length > 0
                          ? `${form.specialties.length} department${form.specialties.length === 1 ? '' : 's'} selected`
                          : 'Select department(s)'}
                      </span>
                      <span className="multi-select-chevron" aria-hidden="true">
                        ▾
                      </span>
                    </button>
                    {specialtyOpen && (
                      <div
                        id="reg-specialty-panel"
                        className="multi-select-panel"
                        role="group"
                        aria-label="Preferred Specialty / Department"
                      >
                        <div className="multi-select-options">
                          {openSpecialties.length === 0 && (
                            <p className="small muted" style={{ margin: 0 }}>
                              No departments are accepting registration right now. Please check back soon.
                            </p>
                          )}
                          {openSpecialties.map((sp) => {
                            const checked = form.specialties.includes(sp.id);
                            return (
                              <label key={sp.id} className={`multi-select-option${checked ? ' checked' : ''}`}>
                                <input
                                  type="checkbox"
                                  name="reg-specialties"
                                  aria-label={`${sp.formLabel} — ${sp.doctor}`}
                                  value={sp.id}
                                  checked={checked}
                                  onChange={() => toggleSpecialty(sp.id)}
                                  disabled={!formActive || submitting}
                                />
                                <span>
                                  <strong>{sp.formLabel}</strong>
                                  <small>{sp.doctor}</small>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        <div className="multi-select-footer">
                          <span className="small muted">
                            {form.specialties.length} selected
                          </span>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => setSpecialtyOpen(false)}>
                            Done
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  {form.specialties.length > 0 && (
                    <div className="selected-specialties" aria-live="polite">
                      {form.specialties.map((id) => {
                        const sp = specialties.find((s) => s.id === id);
                        return sp ? (
                          <span className="selected-pill" key={id}>
                            {sp.formLabel}
                          </span>
                        ) : null;
                      })}
                    </div>
                  )}
                </Field>
                <Field label="Residential Address" htmlFor="reg-address" required error={fieldErrors.address} full>
                  <textarea
                    id="reg-address"
                    value={form.address}
                    onChange={bind('address')}
                    placeholder="House / locality, area, Nagpur"
                    disabled={!formActive || submitting}
                  />
                </Field>
                <Field
                  label="Symptoms / Reason for Visit"
                  htmlFor="reg-symptoms"
                  error={fieldErrors.symptoms}
                  hint="Optional — helps the doctor prepare (max 300 characters)"
                  full
                >
                  <textarea
                    id="reg-symptoms"
                    value={form.symptoms}
                    onChange={bind('symptoms')}
                    placeholder="e.g. Ear pain and reduced hearing for 2 weeks"
                    maxLength={300}
                    disabled={!formActive || submitting}
                  />
                </Field>
              </div>

              <div className="btn-row" style={{ marginTop: 18 }}>
                <button type="submit" className="btn btn-primary" disabled={!formActive || submitting}>
                  {submitting ? 'Submitting registration…' : 'Submit Registration'}
                </button>
                {selectedSlotData && (
                  <span className="small muted">
                    Selected timeslot: <strong>{selectedSlotData.label}</strong> · {selectedSlotData.remaining} seat
                    {selectedSlotData.remaining === 1 ? '' : 's'} left
                  </span>
                )}
              </div>
              <p className="small muted" style={{ marginTop: 12, marginBottom: 0 }}>
                On submission you will receive a unique token number and an automated SMS/WhatsApp confirmation.
              </p>
            </div>
          </form>

        </div>
      </section>
    </PublicShell>
  );
}

/* ---------- Confirmation page ---------- */

export function ConfirmationPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { data: liveState, loading: liveLoading } = usePolling(() => apiRequest('/api/public/state'), 0);
  const [stored] = useState(() => {
    if (location.state && location.state.registration) return location.state;
    try {
      const raw = sessionStorage.getItem(CONFIRM_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  if (liveLoading && !liveState) return <LoadingBlock label="Loading camp status…" />;
  if (liveState?.campCompleted) return <CampCompletedPage event={liveState.event} state={liveState} />;

  if (!stored || !stored.registration) {
    return (
      <div className="container section" style={{ maxWidth: 720 }}>
        <div className="card center">
          <h2>No registration details found</h2>
          <p className="muted">Complete the registration form to receive your token number and confirmation.</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/register')}>
            Go to Registration
          </button>
        </div>
      </div>
    );
  }

  const { registration: reg, notification } = stored;
  const event = liveState?.event || FALLBACK_EVENT;
  const state = liveState ? { publicView: liveState.publicView, registrationOpen: liveState.registrationOpen } : null;
  const channelLabel = notification?.channel === 'whatsapp' ? 'WhatsApp' : 'SMS';
  const sent = notification && (notification.status === 'sent' || notification.status === 'delivered');
  const manual = Boolean(notification && notification.status === 'manual');

  return (
    <PublicShell event={event} state={state}>
      <section className="section">
        <div className="container" style={{ maxWidth: 920 }}>
          <div className="card">
            <div className="center" style={{ marginBottom: 18 }}>
              <span className="eyebrow">Registration Confirmed</span>
              <h2>Thank you, {reg.name}</h2>
              <p className="muted" style={{ marginBottom: 0 }}>
                Your registration for {event.title} is confirmed. Please keep this token number for the camp.
              </p>
            </div>
            <div className="token-panel">
              <div className="token-ring">
                <div className="label">Your Token</div>
                <div className="number">#{reg.token}</div>
              </div>
              <div>
                <dl className="detail-list">
                  <div>
                    <dt>Patient Name</dt>
                    <dd>{reg.name}</dd>
                  </div>
                  <div>
                    <dt>Timeslot</dt>
                    <dd>{reg.slotLabel}</dd>
                  </div>
                  <div>
                    <dt>Preferred Specialties</dt>
                    <dd>{reg.specialtyLabel}</dd>
                  </div>
                  <div>
                    <dt>Consulting Doctor</dt>
                    <dd>{reg.doctor || '—'}</dd>
                  </div>
                  <div>
                    <dt>Camp Date</dt>
                    <dd>{reg.date}</dd>
                  </div>
                  <div>
                    <dt>Camp Time</dt>
                    <dd>{reg.time}</dd>
                  </div>
                  <div>
                    <dt>Venue</dt>
                    <dd>{reg.venue}</dd>
                  </div>
                  <div>
                    <dt>Registered On</dt>
                    <dd>{formatDateTime(reg.createdAt)}</dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>

          <div className={`alert ${sent ? 'alert-success' : manual ? 'alert-info' : 'alert-warn'}`} role="status" style={{ marginTop: 16 }}>
            {manual ? (
              <>
                <strong>Registration saved — confirmation ready to send on WhatsApp.</strong> Tap the button below to open
                WhatsApp with your confirmation message for {reg.phone} pre-filled. Press send, then keep your token number
                for the camp.
                {notification.link && (
                  <div style={{ marginTop: 10 }}>
                    <a className="btn btn-gold btn-sm" href={notification.link} target="_blank" rel="noreferrer">
                      Send confirmation on WhatsApp
                    </a>
                  </div>
                )}
              </>
            ) : sent ? (
              <>
                <strong>Confirmation message sent.</strong> An automated {channelLabel} confirmation with your token,
                timeslot, specialty and venue has been dispatched to {reg.phone}.
              </>
            ) : notification ? (
              <>
                <strong>Registration saved — confirmation message pending.</strong> The automated {channelLabel}{' '}
                confirmation to {reg.phone} could not be delivered right now
                {notification.error ? ` (${notification.error})` : ''}. It is recorded in the staff Notification Outbox.
                Please keep your token number.
              </>
            ) : (
              <>
                <strong>Registration saved.</strong> An automated SMS/WhatsApp confirmation will be dispatched to your
                phone number.
              </>
            )}
          </div>

          <div className="btn-row" style={{ justifyContent: 'center', marginTop: 18 }}>
            <Link className="btn btn-primary" to="/queue">
              View Live Queue Status
            </Link>
            <button type="button" className="btn btn-gold" onClick={() => window.print()}>
              Print Confirmation
            </button>
            <Link className="btn btn-outline" to="/register">
              Register Another Patient
            </Link>
          </div>
          <p className="small muted center" style={{ marginTop: 14, marginBottom: 0 }}>
            Please arrive at {reg.venue} at least 15 minutes before your selected timeslot ({reg.slotLabel}).
          </p>
        </div>
      </section>
    </PublicShell>
  );
}

/* ---------- Live event queue & status display ---------- */

export function LiveQueueGate() {
  const { data, loading, error, refresh } = usePolling(() => apiRequest('/api/public/state'), 15000);
  if (loading) return <LoadingBlock label="Loading live camp status…" />;
  if (error) return <PublicError error={error} onRetry={refresh} />;
  if (data.campCompleted) return <CampCompletedPage event={data.event} state={data} />;
  if (data.publicView !== 'queue') {
    return (
      <PublicShell event={data.event} state={data}>
        <InactiveNotice event={data.event} state={data} requested="Live Queue Display" />
      </PublicShell>
    );
  }
  return <LiveQueuePage event={data.event} state={data} />;
}

export function LiveQueuePage({ event: eventProp, state: stateProp }) {
  const { data: status, error, loading, refresh } = usePolling(() => apiRequest('/api/public/status'), 5000);
  const { data: boot } = usePolling(() => apiRequest('/api/public/bootstrap'), 0);
  const [search, setSearch] = useState('');
  const event = eventProp || boot?.event || FALLBACK_EVENT;
  const state = stateProp || boot?.state || null;

  if (state?.campCompleted) return <CampCompletedPage event={event} state={state} />;

  return (
    <LiveQueueStatusView
      event={event}
      state={state}
      status={status}
      error={error}
      loading={loading}
      refresh={refresh}
      search={search}
      setSearch={setSearch}
    />
  );
}

function LiveQueueStatusView({ event, state, status, error, loading, refresh, search, setSearch }) {
  const [staffToken, setStaffTokenState] = useState(() => getStaffToken());
  const [staffPrompt, setStaffPrompt] = useState(null);
  const [staffNotice, setStaffNotice] = useState(null);
  const rawQuery = search.trim();
  const publicPatients = Array.isArray(status?.patients) ? status.patients : [];
  const filteredPatients = filterQueuePatients(publicPatients, rawQuery);
  const activePatients = Array.isArray(status?.inProgressPatients)
    ? status.inProgressPatients
    : status?.currentlyServing
      ? [status.currentlyServing]
      : [];
  const completedPatients = Array.isArray(status?.completedPatients)
    ? status.completedPatients
    : publicPatients.filter((patient) => patient.status === 'completed');
  const waitingPatients = publicPatients.filter((patient) => patient.status === 'waiting');

  async function completeToken(target) {
    setStaffNotice(null);
    setStaffPrompt((current) => ({ target, passcode: current?.passcode || '', busy: true, error: '' }));
    try {
      const res = await apiRequest(
        `/api/staff/queue/tokens/${encodeURIComponent(target.token)}/complete`,
        { method: 'POST', staff: true },
      );
      const name = res.patient?.name ? ` — ${res.patient.name}` : '';
      setStaffPrompt(null);
      setStaffNotice({ type: 'success', text: `Token #${target.token}${name} marked Completed.` });
      await refresh();
    } catch (err) {
      if (err && err.status === 401) {
        clearStaffToken();
        setStaffTokenState('');
        setStaffPrompt({
          target,
          passcode: '',
          busy: false,
          error: 'Enter the staff passcode to mark this consultation complete.',
        });
        return;
      }
      setStaffPrompt({
        target,
        passcode: '',
        busy: false,
        error: (err && err.message) || 'Unable to mark patient completed.',
      });
    }
  }

  function requestComplete(target) {
    setStaffNotice(null);
    if (staffToken) {
      completeToken(target);
      return;
    }
    setStaffPrompt({ target, passcode: '', busy: false, error: '' });
  }

  async function submitStaffPasscode(event) {
    event.preventDefault();
    if (!staffPrompt || !staffPrompt.target) return;
    const passcode = staffPrompt.passcode.trim();
    if (!passcode) {
      setStaffPrompt((current) => ({ ...current, error: 'Enter the staff passcode.' }));
      return;
    }
    const target = staffPrompt.target;
    setStaffPrompt((current) => ({ ...current, busy: true, error: '' }));
    try {
      const session = await apiRequest('/api/staff/login', { method: 'POST', body: { passcode } });
      setStaffToken(session.token);
      setStaffTokenState(session.token);
      await completeToken(target);
    } catch (err) {
      if (err && err.status === 401) clearStaffToken();
      setStaffTokenState(getStaffToken());
      setStaffPrompt({
        target,
        passcode: '',
        busy: false,
        error: (err && err.message) || 'Staff sign in failed.',
      });
    }
  }

  function handleCompleteConfirm(event) {
    event.preventDefault();
    if (!staffPrompt || !staffPrompt.target || staffPrompt.busy) return;
    if (staffToken) {
      completeToken(staffPrompt.target);
      return;
    }
    submitStaffPasscode(event);
  }

  return (
    <PublicShell event={event} state={state}>
      <section className="section">
        <div className="container">
          <div className="section-head">
            <div>
              <span className="eyebrow">Live Camp Status</span>
              <h2>{event.title}</h2>
              <p>
                {event.date} · {event.time} · {event.venue}
              </p>
            </div>
            <button type="button" className="btn btn-outline btn-sm" onClick={refresh}>
              Refresh
            </button>
          </div>

          {loading && !status ? (
            <LoadingBlock label="Loading live queue…" />
          ) : error && !status ? (
            <PublicError error={error} onRetry={refresh} />
          ) : !status ? null : (
            <>
              <div className="stat-grid">
                <div className="stat">
                  <span className="stat-label">Total Registered</span>
                  <span className="stat-value">{status.total}</span>
                  <span className="stat-note">across all specialties</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Completed / Evaluated</span>
                  <span className="stat-value">{status.completed}</span>
                  <span className="stat-note">consultations finished</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Waiting</span>
                  <span className="stat-value">{status.waiting}</span>
                  <span className="stat-note">
                    {status.inProgress} in progress · {status.absent} absent
                  </span>
                </div>
                <div className="stat maroon">
                  <span className="stat-label">Consultation Progress</span>
                  <span className="stat-value">{status.progressPercent}%</span>
                  <span className="stat-note">completed out of registered</span>
                </div>
              </div>

              <div className="card queue-search-card">
                <div className="queue-search-head">
                  <div>
                    <h3>Find Patient Queue Status</h3>
                    <p className="small muted" style={{ marginBottom: 0 }}>
                      Search by token number or masked patient name to see the current queue status.
                    </p>
                  </div>
                </div>
                <div className="queue-search-row" role="search">
                  <input
                    id="live-queue-search"
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Token number or masked name (e.g. #12 or A___a)"
                    aria-label="Search live queue status"
                    autoComplete="off"
                    inputMode="search"
                  />
                  {search && (
                    <button type="button" className="btn btn-outline btn-sm queue-search-clear" onClick={() => setSearch('')}>
                      Clear
                    </button>
                  )}
                </div>
                {rawQuery && (
                  <div className="queue-search-results" role="status" aria-live="polite">
                    <div className="queue-search-summary">
                      <span className="badge badge-gold">
                        {filteredPatients.length} of {publicPatients.length} found
                      </span>
                    </div>
                    {filteredPatients.length === 0 ? (
                      <p className="small muted queue-search-empty">
                        No patient found for “{rawQuery}”. Check the token number or masked name and try again.
                      </p>
                    ) : (
                      <ul className="queue-search-list">
                        {filteredPatients.map((patient) => (
                          <li className="queue-search-item" key={`${patient.token}-${patient.maskedName}`}>
                            <span className="queue-search-token">#{patient.token}</span>
                            <div className="queue-search-patient">
                              <strong>{patient.maskedName}</strong>
                              <span className="small muted">{patient.specialtyLabel || '—'}</span>
                            </div>
                            <span className={`badge badge-${patient.status || 'waiting'}`}>
                              {QUEUE_STATUS_LABELS[patient.status] || patient.status || 'Waiting'}
                            </span>
                            {patient.status === 'waiting' && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm queue-quick-complete"
                                aria-label={`Mark Token #${patient.token} Completed`}
                                disabled={Boolean(staffPrompt?.busy)}
                                onClick={() => requestComplete(patient)}
                              >
                                Mark Completed
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {!rawQuery && publicPatients.length > 0 && (
                  <p className="small muted queue-search-hint">
                    Tip: use the token number from your registration confirmation, or the masked name shown on the queue display.
                  </p>
                )}
              </div>

              {staffNotice && (
                <div className={`alert ${staffNotice.type === 'error' ? 'alert-error' : 'alert-success'}`} role="status">
                  {staffNotice.text}
                </div>
              )}
              {staffPrompt?.target && (
                <form className="live-complete-prompt" onSubmit={handleCompleteConfirm}>
                  <div>
                    <strong>Mark Token #{staffPrompt.target.token} Completed?</strong>
                    <p className="small muted" style={{ margin: '2px 0 0' }}>
                      {staffToken
                        ? 'Confirm to finish this consultation and move the token to Completed.'
                        : 'Staff authentication is required to mark a consultation complete.'}
                    </p>
                  </div>
                  {!staffToken && (
                    <div className="field">
                      <label htmlFor="live-queue-staff-passcode">Staff Passcode</label>
                      <input
                        id="live-queue-staff-passcode"
                        type="password"
                        value={staffPrompt.passcode}
                        onChange={(event) =>
                          setStaffPrompt((current) => ({ ...current, passcode: event.target.value, error: '' }))
                        }
                        autoComplete="current-password"
                        placeholder="Enter staff passcode"
                        disabled={staffPrompt.busy}
                        autoFocus
                      />
                    </div>
                  )}
                  {staffPrompt.error && (
                    <div className="alert alert-error" role="alert">
                      {staffPrompt.error}
                    </div>
                  )}
                  <div className="row-actions">
                    <button type="submit" className="btn btn-primary btn-sm" disabled={staffPrompt.busy}>
                      {staffPrompt.busy ? 'Marking Completed…' : 'Confirm Mark Completed'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={staffPrompt.busy}
                      onClick={() => setStaffPrompt(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              <div className="card" style={{ marginBottom: 18 }}>
                <h3 style={{ marginBottom: 10 }}>
                  In Progress Tokens ({activePatients.length})
                </h3>
                {activePatients.length > 0 ? (
                  <div style={{ display: 'grid', gap: 12 }}>
                    {activePatients.map((active) => {
                      const activeName =
                        active.maskedName ||
                        publicPatients.find((patient) => patient.token === active.token)?.maskedName ||
                        '—';
                      return (
                        <div className="now-serving" key={`${active.token}-${active.calledAt || ''}`}>
                          <div className="token">Token {active.token}</div>
                          <div>
                            <div className="small muted">Patient Name</div>
                            <div className="name">{activeName}</div>
                            <div className="muted">
                              {active.specialtyLabel} · {active.doctor}
                            </div>
                          </div>
                          <div className="live-complete-action">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              aria-label={`Mark Token #${active.token} Completed`}
                              disabled={Boolean(staffPrompt?.busy)}
                              onClick={() => requestComplete(active)}
                            >
                              Mark Completed
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="muted" style={{ margin: 0 }}>
                    No consultation in progress right now. The next token will be called shortly.
                  </p>
                )}
                <div
                  className="progress"
                  style={{ marginTop: 16 }}
                  role="progressbar"
                  aria-label="Consultation progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={status.progressPercent}
                >
                  <span style={{ width: `${status.progressPercent}%` }} />
                </div>
              </div>

              {!rawQuery && (
                <div className="card live-tokens-card waiting-tokens-card" style={{ marginBottom: 18 }}>
                  <h3 style={{ marginBottom: 10 }}>
                    Waiting Tokens ({waitingPatients.length})
                  </h3>
                  {waitingPatients.length > 0 ? (
                    <div className="waiting-token-list" aria-label="Waiting tokens">
                      {waitingPatients.map((waiting) => (
                        <div className="waiting-token-row" key={`${waiting.token}-${waiting.maskedName}`}>
                          <span className="token-chip-number">Token {waiting.token}</span>
                          <span className="token-chip-name">{waiting.maskedName}</span>
                          <span className="small muted">{waiting.specialtyLabel || '—'}</span>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm waiting-complete-action"
                            aria-label={`Mark Token #${waiting.token} Completed`}
                            disabled={Boolean(staffPrompt?.busy)}
                            onClick={() => requestComplete(waiting)}
                          >
                            Mark Completed
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted" style={{ margin: 0 }}>
                      No waiting tokens right now.
                    </p>
                  )}
                </div>
              )}

              <div className="card live-tokens-card" style={{ marginBottom: 18 }}>
                <h3 style={{ marginBottom: 10 }}>
                  Completed Tokens ({completedPatients.length})
                </h3>
                {completedPatients.length > 0 ? (
                  <div className="token-chip-list" aria-label="Completed tokens">
                    {completedPatients.map((done) => (
                      <div className="token-chip" key={`${done.token}-${done.completedAt || ''}`}>
                        <span className="token-chip-number">Token {done.token}</span>
                        <span className="token-chip-name">{done.maskedName}</span>
                        <span className="small muted">{done.specialtyLabel || '—'}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted" style={{ margin: 0 }}>
                    No completed consultations yet.
                  </p>
                )}
              </div>

              <div className="specialty-cards">
                {status.specialties.map((sp) => {
                  const specActive = Array.isArray(sp.currentPatients)
                    ? sp.currentPatients
                    : sp.current
                      ? [sp.current]
                      : [];
                  return (
                  <article className="spec-card" key={sp.id}>
                    <div className="spec-head">
                      {sp.photo ? <img className="spec-photo" src={sp.photo} alt={sp.doctor} loading="lazy" /> : null}
                      <div>
                        <h3>{sp.short}</h3>
                        <p className="doctor">
                          {sp.doctor} · {sp.department}
                        </p>
                      </div>
                    </div>
                    <div className="spec-current">
                      <div className="muted small">
                        {specActive.length > 1 ? `Current Tokens (${specActive.length})` : 'Current Token'}
                      </div>
                      {specActive.length > 0 ? (
                        <div style={{ display: 'grid', gap: 8 }}>
                          {specActive.map((active) => (
                            <div key={`${active.token}-${active.calledAt || ''}`}>
                              <div className="token-number">Token {active.token}</div>
                              <div className="token-name">{active.maskedName}</div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <>
                          <div className="token-number" style={{ fontSize: 24, color: 'var(--muted)' }}>
                            —
                          </div>
                          <div className="muted small">No consultation in progress</div>
                        </>
                      )}
                    </div>
                    <div className="spec-metrics">
                      <div>
                        <span className="num">{sp.completed}</span>
                        <span className="lbl">Completed</span>
                      </div>
                      <div>
                        <span className="num">{sp.waiting}</span>
                        <span className="lbl">Waiting</span>
                      </div>
                      <div>
                        <span className="num">{sp.nextToken != null ? sp.nextToken : '—'}</span>
                        <span className="lbl">Up Next</span>
                      </div>
                    </div>
                  </article>
                  );
                })}
              </div>

              <p className="small muted" style={{ marginTop: 14, marginBottom: 0 }}>
                Patient names are masked for privacy (first and last letter shown) while token numbers are displayed
                openly. Search matches token numbers and these masked names only. This page auto-refreshes every 5
                seconds · Last updated {formatTime(status.generatedAt)}.
              </p>
            </>
          )}
        </div>
      </section>
    </PublicShell>
  );
}
