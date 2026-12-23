import crypto from 'node:crypto';
import { getState, save } from './store.js';
import { DEFAULT_CAMP_WHATSAPP_NUMBER, getWhatsAppSettings, normalizeWhatsAppNumber } from './whatsapp.js';
import { EVENT, SLOTS } from './constants.js';
import { patientSpecialtiesLabel, patientSpecialtiesDoctor } from './domain.js';

const AISENSY_ENDPOINT = 'https://backend.aisensy.com/campaign/t1/api/v2';

const AISENSY_DEFAULT_TEMPLATE_PARAMS = {
  registration_confirmation: '{name},{token},{date},{slot}',
  turn_approaching: '{firstName},{token},{specialty}',
  turn_called: '{firstName},{token},{specialty}',
};

const DEFAULT_NOTIFICATION_TEST_RECIPIENT = DEFAULT_CAMP_WHATSAPP_NUMBER;
const REGISTRATION_TEMPLATE_FIELDS = new Set(['name', 'firstName', 'token', 'date', 'slot']);

function hasUsableRegistrationTemplateParams(raw) {
  const text = String(raw || '').trim();
  if (!text) return false;
  let values;
  if (text.startsWith('[')) {
    try {
      values = JSON.parse(text);
    } catch {
      return false;
    }
  } else {
    values = text.split(',');
  }
  if (!Array.isArray(values)) return false;
  const names = values.map((value) => String(value).trim().replace(/^\{|\}$/g, ''));
  return (
    names.length === 4 &&
    new Set(names).size === 4 &&
    names.every((name) => REGISTRATION_TEMPLATE_FIELDS.has(name))
  );
}

export function notificationTestRecipient() {
  const saved = normalizeWhatsAppNumber(getWhatsAppSettings(getState()).testRecipient);
  if (saved.ok && saved.number) return saved.number;
  const configured = env('NOTIFICATION_TEST_RECIPIENT') || DEFAULT_NOTIFICATION_TEST_RECIPIENT;
  const normalized = normalizeWhatsAppNumber(configured);
  return normalized.ok && normalized.number ? normalized.number : DEFAULT_NOTIFICATION_TEST_RECIPIENT;
}

/** Saves or clears the staff-configured default test recipient. */
export function setNotificationTestRecipient(recipient) {
  const state = getState();
  const current = getWhatsAppSettings(state);
  const raw = String(recipient ?? '').trim();
  if (!raw) {
    state.whatsapp = { ...current, testRecipient: '' };
    save();
    return { ok: true, testRecipient: notificationTestRecipient() };
  }
  const normalized = normalizeWhatsAppNumber(raw);
  if (!normalized.ok || !normalized.number) {
    return { ok: false, error: normalized.error || 'Enter a valid test WhatsApp number.' };
  }
  state.whatsapp = { ...current, testRecipient: normalized.number };
  save();
  return { ok: true, testRecipient: normalized.number };
}

const REGISTRATION_MESSAGE_TEMPLATE = `प्रिय {{1}},

नागपुर जिला माहेश्वरी सभा आरोग्य हेल्थ कैंप के लिए पंजीकरण करने हेतु आपका धन्यवाद।

आपके पंजीकरण का विवरण निम्नानुसार है:

पंजीकरण क्रमांक: {{2}}
दिनांक: {{3}}
समय स्लॉट: {{4}}
स्थान: https://share.google/M9wrJBntiDWykITBZ

कैंप के सुचारू संचालन एवं प्रतीक्षा समय को कम करने के लिए आपसे अनुरोध है कि कृपया निर्धारित समय स्लॉट के अनुसार ही कैंप स्थल पर पहुंचें।

यदि आपको अपने समय स्लॉट में किसी प्रकार का परिवर्तन करना हो, तो कृपया नीचे दिए गए नंबर पर संपर्क करें:

वरुण गांधी – 9975768995

आपके सहयोग के लिए धन्यवाद।

सादर,
नागपुर जिला माहेश्वरी सभा`;

export const CATEGORY_LABELS = {
  registration_confirmation: 'Registration Confirmation',
  turn_approaching: 'Turn Approaching',
  turn_called: 'Turn Called',
};

export const STATUS_LABELS = {
  sent: 'Sent',
  delivered: 'Delivered',
  manual: 'Send via WhatsApp',
  failed: 'Failed',
};

function env(name) {
  return (process.env[name] || '').trim();
}

const PROVIDER_MODES = new Set(['auto', 'meta', 'aisensy', 'twilio', 'wa_link']);

function preferredProviderMode() {
  const raw = env('WHATSAPP_PROVIDER').toLowerCase();
  return PROVIDER_MODES.has(raw) ? raw : 'auto';
}

/**
 * Provider selection. Set WHATSAPP_PROVIDER=meta, aisensy, twilio, or wa_link to
 * choose explicitly; when unset/auto the priority order is:
 *  1. "meta"    — WhatsApp Cloud API (Meta's official WhatsApp Business API).
 *                 Enabled by setting WHATSAPP_CLOUD_TOKEN + WHATSAPP_PHONE_NUMBER_ID.
 *  2. "aisensy" — AiSensy WhatsApp API campaigns, used when AISENSY_API_KEY + AISENSY_CAMPAIGN_NAME are set.
 *  3. "twilio"  — Twilio SMS/WhatsApp (paid), used when Twilio credentials are present.
 *  4. "wa_link" — zero-cost mode (default). Every message gets a ready-made
 *                 https://wa.me/<number>?text=... link that staff can open on any phone
 *                 with WhatsApp (e.g. the camp's alternate number) and hit send.
 */
export function notificationProvider() {
  const waSettings = getWhatsAppSettings(getState());
  const backendNumber = waSettings.number;
  const autoSend = waSettings.autoSend;
  const metaToken = env('WHATSAPP_CLOUD_TOKEN');
  const metaPhoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  const sid = env('TWILIO_ACCOUNT_SID');
  const token = env('TWILIO_AUTH_TOKEN');
  const smsFrom = env('TWILIO_FROM_NUMBER');
  const envWhatsAppFrom = env('TWILIO_WHATSAPP_FROM');
  const envWhatsAppFromAddress = envWhatsAppFrom
    ? envWhatsAppFrom.startsWith('whatsapp:')
      ? envWhatsAppFrom
      : `whatsapp:${envWhatsAppFrom}`
    : '';
  // Explicit TWILIO_WHATSAPP_FROM takes priority (useful for Twilio sandbox numbers);
  // otherwise use the camp number configured in the backend. Meta uses the number
  // linked to WHATSAPP_PHONE_NUMBER_ID.
  const whatsappFrom =
    envWhatsAppFromAddress || (backendNumber ? `whatsapp:${backendNumber}` : '');
  const aiKey = env('AISENSY_API_KEY');
  const aiCampaign = env('AISENSY_CAMPAIGN_NAME');
  const aiRegistrationCampaign = env('AISENSY_REGISTRATION_CAMPAIGN_NAME') || aiCampaign;
  const aiApproachingCampaign = env('AISENSY_TURN_APPROACHING_CAMPAIGN_NAME') || aiCampaign;
  const aiCalledCampaign = env('AISENSY_TURN_CALLED_CAMPAIGN_NAME') || aiCampaign;
  const aiHasCampaign = Boolean(
    aiCampaign || aiRegistrationCampaign || aiApproachingCampaign || aiCalledCampaign,
  );
  const aiMissing = [];
  if (aiKey && !aiHasCampaign) aiMissing.push('AISENSY_CAMPAIGN_NAME');
  if (!aiKey && aiHasCampaign) aiMissing.push('AISENSY_API_KEY');

  const metaPartial = Boolean(metaToken || metaPhoneId);
  const aiPartial = Boolean(aiKey || aiHasCampaign);
  const twilioPartial = Boolean(sid || token || smsFrom || envWhatsAppFrom);
  const canMeta = Boolean(metaToken && metaPhoneId);
  const canAiSensy = Boolean(aiKey && aiHasCampaign);
  const canTwilio = Boolean(sid && token && (smsFrom || whatsappFrom));
  const providerPreference = preferredProviderMode();
  const selectedMode =
    providerPreference !== 'auto'
      ? providerPreference
      : canMeta
        ? 'meta'
        : canAiSensy
          ? 'aisensy'
          : canTwilio
            ? 'twilio'
            : 'wa_link';

  if (selectedMode === 'meta' && canMeta) {
    return {
      mode: 'meta',
      preferredMode: providerPreference,
      configured: true,
      manual: false,
      autoSend,
      channels: ['whatsapp'],
      missing: [],
      senderNumber: backendNumber,
      metaToken,
      metaPhoneId,
      templateLang: env('WHATSAPP_TEMPLATE_LANGUAGE') || 'en_US',
      templateNames: {
        registration_confirmation: env('WHATSAPP_CLOUD_REGISTRATION_TEMPLATE_NAME'),
        turn_approaching: env('WHATSAPP_CLOUD_TURN_APPROACHING_TEMPLATE_NAME'),
        turn_called: env('WHATSAPP_CLOUD_TURN_CALLED_TEMPLATE_NAME'),
      },
    };
  }

  if (selectedMode === 'aisensy' && canAiSensy) {
    const sharedTemplateParams = env('AISENSY_TEMPLATE_PARAMS');
    const registrationTemplateOverride = env('AISENSY_REGISTRATION_TEMPLATE_PARAMS');
    const campaignNames = {
      registration_confirmation: aiRegistrationCampaign,
      turn_approaching: aiApproachingCampaign,
      turn_called: aiCalledCampaign,
    };
    const templateParams = {
      registration_confirmation: hasUsableRegistrationTemplateParams(registrationTemplateOverride)
        ? registrationTemplateOverride
        : AISENSY_DEFAULT_TEMPLATE_PARAMS.registration_confirmation,
      turn_approaching:
        env('AISENSY_TURN_APPROACHING_TEMPLATE_PARAMS') ||
        sharedTemplateParams ||
        AISENSY_DEFAULT_TEMPLATE_PARAMS.turn_approaching,
      turn_called:
        env('AISENSY_TURN_CALLED_TEMPLATE_PARAMS') ||
        sharedTemplateParams ||
        AISENSY_DEFAULT_TEMPLATE_PARAMS.turn_called,
    };
    return {
      mode: 'aisensy',
      preferredMode: providerPreference,
      configured: true,
      manual: false,
      autoSend,
      channels: ['whatsapp'],
      missing: metaPartial ? ['WHATSAPP_CLOUD_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'].filter((k) => !env(k)) : [],
      senderNumber: backendNumber,
      apiKey: aiKey,
      campaignName: aiCampaign,
      campaignNames,
      templateParams,
      source: env('AISENSY_SOURCE') || EVENT.title,
    };
  }

  if (selectedMode === 'twilio' && canTwilio) {
    const channels = [];
    if (whatsappFrom) channels.push('whatsapp');
    if (smsFrom) channels.push('sms');
    return {
      mode: 'twilio',
      preferredMode: providerPreference,
      configured: true,
      manual: false,
      autoSend,
      channels,
      missing: [
        ...(metaPartial ? ['WHATSAPP_CLOUD_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'] : []),
        ...(aiPartial ? aiMissing : []),
      ].filter((k) => !env(k)),
      senderNumber: backendNumber,
      smsFrom,
      whatsappFrom,
      accountSid: sid,
      authToken: token,
    };
  }

  const missing = [];
  if (providerPreference === 'meta') {
    if (!metaToken) missing.push('WHATSAPP_CLOUD_TOKEN');
    if (!metaPhoneId) missing.push('WHATSAPP_PHONE_NUMBER_ID');
  } else if (providerPreference === 'aisensy') {
    missing.push(...aiMissing);
    if (!aiKey && !missing.includes('AISENSY_API_KEY')) missing.push('AISENSY_API_KEY');
    if (!aiHasCampaign && !missing.includes('AISENSY_CAMPAIGN_NAME')) {
      missing.push('AISENSY_CAMPAIGN_NAME');
    }
  } else if (providerPreference === 'twilio') {
    if (!sid) missing.push('TWILIO_ACCOUNT_SID');
    if (!token) missing.push('TWILIO_AUTH_TOKEN');
    if (!smsFrom && !whatsappFrom) missing.push('TWILIO_WHATSAPP_FROM');
  } else if (providerPreference === 'auto') {
    if (metaPartial) {
      if (!metaToken) missing.push('WHATSAPP_CLOUD_TOKEN');
      if (!metaPhoneId) missing.push('WHATSAPP_PHONE_NUMBER_ID');
    }
    if (aiPartial) {
      missing.push(...aiMissing);
    }
    if (twilioPartial) {
      if (!sid) missing.push('TWILIO_ACCOUNT_SID');
      if (!token) missing.push('TWILIO_AUTH_TOKEN');
      if (!smsFrom && !whatsappFrom) missing.push('TWILIO_FROM_NUMBER');
    }
  }
  return {
    mode: 'wa_link',
    preferredMode: providerPreference,
    configured: true,
    manual: true,
    autoSend,
    senderNumber: backendNumber,
    channels: ['whatsapp'],
    missing,
  };
}

export function publicProviderStatus() {
  const p = notificationProvider();
  const autoSend = p.autoSend !== false;
  const manual = Boolean(p.manual || !autoSend);
  const baseLabel =
    p.mode === 'meta'
      ? 'WhatsApp Cloud API (Meta)'
      : p.mode === 'aisensy'
        ? 'AiSensy WhatsApp API'
        : p.mode === 'twilio'
          ? 'Twilio SMS/WhatsApp'
          : 'Free WhatsApp link (wa.me)';
  let note;
  if (!autoSend) {
    note = 'Automatic WhatsApp sending is turned off in WhatsApp settings. Messages are saved as one-tap wa.me links instead.';
  } else if (p.mode === 'meta') {
    note = p.senderNumber
      ? `Registration confirmations are sent automatically through Meta WhatsApp Cloud API using the configured camp number ${p.senderNumber}.`
      : 'Registration confirmations are sent automatically through the Meta WhatsApp Business number linked to WHATSAPP_PHONE_NUMBER_ID. Add the camp WhatsApp number in WhatsApp settings so it is shown as the sender.';
  } else if (p.mode === 'aisensy') {
    note = p.senderNumber
      ? `Messages are sent automatically through AiSensy API campaigns using the configured camp number ${p.senderNumber}.`
      : 'Messages are sent automatically through AiSensy API campaigns. Add the camp WhatsApp number in WhatsApp settings so it is shown as the sender.';
  } else if (p.mode === 'twilio') {
    note = p.senderNumber
      ? `Messages are sent automatically through Twilio from the configured WhatsApp number ${p.senderNumber}.`
      : 'Messages are sent automatically through Twilio.';
  } else if (p.preferredMode && p.preferredMode !== 'auto') {
    note = `WHATSAPP_PROVIDER=${p.preferredMode} was selected, but its setup is incomplete. Using one-tap wa.me links until the missing values are added in Settings.`;
  } else {
    note = p.senderNumber
      ? `No WhatsApp API provider is configured yet. Add Meta WhatsApp Cloud API, AiSensy, or Twilio credentials in Settings to send automatically from ${p.senderNumber}; until then every message gets a one-tap wa.me link.`
      : 'No WhatsApp API provider is configured. Every message gets a one-tap WhatsApp link — open it on any phone and send for free from your own WhatsApp.';
  }
  return {
    mode: p.mode,
    preferredMode: p.preferredMode || 'auto',
    configured: p.configured,
    manual,
    autoSend,
    senderNumber: p.senderNumber || '',
    channels: p.channels,
    missing: p.missing,
    requiredEnv:
      p.mode === 'meta'
        ? ['WHATSAPP_CLOUD_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']
        : p.mode === 'aisensy'
          ? [
              'AISENSY_API_KEY',
              p.campaignName ? 'AISENSY_CAMPAIGN_NAME' : 'AISENSY_REGISTRATION_CAMPAIGN_NAME',
            ]
          : p.mode === 'twilio'
            ? ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_FROM']
            : p.mode === 'wa_link' && p.missing.length
              ? p.missing
              : [],
    label: autoSend ? baseLabel : `${baseLabel} — auto-send off`,
    note,
  };
}

/** Builds an https://wa.me link that opens WhatsApp with the message pre-filled. */
export function buildWhatsAppLink(phone, message) {
  const digits = String(phone || '').replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

function messageSpecialties(patient) {
  const raw =
    Array.isArray(patient.specialties) && patient.specialties.length
      ? patient.specialties
      : [patient.specialty];
  const ids = [
    ...new Set(
      raw
        .map((value) => String(value || '').trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  return ids.map((id) => SPECIALTIES.find((item) => item.id === id)).filter(Boolean);
}

export function buildMessage(patient, category) {
  const slot = SLOTS.find((s) => s.id === patient.slotId);
  const specialtyName = patientSpecialtiesLabel(patient);
  const doctor = patientSpecialtiesDoctor(patient) || 'camp doctor';
  const slotLabel = slot ? slot.label : '';
  const fullName = String(patient.name || '').trim() || 'Patient';
  const first = fullName.split(/\s+/)[0] || fullName;

  if (category === 'registration_confirmation') {
    return REGISTRATION_MESSAGE_TEMPLATE.replace('{{1}}', () => fullName)
      .replace('{{2}}', () => String(patient.token ?? ''))
      .replace('{{3}}', () => EVENT.date || '')
      .replace('{{4}}', () => slotLabel);
  }
  if (category === 'turn_called') {
    return `Token #${patient.token}: ${first}, your turn has been called. Please report to the ${specialtyName} desk (${doctor}) now. ${EVENT.appName}`;
  }
  if (category === 'turn_approaching') {
    return `Token #${patient.token}: ${first}, you are next in line for ${specialtyName} (${doctor}). Please stay near the consultation desk. ${EVENT.appName}`;
  }
  return `${EVENT.appName}: update for token #${patient.token}.`;
}

async function sendViaTwilio({ provider, channel, to, body }) {
  const from = channel === 'whatsapp' ? provider.whatsappFrom : provider.smsFrom;
  const fromAddress = channel === 'whatsapp' && !from.startsWith('whatsapp:') ? `whatsapp:${from}` : from;
  const toAddress = channel === 'whatsapp' && !to.startsWith('whatsapp:') ? `whatsapp:${to}` : to;

  const params = new URLSearchParams({ To: toAddress, From: fromAddress, Body: body });
  const baseUrl = env('PUBLIC_URL') || env('APP_URL');
  if (baseUrl) params.set('StatusCallback', `${baseUrl.replace(/\/$/, '')}/api/twilio/status`);

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(provider.accountSid)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${provider.accountSid}:${provider.authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(8000),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Notification provider responded with ${res.status}`);
  }
  return data;
}

function metaTemplateParameters(record) {
  const fields = aisensyTemplateFields(record);
  if (record.category === 'registration_confirmation') {
    return [fields.name, fields.token, fields.dateLong, fields.slot];
  }
  if (record.category === 'turn_approaching' || record.category === 'turn_called') {
    return [fields.firstName, fields.token, fields.specialty];
  }
  return [];
}

/** WhatsApp Cloud API (Meta Graph API) — official alternative to AiSensy/Twilio. */
async function sendViaMeta({ provider, record }) {
  const digits = String(record.to || '').replace(/\D/g, '');
  const templateName = provider.templateNames && provider.templateNames[record.category];
  const payload = templateName
    ? {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: digits,
        type: 'template',
        template: {
          name: templateName,
          language: { code: provider.templateLang },
          components: [
            {
              type: 'body',
              parameters: metaTemplateParameters(record).map((value) => ({
                type: 'text',
                text: String(value ?? ''),
              })),
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: digits,
        type: 'text',
        text: { preview_url: false, body: record.body },
      };
  const res = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(provider.metaPhoneId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.metaToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data.error && data.error.message) || `WhatsApp Cloud API responded with ${res.status}`);
  }
  return { sid: (data.messages && data.messages[0] && data.messages[0].id) || null };
}

function aisensyTemplateFields(record) {
  const patientLike = {
    specialties:
      Array.isArray(record.specialties) && record.specialties.length
        ? record.specialties
        : record.specialty
          ? [record.specialty]
          : [],
  };
  const slot = SLOTS.find((entry) => entry.id === record.slotId);
  const specialtyLabel = patientSpecialtiesLabel(patientLike);
  const doctorLabel = patientSpecialtiesDoctor(patientLike);
  const name = String(record.patientName || '').trim() || 'Patient';
  return {
    name,
    firstName: name.split(/\s+/)[0] || name,
    token: record.token ?? '',
    slot: slot ? slot.label : '',
    slotId: record.slotId || '',
    specialty: specialtyLabel === '—' ? '' : specialtyLabel,
    doctor: doctorLabel === '—' ? '' : doctorLabel,
    event: EVENT.title,
    date: EVENT.date || '',
    dateLong: EVENT.date || '',
    time: EVENT.time || '',
    venue: EVENT.venue || '',
    phone: String(record.to || '').replace(/\D/g, ''),
    category: record.category || '',
    categoryLabel: CATEGORY_LABELS[record.category] || record.category || '',
    message: record.body || '',
  };
}

function expandAisensyTemplateParams(raw, fields) {
  const text = String(raw || '').trim();
  if (!text) return [];
  let values;
  if (text.startsWith('[')) {
    try {
      values = JSON.parse(text);
    } catch {
      values = text.split(',').map((value) => value.trim());
    }
  } else {
    values = text.split(',').map((value) => value.trim());
  }
  if (!Array.isArray(values)) return [];
  return values.map((value) =>
    String(value).replace(/\{(\w+)\}/g, (match, key) => (fields[key] === undefined || fields[key] === null ? '' : String(fields[key]))),
  );
}

function aiSensyResponseSummary(data, httpStatus) {
  const source = data && typeof data === 'object' ? data : {};
  const detail = source.data && typeof source.data === 'object' ? source.data : {};
  const pick = (value, max = 240) => {
    if (value === undefined || value === null) return null;
    const text = typeof value === 'string' ? value : String(value);
    return text ? text.slice(0, max) : null;
  };
  const submitted =
    source.submitted_message_id ||
    source.messageId ||
    source.id ||
    detail.messageId ||
    detail.id ||
    detail._id ||
    null;
  return {
    httpStatus,
    success: source.success === undefined ? null : String(source.success),
    submittedMessageId: pick(submitted),
    name: pick(source.name, 80),
    errorCode: source.errorCode === undefined || source.errorCode === null ? null : String(source.errorCode).slice(0, 40),
    message: pick(
      source.message ||
        source.errorMessage ||
        (typeof source.error === 'string' ? source.error : source.error?.message),
    ),
    aisTraceId: pick(source.aisTraceId, 120),
  };
}

async function sendViaAiSensy({ provider, record }) {
  const campaignName = provider.campaignNames[record.category] || provider.campaignName;
  if (!campaignName) {
    throw new Error(`No AiSensy campaign name is configured for ${record.category}`);
  }
  const destination = String(record.to || '').replace(/\D/g, '');
  if (!destination) {
    throw new Error('Missing recipient WhatsApp number');
  }
  const fields = aisensyTemplateFields(record);
  const templateParams = expandAisensyTemplateParams(provider.templateParams[record.category] || '[]', fields);
  const res = await fetch(AISENSY_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      apiKey: provider.apiKey,
      campaignName,
      destination,
      userName: fields.name,
      templateParams,
      source: provider.source || EVENT.title,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => ({}));
  const providerResponse = aiSensyResponseSummary(data, res.status);
  const successFlag = String(data.success ?? '').toLowerCase();
  if (
    !res.ok ||
    data.success === false ||
    successFlag === 'false' ||
    data.result === false ||
    data.status === 'error'
  ) {
    const message = data.message || data.error?.message || data.error;
    const error = new Error(
      typeof message === 'string' && message ? message : `AiSensy responded with ${res.status}`,
    );
    error.providerResponse = providerResponse;
    throw error;
  }
  const sid = providerResponse.submittedMessageId;
  return { sid, providerResponse };
}

async function deliver(provider, record) {
  if (provider.mode === 'meta') {
    const result = await sendViaMeta({ provider, record });
    return { sid: result.sid || null, providerResponse: null };
  }
  if (provider.mode === 'aisensy') {
    const result = await sendViaAiSensy({ provider, record });
    return { sid: result.sid || null, providerResponse: result.providerResponse || null };
  }
  if (provider.mode === 'twilio') {
    const result = await sendViaTwilio({ provider, channel: record.channel, to: record.to, body: record.body });
    return { sid: result.sid || null, providerResponse: null };
  }
  return { sid: null, providerResponse: null };
}

/**
 * Creates an outbox record for every message and attempts delivery.
 * Never throws: a provider failure is recorded on the outbox row and does not
 * block registration or queue flow.
 */
export async function dispatchNotification(patient, category, { body, to } = {}) {
  const state = getState();
  const provider = notificationProvider();
  const message = body || buildMessage(patient, category);
  const recipient = to || patient.phone;
  const channel = provider.channels[0] || 'whatsapp';
  const record = {
    id: crypto.randomUUID(),
    patientId: patient.id,
    token: patient.token,
    patientName: patient.name,
    slotId: patient.slotId || null,
    specialty: patient.specialty || null,
    specialties: Array.isArray(patient.specialties)
      ? patient.specialties
      : patient.specialty
        ? [patient.specialty]
        : [],
    to: recipient,
    channel,
    provider: provider.mode,
    category,
    categoryLabel: CATEGORY_LABELS[category] || category,
    body: message,
    link: buildWhatsAppLink(recipient, message),
    status: 'manual',
    error: null,
    providerSid: null,
    providerResponse: null,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };

  state.outbox.unshift(record);

  if (provider.manual || provider.autoSend === false) {
    // Zero-cost mode or auto-send disabled: staff open the wa.me link.
    record.status = 'manual';
    record.error = null;
    if (provider.autoSend === false) {
      record.error = 'Automatic WhatsApp sending is turned off in WhatsApp settings.';
    } else if (provider.missing.length) {
      record.error = `WhatsApp provider setup is incomplete (${provider.missing.join(', ')}). Using free wa.me links instead.`;
    }
  } else {
    record.attempts = 1;
    record.status = 'sent';
    record.providerResponse = null;
    try {
      const delivery = await deliver(provider, record);
      record.providerSid = delivery.sid || null;
      record.providerResponse = delivery.providerResponse || null;
      record.status = 'sent';
      record.error = null;
    } catch (err) {
      record.status = 'failed';
      record.error = err.message || 'Dispatch failed';
      record.providerResponse = err.providerResponse || null;
    }
  }
  save();
  return record;
}

/** Sends a sample registration confirmation to the configured staff test recipient or a custom WhatsApp number. */
export async function sendTestNotification(recipientOverride) {
  let recipient = notificationTestRecipient();
  const rawRecipient = String(recipientOverride || '').trim();
  if (rawRecipient) {
    const normalized = normalizeWhatsAppNumber(rawRecipient);
    if (!normalized.ok || !normalized.number) {
      const error = new Error(normalized.error || 'Enter a valid test WhatsApp number.');
      error.status = 400;
      throw error;
    }
    recipient = normalized.number;
  }
  const patient = {
    id: 'notification-test',
    token: 'TEST',
    name: 'Test Patient',
    slotId: SLOTS[0]?.id || 'S1',
    specialty: 'ent',
    specialties: ['ent'],
    phone: recipient,
  };
  return dispatchNotification(patient, 'registration_confirmation', { to: recipient });
}

export async function retryNotification(id) {
  const state = getState();
  const record = state.outbox.find((r) => r.id === id);
  if (!record) return null;
  const provider = notificationProvider();
  record.link = record.link || buildWhatsAppLink(record.to, record.body);
  record.provider = provider.mode;
  if (provider.manual || provider.autoSend === false) {
    record.attempts = (record.attempts || 0) + 1;
    record.status = 'manual';
    record.error =
      provider.autoSend === false
        ? 'Automatic WhatsApp sending is turned off in WhatsApp settings.'
        : provider.missing.length
          ? `WhatsApp provider setup is incomplete (${provider.missing.join(', ')}). Using free wa.me links instead.`
          : null;
  } else {
    record.attempts = (record.attempts || 0) + 1;
    record.providerResponse = null;
    try {
      const delivery = await deliver(provider, record);
      record.status = 'sent';
      record.providerSid = delivery.sid || record.providerSid;
      record.providerResponse = delivery.providerResponse || null;
      record.error = null;
    } catch (err) {
      record.status = 'failed';
      record.error = err.message || 'Dispatch failed';
      record.providerResponse = err.providerResponse || null;
    }
  }
  record.updatedAt = new Date().toISOString();
  save();
  return record;
}

/**
 * Retries a batch of explicitly selected failed/manual notifications once.
 * Sent and delivered rows are skipped so staff cannot accidentally duplicate them.
 */
export async function retryPendingNotifications(ids = []) {
  const state = getState();
  const pending = [];
  let skipped = 0;
  const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).map((id) => String(id || '').trim()).filter(Boolean))];
  for (const id of uniqueIds) {
    const record = state.outbox.find((r) => r.id === id);
    if (!record || (record.status !== 'failed' && record.status !== 'manual')) {
      skipped += 1;
      continue;
    }
    pending.push(record);
  }

  const notifications = new Array(pending.length);
  let cursor = 0;
  async function worker() {
    while (cursor < pending.length) {
      const index = cursor;
      cursor += 1;
      notifications[index] = await retryNotification(pending[index].id);
    }
  }
  const workers = Math.min(3, pending.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return { notifications: notifications.filter(Boolean), skipped };
}

/** Marks a manual (wa.me) or failed message as sent once staff confirm they pressed send in WhatsApp. */
export function markNotificationSent(id) {
  const state = getState();
  const record = state.outbox.find((r) => r.id === id);
  if (!record) return null;
  if (record.status === 'manual' || record.status === 'failed') {
    record.status = 'sent';
    record.error = null;
    record.markedSentAt = new Date().toISOString();
    record.updatedAt = new Date().toISOString();
    save();
  }
  return record;
}

/** Twilio delivery-status webhook: updates outbox rows when the carrier confirms delivery. */
export function applyDeliveryStatus({ messageSid, messageStatus, errorMessage }) {
  const state = getState();
  const record = state.outbox.find((r) => r.providerSid && r.providerSid === messageSid);
  if (!record) return null;
  const status = String(messageStatus || '').toLowerCase();
  if (status === 'delivered') {
    record.status = 'delivered';
    record.error = null;
  } else if (status === 'failed' || status === 'undelivered') {
    record.status = 'failed';
    record.error = errorMessage || `Carrier reported ${status}.`;
  } else if (status === 'sent') {
    record.status = 'sent';
  }
  record.updatedAt = new Date().toISOString();
  save();
  return record;
}
