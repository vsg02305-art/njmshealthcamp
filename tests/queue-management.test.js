import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-queue-'));
process.env.DATA_DIR = dataDir;
process.env.STAFF_PASSCODE = 'test-staff-pass';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_FROM_NUMBER;
delete process.env.TWILIO_WHATSAPP_FROM;
delete process.env.WHATSAPP_CLOUD_TOKEN;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;

const { registerPatient } = await import('../server/domain.js');
const { getState, resetStoreForTests } = await import('../server/store.js');
const { createApp } = await import('../server/app.js');

const BASE_PATIENT = {
  name: 'Asha Patient',
  age: 32,
  gender: 'Male',
  phone: '9876500011',
  address: '12 Test Street, Nagpur',
  slotId: 'S1',
};

function freshState() {
  resetStoreForTests();
  const state = getState();
  state.patients = [];
  state.outbox = [];
  state.tokenSeq = 0;
  state.slotCapacities = {};
  state.publicView = 'registration';
  state.registrationOpen = true;
  return state;
}

async function startServer(t) {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '0.0.0.0', () => resolve(instance));
  });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function staffToken(base) {
  const res = await fetch(`${base}/api/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'test-staff-pass' }),
  });
  assert.equal(res.status, 200);
  return (await res.json()).token;
}

function seedQueue() {
  const state = freshState();
  const first = registerPatient(state, { ...BASE_PATIENT, specialties: ['ent', 'skin'] });
  const second = registerPatient(state, {
    ...BASE_PATIENT,
    name: 'Second Patient',
    phone: '9876500012',
    slotId: 'S2',
    specialties: ['ent'],
  });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  return { first: first.patient, second: second.patient };
}

test('queue export and deletion require a valid staff session', async (t) => {
  seedQueue();
  const base = await startServer(t);

  const pdfRes = await fetch(`${base}/api/staff/queue/export?format=pdf`);
  assert.equal(pdfRes.status, 401);
  const xlsxRes = await fetch(`${base}/api/staff/queue/export?format=xlsx`);
  assert.equal(xlsxRes.status, 401);
  const deleteRes = await fetch(`${base}/api/staff/patients/not-a-real-id`, { method: 'DELETE' });
  assert.equal(deleteRes.status, 401);
});

test('staff can export the filtered Patient Queue as PDF and Excel', async (t) => {
  seedQueue();
  const base = await startServer(t);
  const token = await staffToken(base);
  const headers = { 'x-staff-token': token };

  const pdfRes = await fetch(`${base}/api/staff/queue/export?format=pdf`, { headers });
  assert.equal(pdfRes.status, 200);
  assert.match(pdfRes.headers.get('content-type') || '', /application\/pdf/);
  assert.match(
    pdfRes.headers.get('content-disposition') || '',
    /attachment; filename="njms-patient-queue-all-\d{4}-\d{2}-\d{2}\.pdf"/,
  );
  const pdf = Buffer.from(await pdfRes.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
  const pdfText = pdf.toString('latin1');
  assert.match(pdfText, /Patient Queue/);
  assert.match(pdfText, /Asha Patient/);
  assert.match(pdfText, /Second Patient/);
  assert.match(pdfText, /#1/);
  assert.match(pdfText, /ENT/);

  const filteredRes = await fetch(`${base}/api/staff/queue/export?format=pdf&specialty=skin`, { headers });
  assert.equal(filteredRes.status, 200);
  const filteredPdf = Buffer.from(await filteredRes.arrayBuffer()).toString('latin1');
  assert.match(filteredPdf, /Asha Patient/);
  assert.doesNotMatch(filteredPdf, /Second Patient/);
  assert.match(filteredPdf, /Filter: Skin & Hair/);

  const xlsxRes = await fetch(`${base}/api/staff/queue/export?format=xlsx&specialty=ent`, { headers });
  assert.equal(xlsxRes.status, 200);
  assert.match(
    xlsxRes.headers.get('content-type') || '',
    /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/,
  );
  assert.match(
    xlsxRes.headers.get('content-disposition') || '',
    /attachment; filename="njms-patient-queue-ent-\d{4}-\d{2}-\d{2}\.xlsx"/,
  );
  const xlsx = Buffer.from(await xlsxRes.arrayBuffer());
  assert.equal(xlsx.subarray(0, 2).toString('latin1'), 'PK');
  const workbookText = xlsx.toString('utf8');
  assert.match(workbookText, /xl\/worksheets\/sheet1\.xml/);
  assert.match(workbookText, /Patient Queue/);
  assert.match(workbookText, /Asha Patient/);
  assert.match(workbookText, /Second Patient/);
  assert.match(workbookText, /Specialties/);

  const invalidRes = await fetch(`${base}/api/staff/queue/export?format=docx`, { headers });
  assert.equal(invalidRes.status, 400);
});

test('staff can delete a patient from the queue and see the queue update', async (t) => {
  const { first, second } = seedQueue();
  const base = await startServer(t);
  const token = await staffToken(base);
  const headers = { 'x-staff-token': token };

  const deleteRes = await fetch(`${base}/api/staff/patients/${first.id}`, {
    method: 'DELETE',
    headers,
  });
  assert.equal(deleteRes.status, 200);
  const deleted = await deleteRes.json();
  assert.equal(deleted.deleted.token, first.token);
  assert.equal(deleted.deleted.name, first.name);
  assert.equal(deleted.overview.patients.length, 1);
  assert.equal(deleted.overview.patients[0].id, second.id);

  const queueRes = await fetch(`${base}/api/staff/queue`, { headers });
  assert.equal(queueRes.status, 200);
  const queue = await queueRes.json();
  assert.equal(queue.patients.length, 1);
  assert.equal(queue.patients[0].id, second.id);

  const exportRes = await fetch(`${base}/api/staff/queue/export?format=pdf`, { headers });
  const exportText = Buffer.from(await exportRes.arrayBuffer()).toString('latin1');
  assert.doesNotMatch(exportText, /Asha Patient/);
  assert.match(exportText, /Second Patient/);

  const missingRes = await fetch(`${base}/api/staff/patients/${first.id}`, {
    method: 'DELETE',
    headers,
  });
  assert.equal(missingRes.status, 404);
});
