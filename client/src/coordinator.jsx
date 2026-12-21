import { useState } from 'react';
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
          <p>Live aggregate counts only · No patient personal details are displayed on this page.</p>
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
  const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/coordinator` : '/coordinator';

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
              <h2>Unable to load live registration counts</h2>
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
                  Live registration numbers for coordinators. Counts refresh automatically every 5 seconds and
                  never show patient names, phone numbers or other personal details.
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
