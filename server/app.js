import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  EVENT,
  SLOTS,
  SPECIALTIES,
  SOURCE_LABELS,
  STATUS_LABELS,
  PUBLIC_VIEWS,
  PUBLIC_VIEW_LABELS,
  MIN_CONCURRENT_IN_PROGRESS,
  MAX_CONCURRENT_IN_PROGRESS,
} from './constants.js';
import { flushPersistence, getState, listBackups, listRegistrations, save } from './store.js';
import {
  buildCoordinatorDashboard,
  buildPublicStatus,
  callNextForSpecialty,
  cancelRegistrationByPhoneToken,
  callSpecificPatient,
  deletePatient,
  findExistingByPhone,
  finishPatient,
  availableSpecialties,
  normalizeClosedSpecialties,
  normalizeMaxConcurrentInProgress,
  normalizeSpecialty,
  patientHasSpecialty,
  registrationPayload,
  registerPatient,
  slotAvailability,
  specializesIn,
  summarizeRegistration,
  totalCapacity,
  updateSlotCapacities,
  waitingPatientFor,
} from './domain.js';
import {
  applyDeliveryStatus,
  buildMessage,
  buildWhatsAppLink,
  dispatchNotification,
  markNotificationSent,
  notificationProvider,
  notificationTestRecipient,
  publicProviderStatus,
  setNotificationTestRecipient,
  retryNotification,
  retryPendingNotifications,
  sendTestNotification,
} from './notifications.js';
import { buildTemplateCsv, importCsv } from './csv.js';
import { buildRosterPdf, buildRosterXlsx, rosterRows } from './export.js';
import { buildQueuePdf, buildQueueXlsx } from './queue-export.js';
import { getWhatsAppSettings, normalizeWhatsAppNumber } from './whatsapp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const signingKey = crypto.randomBytes(32);

function staffPasscode() {
  return (process.env.STAFF_PASSCODE || 'njms2026').trim();
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function issueStaffToken() {
  const payload = Buffer.from(
    JSON.stringify({ role: 'staff', exp: Date.now() + SESSION_TTL_MS }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', signingKey).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyStaffToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', signingKey).update(payload).digest('base64url');
  if (!safeEqual(sig, expected)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.role === 'staff' && Number(data.exp) > Date.now();
  } catch {
    return false;
  }
}

function requireStaff(req, res, next) {
  if (!verifyStaffToken(req.get('x-staff-token'))) {
    return res.status(401).json({ error: 'Staff authentication required.' });
  }
  return next();
}

function campBootstrap(state) {
  const { slots, allSlotsFull } = slotAvailability(state);
  const provider = publicProviderStatus();
  const closedSpecialties = normalizeClosedSpecialties(state.closedSpecialties);
  const publicStatus = buildPublicStatus(state);
  const publicStats = {
    total: publicStatus.total,
    completed: publicStatus.completed,
    waiting: publicStatus.waiting,
    inProgress: publicStatus.inProgress,
    absent: publicStatus.absent,
    progressPercent: publicStatus.progressPercent,
    specialties: publicStatus.specialties.map((sp) => ({
      id: sp.id,
      short: sp.short,
      formLabel: sp.formLabel,
      registered: sp.registered,
      completed: sp.completed,
      waiting: sp.waiting,
      inProgress: sp.inProgress,
    })),
    generatedAt: publicStatus.generatedAt,
  };
  return {
    state: {
      publicView: state.publicView,
      registrationOpen: state.registrationOpen,
      campCompleted: Boolean(state.campCompleted),
      campStatus: state.campCompleted ? 'completed' : 'live',
      closedSpecialties: closedSpecialties.length ? closedSpecialties : null,
    },
    event: EVENT,
    slots,
    specialties: availableSpecialties(state),
    allSlotsFull,
    campCompleted: Boolean(state.campCompleted),
    stats: publicStats,
    totalCapacity: totalCapacity(state),
    notificationProvider: provider,
    whatsapp: {
      mode: provider.mode,
      configured: provider.configured,
      autoSend: provider.autoSend,
      sender: provider.senderNumber || '',
    },
  };
}

function staffOverview(state) {
  return {
    state: {
      publicView: state.publicView,
      registrationOpen: state.registrationOpen,
      campCompleted: Boolean(state.campCompleted),
      campStatus: state.campCompleted ? 'completed' : 'live',
      closedSpecialties: normalizeClosedSpecialties(state.closedSpecialties),
      maxConcurrentInProgress: normalizeMaxConcurrentInProgress(state.maxConcurrentInProgress),
      updatedAt: state.updatedAt,
    },
    publicViewLabels: PUBLIC_VIEW_LABELS,
    publicStatus: buildPublicStatus(state),
    specialties: SPECIALTIES,
    slots: slotAvailability(state).slots,
    totalCapacity: totalCapacity(state),
    patients: [...state.patients]
      .sort((a, b) => a.token - b.token)
      .map((p) => ({
        ...p,
        whatsAppConfirmLink: buildWhatsAppLink(p.phone, buildMessage(p, 'registration_confirmation')),
        whatsAppTurnLink: buildWhatsAppLink(p.phone, buildMessage(p, 'turn_called')),
      })),
    event: EVENT,
    notificationProvider: publicProviderStatus(),
    whatsapp: getWhatsAppSettings(state),
    sourceLabels: SOURCE_LABELS,
    statusLabels: STATUS_LABELS,
  };
}

function notificationPayload(notification) {
  return {
    id: notification.id,
    status: notification.status,
    channel: notification.channel,
    category: notification.category,
    error: notification.error,
    link: notification.link || null,
    body: notification.body || null,
    provider: notification.provider || null,
    providerSid: notification.providerSid || null,
  };
}

function twilioSignatureValid(req) {
  const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  if (!token) return false;
  const signature = req.get('x-twilio-signature');
  if (!signature) return false;
  const base = (process.env.PUBLIC_URL || process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const url = `${base}${req.originalUrl}`;
  const params = req.body || {};
  const data = url + Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('');
  const expected = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
  return safeEqual(signature, expected);
}

export function createApp() {
  const app = express();

  // Public live coordinator dashboard feed with aggregate counts and patient contact list.
  // Address and symptom details are deliberately excluded.
  app.get('/api/public/coordinator', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(buildCoordinatorDashboard(getState()));
  });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use('/api/twilio/status', express.urlencoded({ extended: false }));
  app.use('/api/staff/import', express.text({ type: ['text/csv', 'text/plain', 'application/csv'], limit: '2mb' }));
  app.use(express.json({ limit: '200kb' }));

  // Mutating requests wait for the durable database write before responding.
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const sendJson = res.json.bind(res);
    let flushed = false;
    res.json = (body) => {
      if (flushed) return res;
      flushed = true;
      flushPersistence()
        .then(() => {
          if (!res.headersSent) sendJson(body);
        })
        .catch((err) => {
          console.error('[api] unable to save data durably:', err.message);
          if (res.headersSent) {
            res.end();
            return;
          }
          res.status(503);
          sendJson({
            error: 'The data could not be saved to durable storage. Please try again.',
            code: 'storage_unavailable',
          });
        });
      return res;
    };
    next();
  });

  // ---------- health ----------
  app.get('/api/health', (req, res) => res.json({ ok: true, app: EVENT.appName }));

  // ---------- public ----------
  app.get('/api/public/state', (req, res) => {
    const state = getState();
    const publicViewLabel = PUBLIC_VIEW_LABELS[state.publicView];
    res.json({
      // Top-level fields are what the web client reads.
      publicView: state.publicView,
      registrationOpen: state.registrationOpen,
      campCompleted: Boolean(state.campCompleted),
      campStatus: state.campCompleted ? 'completed' : 'live',
      publicViewLabel,
      event: EVENT,
      // Nested envelope mirrors the same state for API consumers that expect a state object.
      state: {
        publicView: state.publicView,
        registrationOpen: state.registrationOpen,
        campCompleted: Boolean(state.campCompleted),
        campStatus: state.campCompleted ? 'completed' : 'live',
        publicViewLabel,
        updatedAt: state.updatedAt || null,
      },
    });
  });

  app.get('/api/public/bootstrap', (req, res) => {
    res.json(campBootstrap(getState()));
  });

  app.get('/api/public/status', (req, res) => {
    res.json(buildPublicStatus(getState()));
  });

  app.get('/api/public/lookup', (req, res) => {
    const state = getState();
    const existing = findExistingByPhone(state, req.query.phone);
    if (!existing) return res.json({ found: false });
    return res.json({ found: true, registration: summarizeRegistration(existing) });
  });

  app.post('/api/public/registrations', async (req, res) => {
    const state = getState();
    const result = registerPatient(state, req.body || {}, { source: 'online' });
    if (!result.ok) {
      return res.status(result.status).json({
        error: result.error,
        code: result.code,
        errors: result.errors || [],
        errorsByField: result.errorsByField || {},
        existing: result.existing || null,
        allSlotsFull: result.allSlotsFull || false,
      });
    }
    const notification = await dispatchNotification(result.patient, 'registration_confirmation');
    return res.status(201).json({
      registration: registrationPayload(result.patient),
      notification: notificationPayload(notification),
    });
  });

  // Self-service delete: registered patients can remove their own entry with phone + token.
  app.post('/api/public/cancel', (req, res) => {
    const state = getState();
    const result = cancelRegistrationByPhoneToken(state, req.body || {});
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, code: result.code });
    }
    return res.json({
      deleted: registrationPayload(result.patient),
      publicStatus: buildPublicStatus(state),
    });
  });

  // ---------- staff auth ----------
  app.post('/api/staff/login', (req, res) => {
    const passcode = String((req.body || {}).passcode || '');
    if (!safeEqual(passcode, staffPasscode())) {
      return res.status(401).json({ error: 'Incorrect staff passcode.' });
    }
    return res.json({ token: issueStaffToken(), expiresInMs: SESSION_TTL_MS });
  });

  app.get('/api/staff/session', requireStaff, (req, res) => res.json({ authenticated: true }));

  // ---------- staff consoles ----------
  app.get('/api/staff/overview', requireStaff, (req, res) => {
    res.json(staffOverview(getState()));
  });

  app.get('/api/staff/backup', requireStaff, (req, res) => {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="njms-camp-backup-${stamp}.json"`);
    return res.send(JSON.stringify(getState(), null, 2));
  });

  app.get('/api/staff/backups', requireStaff, async (req, res) => {
    try {
      const requested = Number.parseInt(req.query.limit, 10);
      const limit = Number.isFinite(requested) ? requested : 20;
      const backups = await listBackups(limit);
      return res.json({ backups });
    } catch (err) {
      console.error('[api] unable to read backup history:', err.message);
      return res.status(503).json({ error: 'Unable to read backup history.' });
    }
  });

  app.get('/api/staff/registrations', requireStaff, async (req, res) => {
    try {
      const requested = Number.parseInt(req.query.limit, 10);
      const limit = Number.isFinite(requested) ? requested : 500;
      const registrations = await listRegistrations(limit);
      return res.json({ registrations, count: registrations.length });
    } catch (err) {
      console.error('[api] unable to read registration table:', err.message);
      return res.status(503).json({ error: 'Unable to read registration table.' });
    }
  });

  app.put('/api/staff/capacity', requireStaff, (req, res) => {
    const state = getState();
    const body = req.body || {};
    const capacities = body.capacities && typeof body.capacities === 'object' ? body.capacities : body;
    const result = updateSlotCapacities(state, capacities);
    if (!result.ok) {
      return res.status(400).json({ error: result.errors[0], errors: result.errors });
    }
    return res.json(staffOverview(state));
  });

  app.put('/api/staff/whatsapp', requireStaff, (req, res) => {
    const state = getState();
    const body = req.body || {};
    const normalized = normalizeWhatsAppNumber(body.number);
    if (!normalized.ok) return res.status(400).json({ error: normalized.error });
    const current = getWhatsAppSettings(state);
    const nextNumber = normalized.number === undefined ? current.number : normalized.number;
    const nextAutoSend = body.autoSend === undefined ? current.autoSend : Boolean(body.autoSend);
    state.whatsapp = { number: nextNumber, autoSend: nextAutoSend, testRecipient: current.testRecipient };
    save();
    return res.json({
      whatsapp: getWhatsAppSettings(state),
      notificationProvider: publicProviderStatus(),
      overview: staffOverview(state),
    });
  });

  app.put('/api/staff/state', requireStaff, (req, res) => {
    const state = getState();
    const body = req.body || {};
    const wasCampCompleted = Boolean(state.campCompleted);
    if (body.publicView !== undefined) {
      if (!PUBLIC_VIEWS.includes(body.publicView)) {
        return res.status(400).json({ error: `publicView must be one of: ${PUBLIC_VIEWS.join(', ')}` });
      }
      state.publicView = body.publicView;
    }
    if (body.registrationOpen !== undefined) {
      if (typeof body.registrationOpen !== 'boolean') {
        return res.status(400).json({ error: 'registrationOpen must be true or false.' });
      }
      state.registrationOpen = body.registrationOpen;
    }
    if (body.campCompleted !== undefined) {
      if (typeof body.campCompleted !== 'boolean') {
        return res.status(400).json({ error: 'campCompleted must be true or false.' });
      }
      state.campCompleted = body.campCompleted;
      if (body.campCompleted) {
        state.registrationOpen = false;
        state.publicView = 'closed';
      } else if (wasCampCompleted && state.publicView === 'closed' && body.publicView === undefined) {
        state.publicView = 'registration';
      }
    }
    if (body.maxConcurrentInProgress !== undefined) {
      const raw = body.maxConcurrentInProgress;
      const value = typeof raw === 'string' && raw.trim() === '' ? NaN : Number(raw);
      if (
        !Number.isInteger(value) ||
        value < MIN_CONCURRENT_IN_PROGRESS ||
        value > MAX_CONCURRENT_IN_PROGRESS
      ) {
        return res.status(400).json({
          error: `maxConcurrentInProgress must be a whole number between ${MIN_CONCURRENT_IN_PROGRESS} and ${MAX_CONCURRENT_IN_PROGRESS}.`,
        });
      }
      state.maxConcurrentInProgress = value;
    }
    if (body.closedSpecialties !== undefined) {
      if (!Array.isArray(body.closedSpecialties)) {
        return res.status(400).json({ error: 'closedSpecialties must be an array of department ids.' });
      }
      const requested = body.closedSpecialties.map((id) => normalizeSpecialty(id));
      const invalid = requested.filter((id) => !SPECIALTIES.some((item) => item.id === id));
      if (invalid.length) {
        return res.status(400).json({
          error: `closedSpecialties contains unknown department id(s): ${invalid.join(', ')}.`,
        });
      }
      state.closedSpecialties = normalizeClosedSpecialties(requested);
    }
    save();
    return res.json(staffOverview(state));
  });

  function getQueuePatients(state, rawSpecialty) {
    const specialty = rawSpecialty && rawSpecialty !== 'all' ? normalizeSpecialty(rawSpecialty) : null;
    const patients = state.patients
      .filter((p) => !specialty || specializesIn(p, specialty))
      .sort((a, b) => a.token - b.token);
    return { specialty, patients };
  }

  app.get('/api/staff/queue', requireStaff, (req, res) => {
    const state = getState();
    const { patients } = getQueuePatients(state, req.query.specialty);
    res.json({ patients, publicStatus: buildPublicStatus(state) });
  });

  app.get('/api/staff/queue/export', requireStaff, (req, res) => {
    const state = getState();
    const format = String(req.query.format || 'pdf').toLowerCase();
    if (!['pdf', 'xlsx', 'excel'].includes(format)) {
      return res.status(400).json({ error: 'Export format must be pdf or xlsx.' });
    }
    const { specialty, patients } = getQueuePatients(state, req.query.specialty);
    const specialtyInfo = specialty ? SPECIALTIES.find((item) => item.id === specialty) : null;
    const filterLabel = specialtyInfo ? `${specialtyInfo.short} (${specialtyInfo.doctor})` : 'All specialties';
    const now = new Date();
    const datePart = now.toISOString().slice(0, 10);
    const filterPart = specialty || 'all';
    if (format === 'pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="njms-patient-queue-${filterPart}-${datePart}.pdf"`,
      );
      return res.send(buildQueuePdf(patients, { filterLabel, generatedAt: now }));
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="njms-patient-queue-${filterPart}-${datePart}.xlsx"`,
    );
    return res.send(buildQueueXlsx(patients));
  });

  app.post('/api/staff/queue/next', requireStaff, async (req, res) => {
    const state = getState();
    const result = callNextForSpecialty(state, (req.body || {}).specialty);
    if (!result.ok) return res.status(result.status).json({ error: result.error, code: result.code, activeToken: result.activeToken });
    const called = await dispatchNotification(result.patient, 'turn_called');
    let approaching = null;
    if (result.following) {
      approaching = await dispatchNotification(result.following, 'turn_approaching');
    }
    return res.json({
      patient: result.patient,
      following: result.following || null,
      notifications: [called, approaching].filter(Boolean),
    });
  });

  app.post('/api/staff/patients/:id/call', requireStaff, async (req, res) => {
    const state = getState();
    const result = callSpecificPatient(state, req.params.id, { ignoreExisting: Boolean((req.body || {}).ignoreExisting) });
    if (!result.ok) return res.status(result.status).json({ error: result.error, code: result.code, activeToken: result.activeToken });
    const called = await dispatchNotification(result.patient, 'turn_called');
    let approaching = null;
    if (result.following) approaching = await dispatchNotification(result.following, 'turn_approaching');
    return res.json({ patient: result.patient, following: result.following || null, notifications: [called, approaching].filter(Boolean) });
  });

  app.post('/api/staff/queue/tokens/:token/complete', requireStaff, (req, res) => {
    const state = getState();
    const tokenNumber = Number(req.params.token);
    if (!Number.isInteger(tokenNumber) || tokenNumber < 1) {
      return res.status(400).json({ error: 'Enter a valid token number.' });
    }
    const patient = state.patients.find((item) => item.token === tokenNumber);
    if (!patient) {
      return res.status(404).json({ error: `No patient found for Token #${tokenNumber}.` });
    }
    const result = finishPatient(state, patient.id, 'completed', { allowWaiting: true });
    if (!result.ok) return res.status(result.status).json({ error: result.error, code: result.code });
    return res.json({ patient: result.patient, publicStatus: buildPublicStatus(state) });
  });

  app.post('/api/staff/patients/:id/complete', requireStaff, (req, res) => {
    const result = finishPatient(getState(), req.params.id, 'completed', { allowWaiting: true });
    if (!result.ok) return res.status(result.status).json({ error: result.error, code: result.code });
    return res.json({ patient: result.patient, publicStatus: buildPublicStatus(getState()) });
  });

  app.post('/api/staff/patients/:id/absent', requireStaff, (req, res) => {
    const result = finishPatient(getState(), req.params.id, 'absent');
    if (!result.ok) return res.status(result.status).json({ error: result.error, code: result.code });
    return res.json({ patient: result.patient, publicStatus: buildPublicStatus(getState()) });
  });

  app.post('/api/staff/patients/:id/recall', requireStaff, async (req, res) => {
    const state = getState();
    const patient = state.patients.find((p) => p.id === req.params.id);
    if (!patient) return res.status(404).json({ error: 'Patient record not found.' });
    const record = await dispatchNotification(patient, 'turn_called');
    return res.json({ notification: record });
  });

  app.delete('/api/staff/patients/:id', requireStaff, (req, res) => {
    const state = getState();
    const result = deletePatient(state, req.params.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error, code: result.code });
    return res.json({
      deleted: result.patient,
      publicStatus: result.publicStatus,
      overview: staffOverview(state),
    });
  });

  app.get('/api/staff/export', requireStaff, (req, res) => {
    const state = getState();
    const format = String(req.query.format || 'xlsx').toLowerCase();
    const specialty = req.query.specialty && req.query.specialty !== 'all' ? normalizeSpecialty(req.query.specialty) : null;
    const options = specialty ? { specialty } : {};
    const stamp = new Date().toISOString().slice(0, 10);
    const suffix = specialty ? `-${specialty}` : '';
    if (format === 'pdf') {
      const buffer = buildRosterPdf(state, options);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="njms-health-camp-patients${suffix}-${stamp}.pdf"`);
      res.setHeader('X-Exported-Rows', String(rosterRows(state, options).length));
      return res.send(buffer);
    }
    if (format === 'xlsx' || format === 'excel') {
      const buffer = buildRosterXlsx(state, options);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="njms-health-camp-patients${suffix}-${stamp}.xlsx"`);
      res.setHeader('X-Exported-Rows', String(rosterRows(state, options).length));
      return res.send(buffer);
    }
    return res.status(400).json({ error: 'format must be pdf or xlsx.' });
  });

  app.post('/api/staff/walkin', requireStaff, async (req, res) => {
    const state = getState();
    const result = registerPatient(state, req.body || {}, {
      source: 'walkin',
      allowOverflow: Boolean((req.body || {}).allowOverflow),
    });
    if (!result.ok) {
      return res.status(result.status).json({
        error: result.error,
        code: result.code,
        errors: result.errors || [],
        errorsByField: result.errorsByField || {},
        existing: result.existing || null,
      });
    }
    const notification = await dispatchNotification(result.patient, 'registration_confirmation');
    return res.status(201).json({
      registration: registrationPayload(result.patient),
      notification: notificationPayload(notification),
      overview: staffOverview(state),
    });
  });

  app.get('/api/staff/csv-template', requireStaff, (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="njms-health-camp-offline-registration-template.csv"');
    res.send(buildTemplateCsv());
  });

  app.post('/api/staff/import', requireStaff, async (req, res) => {
    const state = getState();
    let csvText = '';
    let sendNotifications = false;
    if (typeof req.body === 'string') {
      csvText = req.body;
      sendNotifications = req.query.sendNotifications === 'true';
    } else {
      csvText = String((req.body || {}).csv || '');
      sendNotifications = Boolean((req.body || {}).sendNotifications);
    }
    const result = importCsv(state, csvText);
    if (!result.ok) {
      return res.status(400).json({ error: result.error, headers: result.headers || null });
    }
    if (sendNotifications) {
      for (const patient of result.importedPatients) {
        await dispatchNotification(patient, 'registration_confirmation');
      }
    }
    const payload = {
      total: result.total,
      imported: result.imported,
      rejected: result.rejected,
      errors: result.errors,
      slots: result.slots.slots,
      notificationsSent: sendNotifications ? result.imported : 0,
      overview: staffOverview(state),
    };
    return res.json(payload);
  });

  app.get('/api/staff/outbox', requireStaff, (req, res) => {
    const state = getState();
    res.json({
      outbox: state.outbox,
      provider: publicProviderStatus(),
      testRecipient: notificationTestRecipient(),
      testRecipientSaved: getWhatsAppSettings(state).testRecipient,
    });
  });

  app.put('/api/staff/notifications/test-recipient', requireStaff, (req, res) => {
    const result = setNotificationTestRecipient(req.body && req.body.recipient);
    if (!result.ok) return res.status(400).json({ error: result.error });
    const state = getState();
    return res.json({
      testRecipient: result.testRecipient,
      testRecipientSaved: getWhatsAppSettings(state).testRecipient,
      provider: publicProviderStatus(),
    });
  });

  app.post('/api/staff/notifications/test', requireStaff, async (req, res) => {
    try {
      const requestedRecipient = req.body && req.body.recipient;
      const notification = await sendTestNotification(requestedRecipient);
      return res.json({
        notification,
        testRecipient: notification.to || notificationTestRecipient(),
        provider: publicProviderStatus(),
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'Unable to send test notification.' });
    }
  });

  app.post('/api/staff/outbox/retry-batch', requireStaff, async (req, res) => {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = rawIds
      .filter((id) => typeof id === 'string' && id.trim())
      .map((id) => id.trim());
    if (!ids.length) {
      return res.status(400).json({ error: 'Select at least one pending notification to retry.' });
    }
    if (ids.length > 50) {
      return res.status(400).json({ error: 'Retry at most 50 notifications at a time.' });
    }
    const result = await retryPendingNotifications(ids);
    const notifications = result.notifications;
    return res.json({
      notifications,
      processed: notifications.length,
      sent: notifications.filter((n) => n.status === 'sent' || n.status === 'delivered').length,
      failed: notifications.filter((n) => n.status === 'failed').length,
      manual: notifications.filter((n) => n.status === 'manual').length,
      skipped: result.skipped,
      provider: publicProviderStatus(),
    });
  });

  app.post('/api/staff/outbox/:id/retry', requireStaff, async (req, res) => {
    const record = await retryNotification(req.params.id);
    if (!record) return res.status(404).json({ error: 'Notification record not found.' });
    return res.json({ notification: record });
  });

  app.post('/api/staff/outbox/:id/mark-sent', requireStaff, (req, res) => {
    const record = markNotificationSent(req.params.id);
    if (!record) return res.status(404).json({ error: 'Notification record not found.' });
    return res.json({ notification: record });
  });

  // ---------- Twilio delivery webhook ----------
  app.post('/api/twilio/status', (req, res) => {
    if (!process.env.TWILIO_AUTH_TOKEN) {
      return res.status(503).json({ error: 'Delivery status webhook is not configured.' });
    }
    if (!twilioSignatureValid(req)) {
      return res.status(403).json({ error: 'Invalid Twilio signature.' });
    }
    const body = req.body || {};
    const updated = applyDeliveryStatus({
      messageSid: body.MessageSid || body.SmsSid,
      messageStatus: body.MessageStatus || body.SmsStatus,
      errorMessage: body.ErrorMessage,
    });
    return res.json({ ok: true, updated: Boolean(updated) });
  });

  // ---------- static client ----------
  const distDir = path.resolve(__dirname, '..', 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  }
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
    const indexFile = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexFile)) {
      return res
        .status(503)
        .type('text/plain')
        .send('Client bundle is not built yet. Run "npm run build" first.');
    }
    return res.sendFile(indexFile);
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Malformed JSON body.' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body is too large.' });
    }
    console.error('[api] unexpected error:', err && err.message);
    return res.status(500).json({ error: 'Unexpected server error.' });
  });

  return app;
}
