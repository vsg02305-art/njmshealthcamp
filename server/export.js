import zlib from 'node:zlib';
import { EVENT, SLOTS, STATUS_LABELS, SOURCE_LABELS } from './constants.js';
import { normalizeSpecialty, patientSpecialties, patientSpecialtiesDoctor, slotLabel, specializesIn, specialtyById } from './domain.js';

/* ---------- Roster row shaping ---------- */

function stamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

function specialtyText(id) {
  const sp = specialtyById(id);
  if (!sp) return String(id || '-');
  return `${sp.formLabel} (${sp.doctor})`;
}

function specialtyShortText(id) {
  const sp = specialtyById(id);
  return sp ? sp.short : String(id || '-');
}

function splitName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

/**
 * Normalised roster rows for exports. An optional specialty filter narrows the
 * list the same way the staff queue filter does.
 */
export function rosterRows(state, { specialty } = {}) {
  const filter = specialty && specialty !== 'all' ? normalizeSpecialty(specialty) : null;
  return [...state.patients]
    .filter((p) => !filter || specializesIn(p, filter))
    .sort((a, b) => a.token - b.token)
    .map((p) => {
      const ids = patientSpecialties(p);
      const { firstName, lastName } = splitName(p.name);
      return {
      token: p.token,
      firstName,
      lastName,
      name: p.name,
      age: p.age,
      gender: p.gender,
      phone: p.phone,
      address: p.address,
      symptoms: p.symptoms || '',
      slot: slotLabel(p.slotId),
      slotIndex: (SLOTS.find((s) => s.id === p.slotId) || {}).index || '',
      specialty: specialtyText(p.specialty),
      specialties: ids.map((id) => specialtyText(id)).join('; '),
      specialtyShort: ids.map((id) => specialtyShortText(id)).join(', '),
      department: ids.map((id) => (specialtyById(id) || {}).department || '').filter(Boolean).join('; '),
      doctor: patientSpecialtiesDoctor(p),
      status: STATUS_LABELS[p.status] || p.status,
      source: SOURCE_LABELS[p.source] || p.source,
      registeredAt: stamp(p.createdAt),
      calledAt: stamp(p.calledAt),
      completedAt: stamp(p.completedAt),
      };
    });
}

function exportMeta(state, rows) {
  const counts = {};
  for (const p of state.patients) counts[p.status] = (counts[p.status] || 0) + 1;
  return {
    totalOnRoster: state.patients.length,
    rowsExported: rows.length,
    generatedAt: stamp(new Date().toISOString()),
    waiting: counts.waiting || 0,
    inProgress: counts['in-progress'] || 0,
    completed: counts.completed || 0,
    absent: counts.absent || 0,
  };
}

/* ---------- XLSX (minimal writer, no external dependencies) ---------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function zipArchive(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const compressed = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, compressed);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(0, 12);
    dir.writeUInt16LE(0, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(compressed.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt16LE(0, 30);
    dir.writeUInt16LE(0, 32);
    dir.writeUInt16LE(0, 34);
    dir.writeUInt16LE(0, 36);
    dir.writeUInt32LE(0, 38);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuf, end]);
}

function xmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

function colName(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const XLSX_COLUMNS = [
  { key: 'token', header: 'Token', width: 8, numeric: true },
  { key: 'firstName', header: 'First Name', width: 18 },
  { key: 'lastName', header: 'Last Name', width: 20 },
  { key: 'name', header: 'Full Name', width: 26 },
  { key: 'age', header: 'Age', width: 7, numeric: true },
  { key: 'gender', header: 'Gender', width: 10 },
  { key: 'phone', header: 'Phone', width: 16 },
  { key: 'address', header: 'Address', width: 34 },
  { key: 'slotIndex', header: 'Slot No', width: 8, numeric: true },
  { key: 'slot', header: 'Timeslot', width: 22 },
  { key: 'specialties', header: 'Preferred Specialties', width: 48 },
  { key: 'department', header: 'Department', width: 32 },
  { key: 'doctor', header: 'Doctor', width: 32 },
  { key: 'specialty', header: 'Primary Specialty', width: 34 },
  { key: 'symptoms', header: 'Symptoms', width: 30 },
  { key: 'status', header: 'Status', width: 14 },
  { key: 'source', header: 'Source', width: 14 },
  { key: 'registeredAt', header: 'Registered At (UTC)', width: 20 },
  { key: 'calledAt', header: 'Called At (UTC)', width: 20 },
  { key: 'completedAt', header: 'Completed At (UTC)', width: 20 },
];

export function buildRosterXlsx(state, options = {}) {
  const rows = rosterRows(state, options);

  const headerRow = `<row>${XLSX_COLUMNS.map(
    (col, i) => `<c r="${colName(i)}1" t="inlineStr" s="1"><is><t>${xmlText(col.header)}</t></is></c>`,
  ).join('')}</row>`;

  const dataRows = rows.map((row, rowIndex) => {
    const excelRow = rowIndex + 2;
    const cells = XLSX_COLUMNS.map((col, i) => {
      const ref = `${colName(i)}${excelRow}`;
      const value = row[col.key];
      if (value === null || value === undefined || value === '') return `<c r="${ref}"/>`;
      if (col.numeric && Number.isFinite(Number(value))) return `<c r="${ref}"><v>${Number(value)}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
    });
    return `<row r="${excelRow}">${cells.join('')}</row>`;
  });

  const lastCol = colName(XLSX_COLUMNS.length - 1);
  const lastRow = Math.max(1, rows.length + 1);
  const cols = XLSX_COLUMNS.map(
    (col, i) => `<col min="${i + 1}" max="${i + 1}" width="${col.width}" customWidth="1"/>`,
  ).join('');

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:${lastCol}${lastRow}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols}</cols>
<sheetData>${headerRow}${dataRows.join('')}</sheetData>
<autoFilter ref="A1:${lastCol}${lastRow}"/>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF6B1E24"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="Patient Roster" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  return zipArchive([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: stylesXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ]);
}

/* ---------- PDF (minimal writer, Helvetica, no external dependencies) ---------- */

const PDF_COLUMNS = [
  { key: 'token', header: 'Token', width: 28 },
  { key: 'firstName', header: 'First Name', width: 62 },
  { key: 'lastName', header: 'Last Name', width: 62 },
  { key: 'name', header: 'Patient Name', width: 112 },
  { key: 'age', header: 'Age', width: 20 },
  { key: 'gender', header: 'Gender', width: 34 },
  { key: 'phone', header: 'Phone', width: 62 },
  { key: 'slotIndex', header: 'Slot', width: 22 },
  { key: 'slot', header: 'Timeslot', width: 78 },
  { key: 'specialtyShort', header: 'Specialties', width: 112 },
  { key: 'doctor', header: 'Doctor', width: 86 },
  { key: 'status', header: 'Status', width: 48 },
  { key: 'source', header: 'Source', width: 50 },
];

function pdfAscii(value) {
  return String(value ?? '')
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\u2026/g, '...');
}

function pdfText(value) {
  return pdfAscii(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function fit(text, width, fontSize) {
  const maxChars = Math.max(4, Math.floor(width / (fontSize * 0.5)));
  const s = pdfAscii(text);
  return s.length > maxChars ? `${s.slice(0, maxChars - 1)}.` : s;
}

export function buildRosterPdf(state, options = {}) {
  const rows = rosterRows(state, options);
  const meta = exportMeta(state, rows);

  const pageWidth = 842;
  const pageHeight = 595;
  const marginX = 28;
  const topY = pageHeight - 30;
  const bottomY = 34;
  const rowHeight = 14;
  const bodyFont = 7.5;
  const tableTop = pageHeight - 106;
  const rowsPerPage = Math.max(1, Math.floor((tableTop - bottomY - 20) / rowHeight));
  const totalPages = Math.max(1, Math.ceil(rows.length / rowsPerPage));

  const pages = [];
  for (let page = 0; page < totalPages; page += 1) {
    const cmds = [];
    let y = topY;
    const text = (x, yPos, value, size, bold = false) => {
      cmds.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${Number(yPos).toFixed(2)} Td (${pdfText(value)}) Tj ET`);
    };

    if (page === 0) {
      text(marginX, y, EVENT.title, 15, true);
      y -= 17;
      text(marginX, y, `${EVENT.date} | ${EVENT.time} | ${EVENT.venue}`, 8.5);
      y -= 14;
      text(
        marginX,
        y,
        `Patient roster export - ${meta.rowsExported} of ${meta.totalOnRoster} registered | Waiting ${meta.waiting} | In consultation ${meta.inProgress} | Completed ${meta.completed} | Absent ${meta.absent}`,
        8.5,
      );
      y -= 13;
      text(marginX, y, `Generated ${meta.generatedAt}`, 8);
    } else {
      text(marginX, y, `${EVENT.title} - Patient roster (continued)`, 11, true);
    }

    let x = marginX;
    for (const col of PDF_COLUMNS) {
      text(x, tableTop, col.header, bodyFont, true);
      x += col.width;
    }
    cmds.push(
      `0.6 w ${marginX} ${(tableTop - 4).toFixed(2)} m ${(pageWidth - marginX).toFixed(2)} ${(tableTop - 4).toFixed(2)} l S`,
    );

    const slice = rows.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);
    let rowY = tableTop - rowHeight - 2;
    for (const row of slice) {
      let cx = marginX;
      for (const col of PDF_COLUMNS) {
        const value = fit(row[col.key], col.width, bodyFont);
        if (value) text(cx, rowY, value, bodyFont);
        cx += col.width;
      }
      rowY -= rowHeight;
    }

    if (rows.length === 0) text(marginX, tableTop - 26, 'No registered patients to export.', 9);

    text(marginX, 18, `${EVENT.appName} - staff export`, 7.5);
    text(pageWidth - marginX - 52, 18, `Page ${page + 1} of ${totalPages}`, 7.5);
    pages.push(cmds.join('\n'));
  }

  const objects = [];
  const push = (body) => {
    objects.push(body);
    return objects.length;
  };

  push('<< /Type /Catalog /Pages 2 0 R >>');
  push('<< /Type /Pages /Kids [] /Count 0 >>');
  push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const pageIds = [];
  for (const content of pages) {
    const streamLength = Buffer.byteLength(content, 'latin1');
    const contentId = push(`<< /Length ${streamLength} >>\nstream\n${content}\nendstream`);
    const pageId = push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
