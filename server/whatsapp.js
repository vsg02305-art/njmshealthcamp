export const LEGACY_CAMP_WHATSAPP_NUMBER = '+919021998667';
export const DEFAULT_CAMP_WHATSAPP_NUMBER = '+15559564183';

/**
 * Backend WhatsApp settings helpers.
 *
 * The camp's WhatsApp number is stored in backend state (`state.whatsapp.number`)
 * and is editable from the staff dashboard. Provider API credentials stay in
 * environment variables so secrets are never written to camp.json or exposed
 * to clients.
 */

export function normalizeWhatsAppNumber(input) {
  if (input === undefined || input === null) return { ok: true, number: undefined };
  const raw = String(input).trim();
  if (!raw) return { ok: true, number: '' };

  // Accept common formats: +91 98765 43210, 09876543210, 919876543210, 9876543210.
  if (!/^\+?[\d\s().-]+$/.test(raw)) {
    return { ok: false, error: 'Enter a valid WhatsApp number using digits, e.g. +91 98765 43210.' };
  }
  let digits = raw.replace(/\D/g, '');
  if (!digits) return { ok: false, error: 'Enter a valid WhatsApp number.' };

  // Indian local formats: 10-digit mobile or 0 + 10-digit.
  if (digits.length === 10) digits = `91${digits}`;
  else if (digits.length === 11 && digits.startsWith('0')) digits = `91${digits.slice(1)}`;

  if (digits.length < 10 || digits.length > 15) {
    return { ok: false, error: 'WhatsApp number must include a valid country code (10-15 digits).' };
  }
  if (!/^[1-9]\d{9,14}$/.test(digits)) {
    return { ok: false, error: 'WhatsApp number has an invalid country code.' };
  }
  return { ok: true, number: `+${digits}` };
}

export function getWhatsAppSettings(state) {
  const cfg = (state && state.whatsapp) || {};
  return {
    number: typeof cfg.number === 'string' ? cfg.number : '',
    autoSend: cfg.autoSend !== false,
    testRecipient: typeof cfg.testRecipient === 'string' ? cfg.testRecipient : '',
  };
}

/** Returns a wa.me number without the leading plus. */
export function whatsAppDigits(number) {
  return String(number || '').replace(/\D/g, '');
}
