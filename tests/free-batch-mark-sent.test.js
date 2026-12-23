import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-free-batch-'));
process.env.DATA_DIR = dataDir;
process.env.WHATSAPP_PROVIDER = 'wa_link';
delete process.env.AISENSY_API_KEY;
delete process.env.AISENSY_CAMPAIGN_NAME;
delete process.env.AISENSY_REGISTRATION_CAMPAIGN_NAME;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { initializeStore, getState, save } = await import('../server/store.js');
const { dispatchNotification, markNotificationSent, publicProviderStatus } = await import(
  '../server/notifications.js'
);
const { SLOTS } = await import('../server/constants.js');

await initializeStore();

test('free wa_link mode queues a registration message for batch sending', async () => {
  const provider = publicProviderStatus();
  assert.equal(provider.mode, 'wa_link');
  assert.equal(provider.manual, true);

  const record = await dispatchNotification(
    {
      id: 'free-batch-patient-1',
      token: 701,
      name: 'Free Batch Patient',
      phone: '+919876543210',
      slotId: SLOTS[0].id,
      specialty: 'ent',
      specialties: ['ent'],
    },
    'registration_confirmation',
  );

  assert.equal(record.status, 'manual');
  assert.match(record.link, /^https:\/\/wa\.me\/919876543210\?text=/);
  assert.ok(record.body.includes('701'));
});

test('markNotificationSent moves manual and failed rows to sent and clears errors', async () => {
  const state = getState();
  const manual = state.outbox.find((row) => row.status === 'manual');
  assert.ok(manual, 'expected a manual outbox row');
  const manualMarked = markNotificationSent(manual.id);
  assert.equal(manualMarked.status, 'sent');
  assert.equal(manualMarked.error, null);
  assert.ok(manualMarked.markedSentAt);

  state.outbox.unshift({
    id: 'failed-row-1',
    token: 702,
    patientName: 'Failed Row',
    to: '+919876543211',
    category: 'registration_confirmation',
    categoryLabel: 'Registration Confirmation',
    channel: 'whatsapp',
    body: 'Test body',
    link: 'https://wa.me/919876543211?text=Test%20body',
    status: 'failed',
    error: 'AiSensy rejected the message',
    createdAt: new Date().toISOString(),
  });
  save();

  const failedMarked = markNotificationSent('failed-row-1');
  assert.equal(failedMarked.status, 'sent');
  assert.equal(failedMarked.error, null);
  assert.ok(failedMarked.markedSentAt);
});
