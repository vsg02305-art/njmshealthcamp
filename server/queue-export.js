import { EVENT, SLOTS, SPECIALTIES, SOURCE_LABELS, STATUS_LABELS } from './constants.js';

const PDF_PAGE_WIDTH = 842;
const PDF_PAGE_HEIGHT = 595;
const PDF_MARGIN = 32;
const PDF_ROW_HEIGHT = 18;
const PDF_HEADER_HEIGHT = 20;
const PDF_BOTTOM_MARGIN = 42;

const PDF_COLUMNS = [
  { key: 'token', label: 'Token', width: 36, format: (row) => `#${row.token}` },
  { key: 'patient', label: 'Patient', width: 145, format: (row) => row.patient },
  { key: 'ageGender', label: 'Age/Gender', width: 50, format: (row) => row.ageGender },
  { key: 'contact', label: 'Contact', width: 82, format: (row) => row.contact },
  { key: 'timeslot', label: 'Timeslot', width: 110, format: (row) => row.timeslot },
  { key: 'specialties', label: 'Specialties', width: 148, format: (row) => row.specialties },
  { key: 'source', label: 'Source', width: 48, format: (row) => row.source },
  { key: 'status', label: 'Status', width: 68, format: (row) => row.status },
  { key: 'registered', label: 'Registered', width: 90, format: (row) => row.registered },
];

const EXCEL_COLUMNS = [
  { key: 'token', label: 'Token', width: 8, numeric: true },
  { key: 'patient', label: 'Patient', width: 26 },
  { key: 'age', label: 'Age', width: 8, numeric: true },
  { key: 'gender', label: 'Gender', width: 12 },
  { key: 'contact', label: 'Phone', width: 17 },
  { key: 'timeslot', label: 'Timeslot', width: 23 },
  { key: 'specialties', label: 'Specialties', width: 28 },
  { key: 'symptoms', label: 'Symptoms', width: 32 },
  { key: 'address', label: 'Address', width: 38 },
  { key: 'source', label: 'Source', width: 15 },
  { key: 'status', label: 'Status', width: 14 },
  { key: 'registered', label: 'Registered At (IST)', width: 28 },
];

function patientSpecialtyIds(patient) {
  const raw =
    Array.isArray(patient?.specialties) && patient.specialties.length
      ? patient.specialties
      : [patient?.specialty];
  return [...new Set(raw.filter(Boolean))];
}

function formatTimestamp(value, { withZone = true } = {}) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  try {
    const formatted = date.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    return withZone ? `${formatted} IST` : formatted;
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }
}

function queueRows(patients) {
  return [...(patients || [])]
    .sort((a, b) => Number(a.token) - Number(b.token))
    .map((patient) => {
      const specialtyNames = patientSpecialtyIds(patient).map((id) => {
        const specialty = SPECIALTIES.find((item) => item.id === id);
        return specialty ? specialty.short : id;
      });
      const slot = SLOTS.find((item) => item.id === patient.slotId);
      return {
        token: Number(patient.token) || 0,
        patient: String(patient.name || ''),
        age: patient.age ?? '',
        gender: String(patient.gender || ''),
        ageGender: `${patient.age ?? ''} / ${patient.gender || ''}`,
        contact: String(patient.phone || ''),
        timeslot: slot ? slot.label : String(patient.slotLabel || patient.slotId || ''),
        specialties: specialtyNames.join(', '),
        symptoms: String(patient.symptoms || ''),
        address: String(patient.address || ''),
        source: SOURCE_LABELS[patient.source] || String(patient.source || ''),
        status: STATUS_LABELS[patient.status] || String(patient.status || ''),
        registered: formatTimestamp(patient.createdAt, { withZone: false }),
      };
    });
}

const PDF_REPLACEMENTS = {
  '\u2013': '-',
  '\u2014': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2022': '*',
  '\u20b9': 'Rs.',
};

function pdfSafeText(value) {
  let mapped = '';
  for (const char of String(value ?? '')) {
    mapped += PDF_REPLACEMENTS[char] !== undefined ? PDF_REPLACEMENTS[char] : char;
  }
  const normalized = mapped.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  let out = '';
  for (const char of normalized) {
    const code = char.codePointAt(0);
    if (code === 9 || code === 10 || code === 13) out += ' ';
    else if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255)) out += char;
    else out += '?';
  }
  return out;
}

function escapePdfString(value) {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function clipPdfText(value, width, fontSize) {
  const safe = pdfSafeText(value);
  const maxChars = Math.max(1, Math.floor((width - 6) / (fontSize * 0.5)));
  if (safe.length <= maxChars) return safe;
  return `${safe.slice(0, Math.max(1, maxChars - 3))}...`;
}

function pdfText(font, size, x, y, value, width, color = [0.12, 0.1, 0.1]) {
  const text = clipPdfText(value, width, size);
  return `q ${color[0]} ${color[1]} ${color[2]} rg BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfString(text)}) Tj ET Q`;
}

function pdfRect(x, y, width, height, color) {
  return `q ${color[0]} ${color[1]} ${color[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f Q`;
}

function pdfLine(x1, y1, x2, y2, color = [0.82, 0.78, 0.76]) {
  return `q ${color[0]} ${color[1]} ${color[2]} RG 0.5 w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`;
}

function drawPdfTableHeader(page) {
  const tableWidth = PDF_COLUMNS.reduce((sum, column) => sum + column.width, 0);
  const bottom = page.y - PDF_HEADER_HEIGHT;
  page.commands.push(pdfRect(PDF_MARGIN, bottom, tableWidth, PDF_HEADER_HEIGHT, [0.48, 0.09, 0.15]));
  let x = PDF_MARGIN;
  for (const column of PDF_COLUMNS) {
    page.commands.push(pdfText('F2', 7.5, x + 3, bottom + 6.5, column.label, column.width - 6, [1, 1, 1]));
    x += column.width;
  }
  page.y = bottom;
}

function buildPdf(rows, { filterLabel = 'All specialties', generatedAt = new Date() } = {}) {
  const tableWidth = PDF_COLUMNS.reduce((sum, column) => sum + column.width, 0);
  const pages = [];

  function addPage(continued = false) {
    const page = { commands: [], y: 0 };
    pages.push(page);
    const title = continued ? `${EVENT.title} - Patient Queue (continued)` : `${EVENT.title} - Patient Queue`;
    page.commands.push(pdfText('F2', 14, PDF_MARGIN, 560, title, 640, [0.38, 0.05, 0.1]));
    const generatedLabel = formatTimestamp(generatedAt);
    const meta = `${continued ? '' : `Exported: ${generatedLabel} | `}Filter: ${filterLabel} | ${
      rows.length
    } patient${rows.length === 1 ? '' : 's'}`;
    page.commands.push(pdfText('F1', 8.5, PDF_MARGIN, 542, meta, 777, [0.42, 0.38, 0.39]));
    page.y = 528;
    drawPdfTableHeader(page);
  }

  addPage(false);
  let page = pages[0];
  rows.forEach((row, index) => {
    if (page.y - PDF_ROW_HEIGHT < PDF_BOTTOM_MARGIN) {
      addPage(true);
      page = pages[pages.length - 1];
    }
    const top = page.y;
    const bottom = top - PDF_ROW_HEIGHT;
    if (index % 2 === 1) {
      page.commands.push(pdfRect(PDF_MARGIN, bottom, tableWidth, PDF_ROW_HEIGHT, [0.98, 0.96, 0.95]));
    }
    page.commands.push(pdfLine(PDF_MARGIN, bottom, PDF_MARGIN + tableWidth, bottom));
    let x = PDF_MARGIN;
    for (const column of PDF_COLUMNS) {
      const text = column.format ? column.format(row) : row[column.key];
      page.commands.push(pdfText('F1', 7.4, x + 3, bottom + 5.5, text, column.width - 6));
      x += column.width;
    }
    page.y = bottom;
  });

  if (rows.length === 0) {
    page.commands.push(
      pdfText('F1', 9, PDF_MARGIN + 6, page.y - 14, 'No patients in this queue.', tableWidth - 12, [0.42, 0.38, 0.39]),
    );
  }

  const totalPages = pages.length;
  pages.forEach((current, index) => {
    const footerY = 18;
    current.commands.push(
      pdfLine(PDF_MARGIN, 28, PDF_MARGIN + tableWidth, 28, [0.88, 0.84, 0.82]),
      pdfText('F1', 7.5, PDF_MARGIN, footerY, `${EVENT.title} - Patient Queue`, 500, [0.42, 0.38, 0.39]),
    );
    const pageLabel = `Page ${index + 1} of ${totalPages}`;
    const pageLabelX = PDF_PAGE_WIDTH - PDF_MARGIN - pageLabel.length * 3.8;
    current.commands.push(pdfText('F1', 7.5, pageLabelX, footerY, pageLabel, 100, [0.42, 0.38, 0.39]));
  });

  const objects = [];
  const pageObjectIds = pages.map((_, index) => 5 + index * 2);
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] >>`;
  objects[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  pages.forEach((current, index) => {
    const pageId = pageObjectIds[index];
    const contentId = pageId + 1;
    const content = current.commands.join('\n');
    const contentBytes = Buffer.byteLength(content, 'latin1');
    objects[pageId - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_WIDTH} ${PDF_PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId - 1] = `<< /Length ${contentBytes} >>\nstream\n${content}\nendstream`;
  });

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index < offsets.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function xmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
    return map[char];
  });
}

function columnName(index) {
  let number = index + 1;
  let name = '';
  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }
  return name;
}

function worksheetCellXml(rowNumber, columnIndex, value, style, numeric) {
  const ref = `${columnName(columnIndex)}${rowNumber}`;
  if (numeric) {
    const number = Number(value);
    if (Number.isFinite(number) && String(value).trim() !== '') {
      return `<c r="${ref}" s="${style}" t="n"><v>${number}</v></c>`;
    }
  }
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function buildWorksheetXml(rows) {
  const lastColumn = columnName(EXCEL_COLUMNS.length - 1);
  const lastRow = rows.length + 1;
  const cols = EXCEL_COLUMNS.map(
    (column, index) =>
      `<col min="${index + 1}" max="${index + 1}" width="${column.width}" customWidth="1"/>`,
  ).join('');
  const headerRow = `<row r="1">${EXCEL_COLUMNS.map((column, index) =>
    worksheetCellXml(1, index, column.label, 1, false),
  ).join('')}</row>`;
  const dataRows = rows
    .map((row, rowIndex) => {
      const rowNumber = rowIndex + 2;
      const cells = EXCEL_COLUMNS.map((column, columnIndex) =>
        worksheetCellXml(rowNumber, columnIndex, row[column.key], 0, Boolean(column.numeric)),
      ).join('');
      return `<row r="${rowNumber}">${cells}</row>`;
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${cols}</cols>` +
    `<sheetData>${headerRow}${dataRows}</sheetData>` +
    `<autoFilter ref="A1:${lastColumn}${lastRow}"/>` +
    '</worksheet>'
  );
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let k = 0; k < 8; k += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const file of files) {
    const nameBuffer = Buffer.from(file.name, 'utf8');
    const dataBuffer = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const checksum = crc32(dataBuffer);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(dataBuffer.length, 18);
    local.writeUInt32LE(dataBuffer.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, dataBuffer);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(dataBuffer.length, 20);
    central.writeUInt32LE(dataBuffer.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);

    offset += local.length + nameBuffer.length + dataBuffer.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function buildXlsx(rows) {
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="Patient Queue" sheetId="1" r:id="rId1"/></sheets>' +
    '</workbook>';
  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';
  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF7A1626"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0">' +
    '<alignment vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">' +
    '<alignment horizontal="center" vertical="center"/></xf></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  return zipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: buildWorksheetXml(rows) },
  ]);
}

export function buildQueuePdf(patients, options = {}) {
  return buildPdf(queueRows(patients), options);
}

export function buildQueueXlsx(patients) {
  return buildXlsx(queueRows(patients));
}

export function buildQueueRows(patients) {
  return queueRows(patients);
}
