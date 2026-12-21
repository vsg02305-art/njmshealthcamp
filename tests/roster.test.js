import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'njms-camp-test-'));
process.env.DATA_DIR = tmpDir;
process.env.STAFF_PASSCODE = 'test-passcode';

const { createApp } = await import('../server/app.js');

async function startServer() {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '0.0.0.0', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base };
}

test('camp schedule, patient deletion and roster exports', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  // --- Schedule: 9 AM to 2 PM with five slots including 12–1 PM ---
  const bootstrap = await (await fetch(`${base}/api/public/bootstrap`)).json();
  assert.equal(bootstrap.event.time, '9:00 AM to 2:00 PM');
  assert.equal(bootstrap.event.title, 'NJMS Arogya Health Camp 2026');
  assert.deepEqual(
    bootstrap.slots.map((s) => s.label),
    [
      '9:00 AM – 10:00 AM',
      '10:00 AM – 11:00 AM',
      '11:00 AM – 12:00 PM',
      '12:00 PM – 1:00 PM',
      '1:00 PM – 2:00 PM',
    ],
  );

  // --- Staff login ---
  const loginRes = await fetch(`${base}/api/staff/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'test-passcode' }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = await loginRes.json();
  const staffHeaders = { 'x-staff-token': token };

  // --- Register a patient ---
  const regRes = await fetch(`${base}/api/public/registrations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Patient',
      age: 34,
      gender: 'Male',
      phone: '9876543210',
      address: '12 Camp Road, Nagpur',
      specialty: 'ENT',
      slotId: 'S1',
      symptoms: 'Ear pain for 3 days',
    }),
  });
  assert.equal(regRes.status, 201);
  const { registration } = await regRes.json();
  assert.ok(registration && registration.id);

  // --- Excel export ---
  const xlsxRes = await fetch(`${base}/api/staff/export?format=xlsx`, { headers: staffHeaders });
  assert.equal(xlsxRes.status, 200);
  assert.match(xlsxRes.headers.get('content-type'), /spreadsheetml\.sheet/);
  assert.match(xlsxRes.headers.get('content-disposition'), /\.xlsx"/);
  assert.equal(xlsxRes.headers.get('x-exported-rows'), '1');
  const xlsx = Buffer.from(await xlsxRes.arrayBuffer());
  assert.equal(xlsx.subarray(0, 2).toString('latin1'), 'PK'); // zip signature
  const sheetEntry = 'xl/worksheets/sheet1.xml';
  assert.ok(xlsx.includes(Buffer.from(sheetEntry)));
  // Inflate the sheet XML from the archive and confirm the patient row.
  const compressed = findZipEntryData(xlsx, sheetEntry);
  const sheetXml = zlib.inflateRawSync(compressed).toString('utf8');
  assert.match(sheetXml, /Test Patient/);
  assert.match(sheetXml, /9:00 AM/);

  // --- PDF export ---
  const pdfRes = await fetch(`${base}/api/staff/export?format=pdf`, { headers: staffHeaders });
  assert.equal(pdfRes.status, 200);
  assert.match(pdfRes.headers.get('content-type'), /application\/pdf/);
  assert.match(pdfRes.headers.get('content-disposition'), /\.pdf"/);
  assert.equal(pdfRes.headers.get('x-exported-rows'), '1');
  const pdf = Buffer.from(await pdfRes.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
  const pdfText = pdf.toString('latin1');
  assert.match(pdfText, /9:00 AM to 2:00 PM/);
  assert.match(pdfText, /Test Patient/);
  assert.match(pdfText, /%%EOF/);

  // Export without staff auth is rejected.
  const unauthExport = await fetch(`${base}/api/staff/export?format=pdf`);
  assert.equal(unauthExport.status, 401);

  // Bad format is rejected.
  const badFormat = await fetch(`${base}/api/staff/export?format=csv`, { headers: staffHeaders });
  assert.equal(badFormat.status, 400);

  // --- Delete patient from staff panel ---
  const delRes = await fetch(`${base}/api/staff/patients/${registration.id}`, {
    method: 'DELETE',
    headers: staffHeaders,
  });
  assert.equal(delRes.status, 200);
  const delBody = await delRes.json();
  assert.equal(delBody.deleted.id, registration.id);
  assert.equal(delBody.overview.patients.length, 0);

  const queueAfter = await (await fetch(`${base}/api/staff/queue`, { headers: staffHeaders })).json();
  assert.equal(queueAfter.patients.length, 0);

  const delAgain = await fetch(`${base}/api/staff/patients/${registration.id}`, {
    method: 'DELETE',
    headers: staffHeaders,
  });
  assert.equal(delAgain.status, 404);

  const unauthDelete = await fetch(`${base}/api/staff/patients/${registration.id}`, { method: 'DELETE' });
  assert.equal(unauthDelete.status, 401);
});

test('multi-specialty registration, self-service delete and column-wise exports', async (t) => {
  const { server, base } = await startServer();
  t.after(() => server.close());

  const post = (url, body, headers = {}) =>
    fetch(`${base}${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  // --- Register one patient for two departments under a single token ---
  const regRes = await post('/api/public/registrations', {
    name: 'Anita Deshmukh',
    age: 41,
    gender: 'Female',
    phone: '9812345678',
    address: '44 Wardha Road, Nagpur',
    specialties: ['ENT', 'Pulmonology / Chest'],
    slotId: 'S2',
    symptoms: 'Sore throat and cough',
  });
  assert.equal(regRes.status, 201);
  const { registration } = await regRes.json();
  const token = registration.token;
  assert.ok(Number.isInteger(token) && token >= 1);
  assert.deepEqual(
    registration.specialties.map((item) => (typeof item === 'string' ? item : item.id)).sort(),
    ['ent', 'pulmo'],
  );
  assert.deepEqual(
    registration.specialties.map((item) => item.label).sort(),
    ['ENT', 'Pulmonology/Chest'],
  );
  assert.match(registration.specialtyLabel, /ENT/);
  assert.match(registration.specialtyLabel, /Pulmonology|Chest/);
  assert.equal(registration.slotId, 'S2');

  // Staff login
  const loginRes = await post('/api/staff/login', { passcode: 'test-passcode' });
  const { token: staffToken } = await loginRes.json();
  const staffHeaders = { 'x-staff-token': staffToken };

  // Queue filter by either selected department includes the same token once
  for (const sp of ['ent', 'pulmo']) {
    const q = await (await fetch(`${base}/api/staff/queue?specialty=${sp}`, { headers: staffHeaders })).json();
    assert.equal(q.patients.length, 1, `queue for ${sp}`);
    assert.equal(q.patients[0].token, token);
  }

  // --- Column-wise Excel export: First Name / Last Name columns ---
  const xlsxRes = await fetch(`${base}/api/staff/export?format=xlsx`, { headers: staffHeaders });
  const xlsx = Buffer.from(await xlsxRes.arrayBuffer());
  const sheetXml = zlib.inflateRawSync(findZipEntryData(xlsx, 'xl/worksheets/sheet1.xml')).toString('utf8');
  assert.match(sheetXml, />First Name</);
  assert.match(sheetXml, />Last Name</);
  const cellValues = [...sheetXml.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]);
  assert.ok(cellValues.includes('Anita'), 'first name cell');
  assert.ok(cellValues.includes('Deshmukh'), 'last name cell');
  assert.ok(cellValues.includes('Anita Deshmukh'), 'full name cell');
  assert.ok(cellValues.some((v) => /ENT/.test(v) && /Pulmonology/.test(v)), 'joined specialties cell');

  // --- Column-wise PDF export: First Name / Last Name headers ---
  const pdfRes = await fetch(`${base}/api/staff/export?format=pdf`, { headers: staffHeaders });
  const pdfText = Buffer.from(await pdfRes.arrayBuffer()).toString('latin1');
  assert.match(pdfText, /First Name/);
  assert.match(pdfText, /Last Name/);
  assert.match(pdfText, /Deshmukh/);

  // --- Self-service delete from the registration window ---
  const wrongPhone = await post('/api/public/cancel', { phone: '9999999999', token });
  assert.equal(wrongPhone.status, 404);
  const wrongToken = await post('/api/public/cancel', { phone: '9812345678', token: 99 });
  assert.equal(wrongToken.status, 404);

  const cancelRes = await post('/api/public/cancel', { phone: '9812345678', token });
  assert.equal(cancelRes.status, 200);
  const cancelBody = await cancelRes.json();
  assert.equal(cancelBody.deleted.id, registration.id);
  assert.equal(cancelBody.deleted.token, token);

  const queueAfter = await (await fetch(`${base}/api/staff/queue`, { headers: staffHeaders })).json();
  assert.equal(queueAfter.patients.length, 0);

  // Token can be reused/continued after a deletion and the phone number is free again
  const reReg = await post('/api/public/registrations', {
    name: 'Anita Deshmukh',
    age: 41,
    gender: 'Female',
    phone: '9812345678',
    address: '44 Wardha Road, Nagpur',
    specialties: ['ENT'],
    slotId: 'S2',
  });
  assert.equal(reReg.status, 201);
  const reRegBody = await reReg.json();
  assert.equal(reRegBody.registration.token, token);
});

/** Reads an entry's compressed bytes from our simple stored-deflate zip writer. */
function findZipEntryData(zip, entryName) {
  const nameBuf = Buffer.from(entryName);
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const compressedSize = zip.readUInt32LE(offset + 18);
    const nameLen = zip.readUInt16LE(offset + 26);
    const extraLen = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    if (name === entryName) return zip.subarray(dataStart, dataStart + compressedSize);
    offset = dataStart + compressedSize;
  }
  throw new Error(`zip entry not found: ${entryName}`);
}
