import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-reg-message-'));
process.env.DATA_DIR = dataDir;
process.env.AISENSY_API_KEY = 'test-aisensy-key';
process.env.AISENSY_REGISTRATION_CAMPAIGN_NAME = 'Camp Registration';
delete process.env.AISENSY_TEMPLATE_PARAMS;
delete process.env.AISENSY_REGISTRATION_TEMPLATE_PARAMS;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;

const { notificationProvider, buildMessage } = await import('../server/notifications.js');

test('registration uses the four-variable Hindi template by default', () => {
  const provider = notificationProvider();
  assert.equal(provider.mode, 'aisensy');
  assert.equal(provider.templateParams.registration_confirmation, '{name},{token},{date},{slot}');

  const message = buildMessage(
    {
      name: 'श्रद्धा दारक',
      token: 5,
      slotId: 'S2',
      specialty: 'ent',
      specialties: ['ent'],
    },
    'registration_confirmation',
  );

  assert.equal(
    message,
    `प्रिय श्रद्धा दारक,

नागपुर जिला माहेश्वरी सभा आरोग्य हेल्थ कैंप के लिए पंजीकरण करने हेतु आपका धन्यवाद।

आपके पंजीकरण का विवरण निम्नानुसार है:

पंजीकरण क्रमांक: 5
दिनांक: Sunday, 27 December 2026
समय स्लॉट: 10:00 AM – 11:00 AM
स्थान: https://share.google/M9wrJBntiDWykITBZ

कैंप के सुचारू संचालन एवं प्रतीक्षा समय को कम करने के लिए आपसे अनुरोध है कि कृपया निर्धारित समय स्लॉट के अनुसार ही कैंप स्थल पर पहुंचें।

यदि आपको अपने समय स्लॉट में किसी प्रकार का परिवर्तन करना हो, तो कृपया नीचे दिए गए नंबर पर संपर्क करें:

वरुण गांधी – 9975768995

आपके सहयोग के लिए धन्यवाद।

सादर,
नागपुर जिला माहेश्वरी सभा`,
  );
});
