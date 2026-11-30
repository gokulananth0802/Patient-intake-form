/**
 * Patient Intake AutoFill — Zero-Dependency Word (.docx) Builder (ES Module)
 *
 * Generates valid OOXML (.docx) documents using an uncompressed STORE ZIP
 * archive writer with CRC-32 checksums:
 * 1. buildMedicationDocx(data) — Landscape Current Medication List
 * 2. buildIvInfusionDocx(data) — Portrait Bulk Infusion Forms (1 patient per page,
 *    per-page formTitle, adaptive table font size, unclear & check-circle styling)
 *
 * Zero external libraries or remote scripts (Manifest V3 compliant).
 * Compatible with Microsoft Word, Google Docs, and LibreOffice Writer.
 */

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// Standard CRC-32 lookup table (IEEE 802.3 polynomial 0xEDB88320)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Computes CRC-32 checksum over a Uint8Array.
 */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Escapes XML special characters and strips invalid XML 1.0 control characters.
 */
export function escapeXml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Builds an uncompressed (STORE, method 0) ZIP archive from UTF-8 file entries.
 * Each entry: { path: string, content: string }
 */
export function buildStoreZip(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed valid DOS timestamp (2026-01-01 00:00:00) for deterministic output
  const dosTime = 0x0000;
  const dosDate = 0x5c21;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path);
    const dataBytes = encoder.encode(entry.content);
    const checksum = crc32(dataBytes);

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed to extract (2.0)
    lv.setUint16(6, 0x0800, true); // General purpose bit flag (UTF-8)
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true); // Compressed size
    lv.setUint32(22, dataBytes.length, true); // Uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central directory file header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // Compression method: STORE
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra field length
    cv.setUint16(32, 0, true); // File comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal file attributes
    cv.setUint32(38, 0, true); // External file attributes
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Central directory start disk
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true); // Comment length

  const output = new Uint8Array(offset + centralSize + eocd.length);
  let cursor = 0;

  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);

  return output;
}

function buildContentTypesXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '  <Default Extension="xml" ContentType="application/xml"/>',
    '  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    "</Types>"
  ].join("\n");
}

function buildRootRelsXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
    "</Relationships>"
  ].join("\n");
}

function buildDocumentRelsXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    "</Relationships>"
  ].join("\n");
}

function buildStylesXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    "  <w:docDefaults>",
    "    <w:rPrDefault>",
    "      <w:rPr>",
    '        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>',
    '        <w:sz w:val="20"/>',
    '        <w:szCs w:val="20"/>',
    '        <w:color w:val="0F172A"/>',
    "      </w:rPr>",
    "    </w:rPrDefault>",
    "    <w:pPrDefault>",
    "      <w:pPr>",
    '        <w:spacing w:after="60" w:line="240" w:lineRule="auto"/>',
    "      </w:pPr>",
    "    </w:pPrDefault>",
    "  </w:docDefaults>",
    '  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">',
    '    <w:name w:val="Normal"/>',
    "  </w:style>",
    '  <w:style w:type="table" w:default="1" w:styleId="TableNormal">',
    '    <w:name w:val="Normal Table"/>',
    "    <w:tblPr>",
    "      <w:tblCellMar>",
    '        <w:top w:w="70" w:type="dxa"/>',
    '        <w:left w:w="90" w:type="dxa"/>',
    '        <w:bottom w:w="70" w:type="dxa"/>',
    '        <w:right w:w="90" w:type="dxa"/>',
    "      </w:tblCellMar>",
    "    </w:tblPr>",
    "  </w:style>",
    "</w:styles>"
  ].join("\n");
}

/**
 * Builds text runs supporting multi-line text safely.
 */
function buildTextRuns(text, runPropsXml = "") {
  const lines = String(text ?? "").split(/\r?\n/);
  return lines
    .map((line, index) => {
      const br = index > 0 ? "<w:br/>" : "";
      return `<w:r>${runPropsXml}${br}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`;
    })
    .join("");
}

function buildMetaLine(label, value) {
  return [
    '<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr>',
    `<w:r><w:rPr><w:b/><w:sz w:val="20"/><w:color w:val="334155"/></w:rPr><w:t xml:space="preserve">${escapeXml(label)}: </w:t></w:r>`,
    buildTextRuns(value || "Not recorded", '<w:rPr><w:sz w:val="20"/><w:color w:val="0F172A"/></w:rPr>'),
    "</w:p>"
  ].join("");
}

function buildTableCell(
  text,
  widthDxa,
  {
    fill = null,
    bold = false,
    italic = false,
    color = "0F172A",
    align = "left",
    sz = 19,
    gridSpan = 1,
    spaceBefore = 20,
    spaceAfter = 20
  } = {}
) {
  const shd = fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "";
  const jc = align !== "left" ? `<w:jc w:val="${align}"/>` : "";
  const spanXml = gridSpan > 1 ? `<w:gridSpan w:val="${gridSpan}"/>` : "";
  const rPr = `<w:rPr>${bold ? "<w:b/>" : ""}${italic ? "<w:i/>" : ""}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/><w:color w:val="${color}"/></w:rPr>`;
  return [
    "<w:tc>",
    "<w:tcPr>",
    `<w:tcW w:w="${widthDxa}" w:type="dxa"/>`,
    spanXml,
    shd,
    '<w:vAlign w:val="top"/>',
    "</w:tcPr>",
    `<w:p><w:pPr>${jc}<w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}"/></w:pPr>${buildTextRuns(text, rPr)}</w:p>`,
    "</w:tc>"
  ].join("");
}

function buildStandardTableBordersXml() {
  return [
    "<w:tblBorders>",
    '<w:top w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>',
    '<w:left w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>',
    '<w:bottom w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>',
    '<w:right w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>',
    '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
    '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
    "</w:tblBorders>"
  ].join("");
}

// ============================================================================
// 1. MEDICATION LIST TO WORD (LANDSCAPE)
// ============================================================================

/**
 * Builds word/document.xml for the Current Medication List in landscape orientation.
 */
export function buildMedicationDocumentXml(data) {
  const safe = data && typeof data === "object" ? data : {};
  const patientNameRaw =
    typeof safe.patientName === "string"
      ? safe.patientName
      : safe.patientName?.text ?? "";
  const patientNameUnclear = safe.patientName?.status === "unclear";

  const listDateRaw =
    typeof safe.listDate === "string"
      ? safe.listDate
      : safe.listDate?.text ?? "";
  const listDateUnclear = safe.listDate?.status === "unclear";

  const generatedOn =
    typeof safe.generatedOn === "string" && safe.generatedOn.trim()
      ? safe.generatedOn.trim()
      : new Date().toLocaleString();

  const sourceFileName =
    typeof safe.sourceFileName === "string" && safe.sourceFileName.trim()
      ? safe.sourceFileName.trim()
      : "Uploaded medication list";

  const overallNotes =
    typeof safe.overallNotes === "string" ? safe.overallNotes.trim() : "";

  const rows = Array.isArray(safe.medications) ? safe.medications : [];

  // Landscape Letter (15840 x 12240 twips) with 0.5in (720 twips) margins -> 14400 twips content width
  const colWidths = [720, 2880, 1620, 3600, 2340, 3240]; // Sum = 14400
  const gridColsXml = colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join("");

  const headerRowXml = [
    "<w:tr>",
    "<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>",
    buildTableCell("No.", colWidths[0], { fill: "E2E8F0", bold: true, align: "center" }),
    buildTableCell("Medication", colWidths[1], { fill: "E2E8F0", bold: true }),
    buildTableCell("Strength", colWidths[2], { fill: "E2E8F0", bold: true }),
    buildTableCell("Instructions (as written)", colWidths[3], { fill: "E2E8F0", bold: true }),
    buildTableCell("Frequency (interpreted)", colWidths[4], { fill: "E2E8F0", bold: true }),
    buildTableCell("Notes", colWidths[5], { fill: "E2E8F0", bold: true }),
    "</w:tr>"
  ].join("");

  const dataRowsXml = rows
    .map((row, idx) => {
      const isUnclear = row?.status === "unclear" || row?.confidence === "low";
      const fill = isUnclear ? "FEF3C7" : null;
      const rawMed = (row?.medication ?? "").trim();
      const medDisplay = isUnclear
        ? rawMed.startsWith("[UNCLEAR]")
          ? rawMed
          : `[UNCLEAR] ${rawMed}`
        : rawMed;

      return [
        "<w:tr>",
        "<w:trPr><w:cantSplit/></w:trPr>",
        buildTableCell(String(idx + 1), colWidths[0], { fill, align: "center" }),
        buildTableCell(medDisplay, colWidths[1], { fill, bold: isUnclear }),
        buildTableCell(row?.strength ?? "", colWidths[2], { fill }),
        buildTableCell(row?.instructions ?? "", colWidths[3], { fill }),
        buildTableCell(row?.frequencyInterpreted ?? "", colWidths[4], { fill }),
        buildTableCell(row?.notes ?? "", colWidths[5], { fill }),
        "</w:tr>"
      ].join("");
    })
    .join("");

  const tableXml = [
    "<w:tbl>",
    "<w:tblPr>",
    '<w:tblW w:w="14400" w:type="dxa"/>',
    '<w:tblLayout w:type="fixed"/>',
    buildStandardTableBordersXml(),
    "<w:tblCellMar>",
    '<w:top w:w="90" w:type="dxa"/>',
    '<w:left w:w="120" w:type="dxa"/>',
    '<w:bottom w:w="90" w:type="dxa"/>',
    '<w:right w:w="120" w:type="dxa"/>',
    "</w:tblCellMar>",
    "</w:tblPr>",
    `<w:tblGrid>${gridColsXml}</w:tblGrid>`,
    headerRowXml,
    dataRowsXml,
    "</w:tbl>"
  ].join("");

  const patientDisplay = patientNameUnclear && patientNameRaw
    ? `[UNCLEAR] ${patientNameRaw}`
    : patientNameUnclear
      ? "[UNCLEAR]"
      : patientNameRaw;

  const listDateDisplay = listDateUnclear && listDateRaw
    ? `[UNCLEAR] ${listDateRaw}`
    : listDateUnclear
      ? "[UNCLEAR]"
      : listDateRaw;

  const overallNotesXml = overallNotes
    ? [
        '<w:p><w:pPr><w:spacing w:before="180" w:after="100"/></w:pPr>',
        '<w:r><w:rPr><w:b/><w:sz w:val="20"/><w:color w:val="334155"/></w:rPr><w:t xml:space="preserve">Overall notes: </w:t></w:r>',
        buildTextRuns(overallNotes, '<w:rPr><w:sz w:val="20"/><w:color w:val="0F172A"/></w:rPr>'),
        "</w:p>"
      ].join("")
    : "";

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    "<w:body>",
    '<w:p><w:pPr><w:spacing w:before="0" w:after="140"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/><w:color w:val="0F172A"/></w:rPr><w:t>Current Medication List</w:t></w:r></w:p>',
    buildMetaLine("Patient name (as written)", patientDisplay),
    buildMetaLine("Date on list (as written)", listDateDisplay),
    buildMetaLine("Generated on", generatedOn),
    buildMetaLine("Source file name", sourceFileName),
    '<w:p><w:pPr><w:spacing w:before="60" w:after="80"/></w:pPr></w:p>',
    tableXml,
    overallNotesXml,
    '<w:p><w:pPr><w:spacing w:before="200" w:after="120"/></w:pPr><w:r><w:rPr><w:i/><w:sz w:val="19"/><w:color w:val="475569"/></w:rPr><w:t>Prepared with AI assistance from a handwritten list. Verify against the original before clinical use.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:spacing w:before="120" w:after="0"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="20"/><w:color w:val="0F172A"/></w:rPr><w:t xml:space="preserve">Reviewed by: ____________  Date: ________</w:t></w:r></w:p>',
    "<w:sectPr>",
    '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>',
    '<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="450" w:footer="450" w:gutter="0"/>',
    "</w:sectPr>",
    "</w:body>",
    "</w:document>"
  ].join("\n");
}

/**
 * Returns the raw Uint8Array bytes of the generated Medication List .docx ZIP archive.
 */
export function buildMedicationDocxBytes(data) {
  return buildStoreZip([
    { path: "[Content_Types].xml", content: buildContentTypesXml() },
    { path: "_rels/.rels", content: buildRootRelsXml() },
    { path: "word/document.xml", content: buildMedicationDocumentXml(data) },
    { path: "word/_rels/document.xml.rels", content: buildDocumentRelsXml() },
    { path: "word/styles.xml", content: buildStylesXml() }
  ]);
}

/**
 * Builds and returns a Word (.docx) Blob ready for download (Medication list tab).
 */
export function buildMedicationDocx(data) {
  const bytes = buildMedicationDocxBytes(data);
  return new Blob([bytes], { type: DOCX_MIME });
}

// ============================================================================
// 2. INFUSION FORMS (BULK) TO WORD — PORTRAIT, ONE PATIENT PER PAGE
// ============================================================================

/**
 * Builds the non-PHI download filename:
 * "Infusion_Records_<DateOfService with / replaced by ->_<N>patients.docx"
 */
export function formatIvInfusionDocxFilename(dateOfService, patientCount) {
  const count = Math.max(0, Number(patientCount) || 0);
  const rawDate = typeof dateOfService === "string" ? dateOfService.trim() : "";
  let safeDate = rawDate
    .replace(/\//g, "-")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  if (!safeDate) {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    safeDate = `${yyyy}-${mm}-${dd}`;
  }

  return `Infusion_Records_${safeDate}_${count}patients.docx`;
}

function getInfusionTableHalfPtSize(rowCount) {
  if (rowCount > 18) return 16; // 8pt
  if (rowCount > 12) return 18; // 9pt
  return 20; // 10pt
}

function withUnclearPrefix(text, isUnclear) {
  const trimmed = String(text ?? "").trim();
  if (!isUnclear) return trimmed;
  if (!trimmed) return "[?]";
  return trimmed.startsWith("[?]") ? trimmed : `[?] ${trimmed}`;
}

function buildCompactLabeledCell(label, value, widthDxa, isUnclear) {
  const fill = isUnclear ? "FEF3C7" : null;
  const shd = fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "";
  const displayVal = withUnclearPrefix(value, isUnclear);
  return [
    "<w:tc>",
    "<w:tcPr>",
    `<w:tcW w:w="${widthDxa}" w:type="dxa"/>`,
    shd,
    '<w:vAlign w:val="top"/>',
    "</w:tcPr>",
    '<w:p><w:pPr><w:spacing w:before="15" w:after="15"/></w:pPr>',
    `<w:r><w:rPr><w:b/><w:sz w:val="16"/><w:szCs w:val="16"/><w:color w:val="475569"/></w:rPr><w:t xml:space="preserve">${escapeXml(label)}: </w:t></w:r>`,
    buildTextRuns(displayVal || "—", '<w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/><w:color w:val="0F172A"/></w:rPr>'),
    "</w:p>",
    "</w:tc>"
  ].join("");
}

function buildIvInfusionPatientPageXml(patient, commonDateOfService, isLastPage) {
  const header = patient?.header && typeof patient.header === "object" ? patient.header : {};
  const vitals = patient?.vitals && typeof patient.vitals === "object" ? patient.vitals : {};
  const pageUnclearSet = new Set(
    Array.isArray(patient?.unclearFields)
      ? patient.unclearFields.map((f) => String(f).trim())
      : []
  );

  // Per-page printed form title; fallback to "[?] INFUSION RECORD" when null/empty
  const rawFormTitle = typeof patient?.formTitle === "string" ? patient.formTitle.trim() : "";
  const titleMissing = !rawFormTitle;
  const titleUnclear = titleMissing || pageUnclearSet.has("formTitle");
  const headingText = titleMissing
    ? "[?] INFUSION RECORD"
    : withUnclearPrefix(rawFormTitle, titleUnclear);
  const headingShd = titleUnclear
    ? '<w:shd w:val="clear" w:color="auto" w:fill="FEF3C7"/>'
    : "";

  const headingXml = [
    `<w:p><w:pPr><w:jc w:val="center"/>${headingShd}<w:spacing w:before="0" w:after="100"/></w:pPr>`,
    `<w:r><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/><w:color w:val="0F172A"/></w:rPr><w:t>${escapeXml(headingText)}</w:t></w:r>`,
    "</w:p>"
  ].join("");

  // US Letter portrait (12240 twips) minus 2 x 540 twips narrow margins = 11160 twips content width
  const effectiveDos =
    typeof commonDateOfService === "string" && commonDateOfService.trim()
      ? commonDateOfService.trim()
      : (header.dateOfService ?? "");

  // Header table (2 rows, total width 11160)
  const hCols = [3348, 3906, 3906]; // Sum = 11160
  const headerTableXml = [
    "<w:tbl>",
    "<w:tblPr>",
    '<w:tblW w:w="11160" w:type="dxa"/>',
    '<w:tblLayout w:type="fixed"/>',
    buildStandardTableBordersXml(),
    "<w:tblCellMar>",
    '<w:top w:w="50" w:type="dxa"/>',
    '<w:left w:w="80" w:type="dxa"/>',
    '<w:bottom w:w="50" w:type="dxa"/>',
    '<w:right w:w="80" w:type="dxa"/>',
    "</w:tblCellMar>",
    "</w:tblPr>",
    `<w:tblGrid>${hCols.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`,
    "<w:tr><w:trPr><w:cantSplit/></w:trPr>",
    buildCompactLabeledCell("Approved", header.approved ?? "", hCols[0], pageUnclearSet.has("approved")),
    buildCompactLabeledCell("Account #", header.accountNumber ?? "", hCols[1], pageUnclearSet.has("accountNumber")),
    buildCompactLabeledCell("Date of Service", effectiveDos, hCols[2], !commonDateOfService && pageUnclearSet.has("dateOfService")),
    "</w:tr>",
    "<w:tr><w:trPr><w:cantSplit/></w:trPr>",
    // Name spans first 2 columns (3348 + 3906 = 7254)
    (() => {
      const nameUnclear = pageUnclearSet.has("patientName") || pageUnclearSet.has("name");
      const shd = nameUnclear ? '<w:shd w:val="clear" w:color="auto" w:fill="FEF3C7"/>' : "";
      const displayVal = withUnclearPrefix(header.patientName ?? "", nameUnclear);
      return [
        "<w:tc><w:tcPr>",
        `<w:tcW w:w="${hCols[0] + hCols[1]}" w:type="dxa"/>`,
        '<w:gridSpan w:val="2"/>',
        shd,
        '<w:vAlign w:val="top"/></w:tcPr>',
        '<w:p><w:pPr><w:spacing w:before="15" w:after="15"/></w:pPr>',
        '<w:r><w:rPr><w:b/><w:sz w:val="16"/><w:szCs w:val="16"/><w:color w:val="475569"/></w:rPr><w:t xml:space="preserve">Name: </w:t></w:r>',
        buildTextRuns(displayVal || "—", '<w:rPr><w:b/><w:sz w:val="18"/><w:szCs w:val="18"/><w:color w:val="0F172A"/></w:rPr>'),
        "</w:p></w:tc>"
      ].join("");
    })(),
    buildCompactLabeledCell("DOB", header.dob ?? "", hCols[2], pageUnclearSet.has("dob")),
    "</w:tr>",
    "</w:tbl>"
  ].join("");

  // Compact Vitals table (7 columns, total width 11160)
  const vCols = [1860, 1440, 1440, 1440, 1680, 1740, 1560]; // Sum = 11160
  const vitalsDefs = [
    ["B/P", "bp", vitals.bp ?? ""],
    ["Pulse", "pulse", vitals.pulse ?? ""],
    ["Temp", "temp", vitals.temp ?? ""],
    ["SpO2", "spo2", vitals.spo2 ?? ""],
    ["Respirations", "respirations", vitals.respirations ?? ""],
    ["Weight", "weight", vitals.weight ?? ""],
    ["Pain", "pain", vitals.pain ?? ""]
  ];

  const vitalsTableXml = [
    "<w:tbl>",
    "<w:tblPr>",
    '<w:tblW w:w="11160" w:type="dxa"/>',
    '<w:tblLayout w:type="fixed"/>',
    buildStandardTableBordersXml(),
    "<w:tblCellMar>",
    '<w:top w:w="40" w:type="dxa"/>',
    '<w:left w:w="65" w:type="dxa"/>',
    '<w:bottom w:w="40" w:type="dxa"/>',
    '<w:right w:w="65" w:type="dxa"/>',
    "</w:tblCellMar>",
    "</w:tblPr>",
    `<w:tblGrid>${vCols.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`,
    "<w:tr><w:trPr><w:cantSplit/></w:trPr>",
    vitalsDefs
      .map(([label], i) =>
        buildTableCell(label, vCols[i], {
          fill: "F1F5F9",
          bold: true,
          sz: 16,
          align: "center",
          spaceBefore: 10,
          spaceAfter: 10
        })
      )
      .join(""),
    "</w:tr>",
    "<w:tr><w:trPr><w:cantSplit/></w:trPr>",
    vitalsDefs
      .map(([, key, val], i) => {
        const isUnclear = pageUnclearSet.has(key);
        return buildTableCell(withUnclearPrefix(val, isUnclear) || "—", vCols[i], {
          fill: isUnclear ? "FEF3C7" : null,
          sz: 17,
          align: "center",
          spaceBefore: 10,
          spaceAfter: 10
        });
      })
      .join(""),
    "</w:tr>",
    "</w:tbl>"
  ].join("");

  // Medication table (7 columns, total width 11160)
  // Start time | Medication | Dose | Route | Waste | Comments | Stop time
  const mCols = [1260, 2580, 1500, 1140, 1080, 2340, 1260]; // Sum = 11160
  const rows = Array.isArray(patient?.rows) ? patient.rows : [];
  const tableSz = getInfusionTableHalfPtSize(rows.length);
  const cellPadY = rows.length > 18 ? 35 : rows.length > 12 ? 45 : 60;

  const medHeaderRowXml = [
    "<w:tr>",
    "<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>",
    buildTableCell("Start time", mCols[0], { fill: "E2E8F0", bold: true, sz: tableSz, spaceBefore: 15, spaceAfter: 15 }),
    buildTableCell("Medication", mCols[1], { fill: "E2E8F0", bold: true, sz: tableSz, spaceBefore: 15, spaceAfter: 15 }),
    buildTableCell("Dose", mCols[2], { fill: "E2E8F0", bold: true, sz: tableSz, spaceBefore: 15, spaceAfter: 15 }),
    buildTableCell("Route", mCols[3], { fill: "E2E8F0", bold: true, sz: tableSz, spaceBefore: 15, spaceAfter: 15 }),
    buildTableCell("Waste", mCols[4], { fill: "E2E8F0", bold: true, sz: tableSz, spaceBefore: 15, spaceAfter: 15 }),
    buildTableCell("Comments", mCols[5], { fill: "E2E8F0", bold: true, sz: tableSz, spaceBefore: 15, spaceAfter: 15 }),
    buildTableCell("Stop time", mCols[6], { fill: "E2E8F0", bold: true, sz: tableSz, spaceBefore: 15, spaceAfter: 15 }),
    "</w:tr>"
  ].join("");

  const medDataRowsXml =
    rows.length === 0
      ? [
          "<w:tr><w:trPr><w:cantSplit/></w:trPr>",
          buildTableCell("No medications marked as given", 11160, {
            italic: true,
            color: "475569",
            align: "center",
            sz: tableSz,
            gridSpan: 7,
            spaceBefore: 40,
            spaceAfter: 40
          }),
          "</w:tr>"
        ].join("")
      : rows
          .map((row) => {
            const isUncertainCircle = row?.circleCertainty === "uncertain";
            const rowBaseFill = isUncertainCircle ? "FFEDD5" : null;
            const rowUnclearSet = new Set(
              Array.isArray(row?.unclearFields)
                ? row.unclearFields.map((c) => String(c).trim())
                : []
            );

            const cellSpec = (colKey, rawValue, isStartTime = false) => {
              const isCellUnclear = rowUnclearSet.has(colKey);
              const fill = isCellUnclear ? "FEF3C7" : rowBaseFill;
              let text = withUnclearPrefix(rawValue ?? "", isCellUnclear);
              if (isStartTime && isUncertainCircle) {
                text = text ? `${text} (check circle)` : "(check circle)";
              }
              return { text, fill };
            };

            const cStart = cellSpec("startTime", row?.startTime, true);
            const cMed = cellSpec("medication", row?.medication);
            const cDose = cellSpec("dose", row?.dose);
            const cRoute = cellSpec("route", row?.route);
            const cWaste = cellSpec("waste", row?.waste);
            const cComments = cellSpec("comments", row?.comments);
            const cStop = cellSpec("stopTime", row?.stopTime);

            return [
              "<w:tr>",
              "<w:trPr><w:cantSplit/></w:trPr>",
              buildTableCell(cStart.text, mCols[0], { fill: cStart.fill, sz: tableSz, spaceBefore: 10, spaceAfter: 10 }),
              buildTableCell(cMed.text, mCols[1], { fill: cMed.fill, bold: true, sz: tableSz, spaceBefore: 10, spaceAfter: 10 }),
              buildTableCell(cDose.text, mCols[2], { fill: cDose.fill, sz: tableSz, spaceBefore: 10, spaceAfter: 10 }),
              buildTableCell(cRoute.text, mCols[3], { fill: cRoute.fill, sz: tableSz, spaceBefore: 10, spaceAfter: 10 }),
              buildTableCell(cWaste.text, mCols[4], { fill: cWaste.fill, sz: tableSz, spaceBefore: 10, spaceAfter: 10 }),
              buildTableCell(cComments.text, mCols[5], { fill: cComments.fill, sz: tableSz, spaceBefore: 10, spaceAfter: 10 }),
              buildTableCell(cStop.text, mCols[6], { fill: cStop.fill, sz: tableSz, spaceBefore: 10, spaceAfter: 10 }),
              "</w:tr>"
            ].join("");
          })
          .join("");

  const medTableXml = [
    "<w:tbl>",
    "<w:tblPr>",
    '<w:tblW w:w="11160" w:type="dxa"/>',
    '<w:tblLayout w:type="fixed"/>',
    buildStandardTableBordersXml(),
    "<w:tblCellMar>",
    `<w:top w:w="${cellPadY}" w:type="dxa"/>`,
    '<w:left w:w="70" w:type="dxa"/>',
    `<w:bottom w:w="${cellPadY}" w:type="dxa"/>`,
    '<w:right w:w="70" w:type="dxa"/>',
    "</w:tblCellMar>",
    "</w:tblPr>",
    `<w:tblGrid>${mCols.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`,
    medHeaderRowXml,
    medDataRowsXml,
    "</w:tbl>"
  ].join("");

  // Notes section (Notes + Handwritten margin notes)
  const notesText = typeof patient?.notes === "string" ? patient.notes.trim() : "";
  const marginNotesText = typeof patient?.marginNotes === "string" ? patient.marginNotes.trim() : "";

  const notesTableXml = [
    "<w:tbl>",
    "<w:tblPr>",
    '<w:tblW w:w="11160" w:type="dxa"/>',
    '<w:tblLayout w:type="fixed"/>',
    buildStandardTableBordersXml(),
    "<w:tblCellMar>",
    '<w:top w:w="50" w:type="dxa"/>',
    '<w:left w:w="80" w:type="dxa"/>',
    '<w:bottom w:w="50" w:type="dxa"/>',
    '<w:right w:w="80" w:type="dxa"/>',
    "</w:tblCellMar>",
    "</w:tblPr>",
    '<w:tblGrid><w:gridCol w:w="11160"/></w:tblGrid>',
    "<w:tr><w:trPr><w:cantSplit/></w:trPr>",
    buildCompactLabeledCell("Notes", notesText || "None", 11160, false),
    "</w:tr>",
    "<w:tr><w:trPr><w:cantSplit/></w:trPr>",
    buildCompactLabeledCell("Handwritten margin notes", marginNotesText || "None", 11160, false),
    "</w:tr>",
    "</w:tbl>"
  ].join("");

  const spacerXml = '<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr></w:p>';

  const legendXml =
    '<w:p><w:pPr><w:spacing w:before="80" w:after="30"/></w:pPr><w:r><w:rPr><w:sz w:val="15"/><w:szCs w:val="15"/><w:color w:val="475569"/></w:rPr><w:t>[?] unclear handwriting; orange row = circle not clearly visible, verify</w:t></w:r></w:p>';

  const footerXml =
    '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:rPr><w:i/><w:sz w:val="15"/><w:szCs w:val="15"/><w:color w:val="475569"/></w:rPr><w:t>Prepared with AI assistance from handwritten forms. Verify against the original before clinical use.</w:t></w:r></w:p>';

  const pageBreakXml = isLastPage
    ? ""
    : '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';

  return [
    headingXml,
    headerTableXml,
    spacerXml,
    vitalsTableXml,
    spacerXml,
    medTableXml,
    spacerXml,
    notesTableXml,
    legendXml,
    footerXml,
    pageBreakXml
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Builds word/document.xml for bulk Infusion Forms (US Letter portrait, 1 patient per page).
 * data: { dateOfService: string, patients: Array<PatientPageData> }
 */
export function buildIvInfusionDocumentXml(data) {
  const safe = data && typeof data === "object" ? data : {};
  const commonDateOfService =
    typeof safe.dateOfService === "string" ? safe.dateOfService.trim() : "";
  const patients = Array.isArray(safe.patients) ? safe.patients : [];

  const bodyPagesXml =
    patients.length === 0
      ? '<w:p><w:r><w:t>No infusion patient records selected.</w:t></w:r></w:p>'
      : patients
          .map((patient, index) =>
            buildIvInfusionPatientPageXml(
              patient,
              commonDateOfService,
              index === patients.length - 1
            )
          )
          .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    "<w:body>",
    bodyPagesXml,
    "<w:sectPr>",
    '<w:pgSz w:w="12240" w:h="15840" w:orient="portrait"/>',
    '<w:pgMar w:top="540" w:right="540" w:bottom="540" w:left="540" w:header="360" w:footer="360" w:gutter="0"/>',
    "</w:sectPr>",
    "</w:body>",
    "</w:document>"
  ].join("\n");
}

/**
 * Returns the raw Uint8Array bytes of the generated Bulk Infusion Forms .docx ZIP archive.
 */
export function buildIvInfusionDocxBytes(data) {
  return buildStoreZip([
    { path: "[Content_Types].xml", content: buildContentTypesXml() },
    { path: "_rels/.rels", content: buildRootRelsXml() },
    { path: "word/document.xml", content: buildIvInfusionDocumentXml(data) },
    { path: "word/_rels/document.xml.rels", content: buildDocumentRelsXml() },
    { path: "word/styles.xml", content: buildStylesXml() }
  ]);
}

/**
 * Builds and returns a Word (.docx) Blob ready for download (Infusion forms bulk tab).
 */
export function buildIvInfusionDocx(data) {
  const bytes = buildIvInfusionDocxBytes(data);
  return new Blob([bytes], { type: DOCX_MIME });
}
