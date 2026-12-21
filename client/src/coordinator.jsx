import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest, formatDateTime, formatTime, usePolling } from './api.js';
import { LoadingBlock } from './public.jsx';

const PUBLIC_VIEW_NAMES = {
  registration: 'Registration',
  queue: 'Live Queue',
  closed: 'Closed',
};

const SOURCE_LABELS = {
  online: 'Online',
  walkin: 'Walk-in / Staff',
  offline: 'Offline',
  other: 'Other',
};

const STATUS_LABELS = {
  waiting: 'Waiting',
  'in-progress': 'In Consultation',
  completed: 'Completed',
  absent: 'Absent',
};

const STATUS_BADGES = {
  waiting: 'badge-waiting',
  'in-progress': 'badge-gold',
  completed: 'badge-completed',
  absent: 'badge-absent',
};

function phoneParts(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  let local = digits;
  if (local.length === 12 && local.startsWith('91')) local = local.slice(2);
  else if (local.length === 11 && local.startsWith('0')) local = local.slice(1);
  if (/^[6-9]\d{9}$/.test(local)) {
    return {
      display: `+91 ${local.slice(0, 5)} ${local.slice(5)}`,
      tel: `+91${local}`,
    };
  }
  return { display: raw ? String(raw) : '—', tel: digits ? `+${digits}` : '' };
}

function normalizePhoneQuery(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

function pct(value, total) {
  if (!total) return 0;
  return Math.min(100, Math.round((Number(value) / Number(total)) * 100));
}

function DashboardChrome({ event, children }) {
  const organiser = event?.organiser?.name || 'Nagpur Jila Maheshwari Sabha';
  return (
    <div>
      <header className="site-header">
        <div className="container">
          <div className="emblem">
            <img src="/logo.jpeg?v=2" alt="Nagpur Jila Maheshwari Sabha emblem" />
          </div>
          <div className="brand-block">
            <p className="brand-title">{event?.title || 'NJMS Arogya Health Camp 2026'}</p>
            <p className="brand-sub">Coordinator Live Dashboard · {organiser}</p>
          </div>
          <nav className="header-links" aria-label="Coordinator navigation">
            <Link className="header-link" to="/">
              Portal
            </Link>
            <Link className="header-link" to="/staff">
              Staff Console
            </Link>
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="footer">
        <div className="container">
          <p>
            <strong>{event?.title || 'NJMS Arogya Health Camp 2026'}</strong> · Coordinator Live Dashboard
          </p>
          <p>Contains registration counts and patient contact details · Share only with authorized coordinators.</p>
        </div>
      </footer>
    </div>
  );
}

export default function CoordinatorDashboardPage() {
  const { data, error, loading, refresh } = usePolling(
    () => apiRequest('/api/public/coordinator'),
    5000,
  );
  const [copied, setCopied] = useState(false);
  const [search, setSearch] = useState('');
  const patientSliderRef = useRef(null);
  const [sliderEdges, setSliderEdges] = useState({ canPrev: false, canNext: false });
  const patientCount = Array.isArray(data?.patients) ? data.patients.length : 0;
  const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/coordinator` : '/coordinator';

  const syncSliderEdges = () => {
    const track = patientSliderRef.current;
    if (!track) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    setSliderEdges({
      canPrev: track.scrollLeft > 4,
      canNext: maxScroll > 4 && track.scrollLeft < maxScroll - 4,
    });
  };

  const scrollPatientSlider = (direction) => {
    const track = patientSliderRef.current;
    if (!track) return;
    const card = track.querySelector('.coord-patient-card');
    const amount = card ? card.getBoundingClientRect().width + 12 : Math.max(240, track.clientWidth * 0.8);
    track.scrollBy({ left: direction * amount, behavior: 'smooth' });
  };

  useEffect(() => {
    const track = patientSliderRef.current;
    if (!track) return undefined;
    track.scrollLeft = 0;
    const frame = requestAnimationFrame(syncSliderEdges);
    window.addEventListener('resize', syncSliderEdges);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', syncSliderEdges);
    };
  }, [search, patientCount]);

  const copyLink = async () => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        const area = document.createElement('textarea');
        area.value = shareUrl;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const copiedOk = document.execCommand && document.execCommand('copy');
        area.remove();
        if (!copiedOk) throw new Error('Clipboard unavailable');
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  if (loading && !data) {
    return (
      <DashboardChrome event={null}>
        <section className="section">
          <div className="container" style={{ maxWidth: 820 }}>
            <LoadingBlock label="Loading live coordinator dashboard…" />
          </div>
        </section>
      </DashboardChrome>
    );
  }

  if (error && !data) {
    return (
      <DashboardChrome event={null}>
        <section className="section">
          <div className="container" style={{ maxWidth: 820 }}>
            <div className="card">
              <span className="eyebrow">Coordinator Dashboard</span>
              <h2>Unable to load live coordinator dashboard</h2>
              <p className="muted">{error?.message || 'Please try again in a moment.'}</p>
              <button type="button" className="btn btn-outline" onClick={() => refresh()}>
                Retry
              </button>
            </div>
          </div>
        </section>
      </DashboardChrome>
    );
  }

  const { event, state, summary, slots, specialties, generatedAt } = data;
  const sourceEntries = Object.entries(summary.sourceCounts || {}).filter(([, count]) => count > 0);
  const patientList = Array.isArray(data.patients) ? data.patients : [];
  const rawQuery = search.trim();
  const query = rawQuery.toLowerCase();
  const phoneQuery = normalizePhoneQuery(rawQuery);
  const isPhoneQuery = phoneQuery.length > 0 && /^[+\d\s()-]+$/.test(rawQuery);
  const filteredPatients = patientList.filter((patient) => {
    if (!query) return true;
    const name = String(patient.name || '').toLowerCase();
    const token = String(patient.token ?? '').toLowerCase();
    const specialty = String(patient.specialtyLabel || '').toLowerCase();
    const slot = String(patient.slotLabel || '').toLowerCase();
    const phone = String(patient.phone || '').replace(/\D/g, '');
    const tokenMatch = query === token || query === `#${token}`;
    return (
      name.includes(query) ||
      specialty.includes(query) ||
      slot.includes(query) ||
      tokenMatch ||
      (isPhoneQuery && phone.includes(phoneQuery))
    );
  });

  return (
    <DashboardChrome event={event}>
      <section className="section coordinator-section" aria-labelledby="coordinator-title">
        <div className="container">
          <div className="card coordinator-intro">
            <div className="coordinator-intro-top">
              <div>
                <span className="eyebrow">Coordinator Live Dashboard</span>
                <h2 id="coordinator-title">{event.title}</h2>
                <p className="muted">
                  Live registration numbers and contact details for coordinators. Data refreshes automatically every
                  5 seconds. Share this page only with authorized coordinators.
                </p>
              </div>
              <div className="coordinator-live-box">
                <span className="live-pill" role="status">
                  <span className="live-dot" aria-hidden="true" /> LIVE
                </span>
                <span className="coordinator-updated">Last updated: {formatTime(generatedAt)}</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => refresh()}>
                  Refresh now
                </button>
              </div>
            </div>

            <div className="coordinator-badges">
              <span className={`badge ${state.registrationOpen ? 'badge-completed' : 'badge-absent'}`}>
                {state.registrationOpen ? 'Registration Open' : 'Registration Closed'}
              </span>
              <span className="badge badge-gold">
                Public portal: {PUBLIC_VIEW_NAMES[state.publicView] || state.publicView || '—'}
              </span>
              <span className="badge badge-waiting">{summary.slotsFullCount} of {slots.length} slots full</span>
            </div>

            <div className="coordinator-link-row">
              <code>{shareUrl}</code>
              <button type="button" className="btn btn-gold btn-sm" onClick={copyLink}>
                {copied ? 'Link copied!' : 'Copy dashboard link'}
              </button>
            </div>
          </div>

          {error && (
            <div className="alert alert-warn" role="alert">
              <strong>Live refresh interrupted.</strong> Showing the last loaded counts.{' '}
              <button type="button" className="btn btn-outline btn-xs" onClick={() => refresh()}>
                Retry refresh
              </button>
            </div>
          )}

          <div className="coordinator-total-grid">
            <div className="coordinator-total-card">
              <span className="coordinator-total-label">Total Registrations</span>
              <strong className="coordinator-total-number">{summary.total}</strong>
              <span className="coordinator-total-sub">
                {summary.occupied} of {summary.totalCapacity} slot seats used · {summary.remainingSeats} seats remaining
              </span>
              <div className="coord-progress" aria-hidden="true">
                <span style={{ width: `${summary.seatsFilledPercent}%` }} />
              </div>
              <span className="coordinator-total-foot">
                {summary.lastRegisteredAt
                  ? `Last registration: ${formatDateTime(summary.lastRegisteredAt)}`
                  : 'No registrations yet'}
              </span>
            </div>

            <div className="coordinator-mini-grid">
              <div className="coordinator-stat">
                <span className="coordinator-stat-label">Waiting</span>
                <strong>{summary.waiting}</strong>
              </div>
              <div className="coordinator-stat">
                <span className="coordinator-stat-label">In Consultation</span>
                <strong>{summary.inProgress}</strong>
              </div>
              <div className="coordinator-stat">
                <span className="coordinator-stat-label">Completed</span>
                <strong>{summary.completed}</strong>
              </div>
              <div className="coordinator-stat">
                <span className="coordinator-stat-label">Absent</span>
                <strong>{summary.absent}</strong>
              </div>
            </div>
          </div>

          <div className="card coordinator-block">
            <div className="coord-section-head">
              <div>
                <h3>Registered Patients</h3>
                <p className="muted">
                  Name and contact number for every registered patient. Search by name, phone number or token.
                </p>
              </div>
              <span className="badge badge-gold">
                {filteredPatients.length} of {patientList.length} shown
              </span>
            </div>
            <div className="coord-search-row" role="search">
              <input
                id="coordinator-patient-search"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name, phone or token"
                aria-label="Search registered patients"
                autoComplete="off"
                inputMode="search"
              />
              {search && (
                <button type="button" className="btn btn-outline btn-sm coord-clear-btn" onClick={() => setSearch('')}>
                  Clear
                </button>
              )}
            </div>
            {patientList.length === 0 ? (
              <p className="coord-patient-empty muted">No registrations yet.</p>
            ) : filteredPatients.length === 0 ? (
              <p className="coord-patient-empty muted" role="status">
                No registered patients match {rawQuery}.
              </p>
            ) : (
              <div
                className="coord-patient-slider"
                role="region"
                aria-roledescription="carousel"
                aria-label="Registered patients slider"
              >
                <button
                  type="button"
                  className="coord-slider-btn"
                  onClick={() => scrollPatientSlider(-1)}
                  disabled={!sliderEdges.canPrev}
                  aria-label="Previous registered patients"
                >
                  ‹
                </button>
                <div
                  className="coord-patient-viewport"
                  ref={patientSliderRef}
                  onScroll={syncSliderEdges}
                  tabIndex={0}
                  aria-label="Swipe or use the arrows to browse registered patients"
                >
                  <ul className="coord-patient-list">
                    {filteredPatients.map((patient) => {
                  const phone = phoneParts(patient.phone);
                  const status = patient.status || 'waiting';
                  return (
                    <li className="coord-patient-card" key={patient.id || patient.token}>
                      <span className="coord-patient-token">#{patient.token}</span>
                      <div className="coord-patient-main">
                        <strong className="coord-patient-name">{patient.name || '—'}</strong>
                        <span className="coord-patient-meta">
                          {[patient.slotLabel, patient.specialtyLabel].filter(Boolean).join(' · ') || '—'}
                        </span>
                      </div>
                      <div className="coord-patient-contact">
                        <span className={`badge ${STATUS_BADGES[status] || 'badge-waiting'}`}>
                          {STATUS_LABELS[status] || status}
                        </span>
                        <a
                          className="coord-patient-phone"
                          href={phone.tel ? `tel:${phone.tel}` : undefined}
                        >
                          {phone.display}
                        </a>
                      </div>
                    </li>
                  );
                })}
                  </ul>
                </div>
                <button
                  type="button"
                  className="coord-slider-btn"
                  onClick={() => scrollPatientSlider(1)}
                  disabled={!sliderEdges.canNext}
                  aria-label="Next registered patients"
                >
                  ›
                </button>
              </div>
            )}
          </div>

          <div className="card coordinator-block">
            <div className="coord-section-head">
              <div>
                <h3>Slot-wise Registrations</h3>
                <p className="muted">Registration count against available capacity in each time slot.</p>
              </div>
            </div>
            <div className="coord-slot-grid">
              {slots.map((slot) => {
                const filled = pct(slot.taken, slot.capacity);
                return (
                  <div className={`coord-slot-card ${slot.full ? 'full' : ''}`} key={slot.id}>
                    <div className="coord-slot-top">
                      <span className="coord-slot-index">Slot {slot.index}</span>
                      <span className={`badge ${slot.full ? 'badge-absent' : 'badge-completed'}`}>
                        {slot.full ? 'Full' : `${slot.remaining} left`}
                      </span>
                    </div>
                    <strong className="coord-slot-label">{slot.label}</strong>
                    <div className="coord-slot-count">
                      <strong>{slot.taken}</strong>
                      <span>/ {slot.capacity} registered</span>
                    </div>
                    <div className="coord-progress coord-progress-slot" aria-hidden="true">
                      <span style={{ width: `${filled}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card coordinator-block">
            <div className="coord-section-head">
              <div>
                <h3>Department-wise Registrations</h3>
                <p className="muted">
                  Patients selecting multiple departments are counted under each selected department.
                </p>
              </div>
            </div>
            <div className="coord-spec-grid">
              {specialties.map((specialty) => (
                <div className="coord-spec-card" key={specialty.id}>
                  <div className="coord-spec-top">
                    <div>
                      <strong>{specialty.short}</strong>
                      <span className="muted coord-spec-name">{specialty.formLabel}</span>
                    </div>
                    <span className="badge badge-gold">{specialty.registered} registered</span>
                  </div>
                  <div className="coord-spec-meta">
                    <span>
                      Waiting <strong>{specialty.waiting}</strong>
                    </span>
                    <span>
                      In consultation <strong>{specialty.inProgress}</strong>
                    </span>
                    <span>
                      Completed <strong>{specialty.completed}</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card coordinator-block">
            <div className="coord-section-head">
              <div>
                <h3>Registration Sources</h3>
                <p className="muted">How patients registered for the camp.</p>
              </div>
            </div>
            <div className="coord-source-grid">
              {sourceEntries.length === 0 && <span className="muted">No registrations yet.</span>}
              {sourceEntries.map(([key, count]) => (
                <div className="coord-source-card" key={key}>
                  <span className="coordinator-stat-label">{SOURCE_LABELS[key] || key}</span>
                  <strong>{count}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </DashboardChrome>
  );
}
