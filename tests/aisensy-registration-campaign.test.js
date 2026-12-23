import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-aisensy-reg-'));
process.env.DATA_DIR = dataDir;
delete process.env.AISENSY_CAMPAIGN_NAME;
process.env.AISENSY_API_KEY = 'test-aisensy-key';
process.env.AISENSY_REGISTRATION_CAMPAIGN_NAME = 'Camp Registration';
process.env.AISENSY_REGISTRATION_TEMPLATE_PARAMS = '{firstName},{token}';
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;

const { notificationProvider, publicProviderStatus } = await import('../server/notifications.js');

test('registration campaign alone activates AiSensy when the general campaign is absent', () => {
  const provider = notificationProvider();
  assert.equal(provider.mode, 'aisensy');
  assert.equal(provider.manual, false);
  assert.equal(provider.apiKey, 'test-aisensy-key');
  assert.equal(provider.campaignNames.registration_confirmation, 'Camp Registration');
  assert.equal(provider.campaignNames.turn_approaching, '');
  assert.equal(provider.campaignNames.turn_called, '');
  assert.deepEqual(provider.missing, []);

  const status = publicProviderStatus();
  assert.equal(status.mode, 'aisensy');
  assert.equal(status.label, 'AiSensy WhatsApp API');
  assert.equal(status.manual, false);
  assert.deepEqual(status.requiredEnv, ['AISENSY_API_KEY', 'AISENSY_REGISTRATION_CAMPAIGN_NAME']);
});
