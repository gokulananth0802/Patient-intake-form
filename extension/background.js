/**
 * Patient Intake AutoFill — Service Worker (Manifest V3, ES Module)
 *
 * Handles Google Gemini vision extraction for:
 * 1. Patient Intake forms (extractPatientData)
 * 2. Handwritten Medication Lists (extractMedicationList)
 * 3. Bulk Hospital Infusion Forms (extractIvInfusionPage) + Chrome offscreen PDF rendering
 *
 * Privacy guarantee:
 * - Never logs patient data (PHI) or API keys to the console.
 * - Never persists extracted patient data to chrome.storage.
 */

import {
  buildIvInfusionDocxBytes,
  buildMedicationDocxBytes
} from "./docx-builder.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_MEDICATION_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_FALLBACK_MODEL = "gemini-3.6-flash";
export const DEFAULT_BULK_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_RESCAN_MODEL = "gemini-3.6-flash";
export const DEFAULT_PAGE_DELAY_SECONDS = 7;
export const DEFAULT_MAX_PAGES_PER_RUN = 40;

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const REQUEST_TIMEOUT_MS = 45000;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB for Intake & Medication tabs
const MAX_PAGE_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB per rendered page image
const OFFSCREEN_DOCUMENT_PATH = "offscreen.html";

const ALLOWED_MEDIA_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg"
]);

const CONFIDENCE_LEVELS = new Set(["high", "medium", "low"]);
const STATUS_LEVELS = new Set(["clear", "unclear"]);
const ROW_SOURCES = new Set(["circled", "handwritten_added", "circled_and_handwritten"]);
const CIRCLE_CERTAINTIES = new Set(["clear", "uncertain"]);
const ROW_COLUMN_KEYS = new Set([
  "startTime",
  "medication",
  "dose",
  "route",
  "waste",
  "comments",
  "stopTime"
]);

const EXTRACTION_PROMPT = [
  "Read this handwritten or printed patient intake form and return ONLY valid JSON with no markdown code fences, no commentary, and exactly these keys:",
  "{",
  '  "name": string | null,',
  '  "dateOfBirth": string | null,',
  '  "dateOfBirthISO": "YYYY-MM-DD" | null,',
  '  "allergies": string | null,',
  '  "currentMedications": string | null,',
  '  "reasonForVisit": string | null,',
  '  "confidence": {',
  '    "name": "high" | "medium" | "low",',
  '    "dateOfBirth": "high" | "medium" | "low",',
  '    "allergies": "high" | "medium" | "low",',
  '    "currentMedications": "high" | "medium" | "low",',
  '    "reasonForVisit": "high" | "medium" | "low"',
  "  },",
  '  "notes": string',
  "}",
  "Rules:",
  "- Use null for any missing, blank, or illegible field. Never guess.",
  "- dateOfBirth must be copied exactly as written on the form (e.g. \"04/12/1985\").",
  "- dateOfBirthISO must be YYYY-MM-DD ONLY when the month and day are unambiguous; otherwise return null (for example, \"04/12/1985\" is ambiguous between April 12 and December 4, so dateOfBirthISO MUST be null).",
  "- Set confidence to \"low\" whenever handwriting is hard to read, partially obscured, ambiguous, or missing.",
  "- Put any legibility warnings or ambiguity explanations in \"notes\"."
].join("\n");

export const MEDICATION_EXTRACTION_PROMPT =
  "You are reading a photo of a handwritten patient medication list. The handwriting may be very poor. Transcribe every medication line from top to bottom. Rules: (1) Do not skip any line. (2) For each line return exactly what is written in rawText. (3) Then give your best interpretation: medication generic name (correct obvious spelling slips to the real drug name only if you are confident), strength with unit, and instructions. (4) NEVER invent or guess a dose, strength, or frequency. If a number, unit, or word is not clearly legible, set that line's status to 'unclear' and still give your best reading. (5) Keep numbers exactly as written, for example '1/2' stays '1/2' and '2 twice a day' stays '2 twice a day'. In frequencyInterpreted give a plain-language reading (for example 'twice daily'), or null if ambiguous. (6) Report any marks next to a line (arrows, dashes, circles, strikethroughs, ticks) in that row's notes. (7) Read the patient name and date at the top as written; if unclear, mark status 'unclear'. (8) Do not add any medication that is not on the page. (9) Put anything else the reader should know in overallNotes.";

export const IV_INFUSION_EXTRACTION_PROMPT =
  "You are reading ONE page image of a hospital infusion record form (the title may vary): a printed form with handwritten entries and pencil marks. The structure is always the same: header (Approved, Account #, Name, DOB, Date of Service); vitals (B/P, Pulse, Temp, SpO2, Respirations, Weight, Pain); a medication table with columns Start time, Medication, Dose, Route, Waste, Comments, Stop time; and a Notes area. There may be handwritten notes in the margins.\n\n" +
  "IMPORTANT — The scanned page may be slightly tilted or rotated (photos taken at an angle with a mobile phone). Do NOT let the tilt cause you to read a value from an adjacent row. For every cell, follow the HORIZONTAL line of that row across the page, even if the page is skewed. If the image is tilted, mentally de-skew it by following the row gridlines. Each value must come from its own row; never borrow a Stop time, Start time, or any other value from the row above or below.\n\n" +
  "First decide whether this page is a valid hospital infusion record form (isIvInfusionForm) from its STRUCTURE (header fields, vitals, and a medication table with the columns Start time, Medication, Dose, Route, Waste, Comments, Stop time), NOT from the exact title text. Read the printed form title at the very top of the page (for example 'IV INFUSION') and return it in formTitle exactly as printed, keeping the original capitalization. The title can differ from page to page, so never assume it. Do NOT confuse the title with handwritten notes in the top or side margins (put those in marginNotes). If the title is partly cut off at the edge of the scan or hard to read, return your best reading and add 'formTitle' to the page-level unclearFields. If there is no title, return null.\n\n" +
  "Then transcribe the header, the vitals and ONLY the GIVEN medication rows.\n\n" +
  "A row is GIVEN only if (a) a hand-drawn pencil circle or oval encloses something in that row, or (b) the medication name, dose, or other cell values were handwritten into the table by pencil or pen. Printed text alone (including the printed 'Tolerated Well' in Comments) never makes a row given. Ignore printed lines, boxes, and the table grid. If you are HIGHLY CONFIDENT (confidence >= 95%) that a printed row has absolutely NO pencil circle, oval, or handwritten entry anywhere in any cell of that row, OMIT it entirely. When in doubt, INCLUDE the row with circleCertainty set to 'uncertain'.\n\n" +
  "PENCIL DETECTION — Pencil marks include faint graphite circles, ovals, underlines, and handwritten text. Pencil writing is typically lighter and grayer than pen (blue/black ink) or print. Treat ALL of these as valid marks: faint circles, partial ovals, wobbly hand-drawn enclosures. Handwritten pencil values (medication names, doses, times, notes) are equally important as pen-written ones. Transcribe pencil-written text exactly as written.\n\n" +
  "NS COMBINATION DETECTION — This is critical. In many infusion forms, a medication row (e.g., Decadron, Zantac/Pepcid, Zofran/Phenergan, Ketorolac/Toradol, Lasix) is immediately followed by an 'NS' (Normal Saline) row. When the pencil circle or oval spans BOTH the medication row AND its adjacent NS row together (the circle encloses them as a group), it means the medication is mixed/diluted with NS. In this case:\n" +
  "  - Return the medication row with the medication name set to 'Medication + NS' (e.g., 'Decadron + NS', 'Zantac + NS', 'Ketorolac + NS').\n" +
  "  - In the dose field, return the circled medication dose followed by ' / NS ' and the circled NS volume (e.g., '2mg / NS 100ML').\n" +
  "  - Set nsCombo to true and nsVolume to the NS volume (e.g., '100ML').\n" +
  "  - Do NOT emit a separate row for the NS line; merge it into the medication row.\n" +
  "  If the NS row has its OWN independent circle (not grouped with the row above), emit it as its own separate row with medication 'NS'.\n" +
  "  If there is no NS row associated, set nsCombo to false and nsVolume to null.\n\n" +
  "CIRCLED VALUE EXTRACTION — This is critical. Medication, Dose, and Route cells often print several pre-printed options separated by '/' (e.g., '12.5mg/25mg/50mg' or 'IVP/IVPB'). The staff member circles ONLY ONE option with a pencil mark.\n" +
  "  - You MUST identify which single option is circled and return ONLY that one value.\n" +
  "  - For example, if the dose cell prints '12.5mg/25mg/50mg' and the pencil circle is around '50mg', return dose as '50mg', NOT '12.5mg/25mg/50mg'.\n" +
  "  - For example, if the route cell prints 'IVP/IVPB' and 'IVP' is circled, return route as 'IVP'.\n" +
  "  - If the circle encloses the ENTIRE cell text (all options), return the entire text.\n" +
  "  - If you cannot confidently determine which option is circled, return the full printed text and add that column name to unclearFields.\n" +
  "  - Store the circled/selected value in the main field (dose, route, medication) and also put it in circledValue for that column.\n\n" +
  "STOP TIME ACCURACY — Read the Stop time for each row very carefully. The Stop time is the LAST column on the right side of the table. It is usually handwritten. Because the form may be tilted, do NOT accidentally read the Stop time from an adjacent row. Trace the horizontal gridline of the current row all the way to the right edge to find this row's Stop time. Common values are times like '10:20', '10:25', '10:42', '10:59', '1:16', '1:20', '2:50', '4:41'. If a Stop time is hard to read, give your best reading and add 'stopTime' to unclearFields.\n\n" +
  "Return rows in top-to-bottom order. For each given row return every column exactly as written: startTime, medication, dose, route, waste, comments, stopTime (null if blank).\n\n" +
  "Set circleCertainty to 'clear' when the circle is clearly visible, or 'uncertain' when it is faint, partial, overlapping other marks, or you are not sure the row was circled; still include uncertain rows. Set rowSource to 'circled', 'handwritten_added' or 'circled_and_handwritten'.\n\n" +
  "NEVER invent or guess names, numbers, doses or times; if something is hard to read, give your best reading and add the field to unclearFields. Keep numbers and dates exactly as written (for example '3-30-84' stays '3-30-84'). Put handwritten notes found in the top or side margins into marginNotes, and handwritten text in the Notes area into notes. Put anything else the reviewer should know into pageNotes.";

export const MEDICATION_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    patientName: {
      type: "OBJECT",
      properties: {
        text: { type: "STRING", nullable: true },
        status: { type: "STRING", enum: ["clear", "unclear"] }
      },
      required: ["text", "status"]
    },
    listDate: {
      type: "OBJECT",
      properties: {
        text: { type: "STRING", nullable: true },
        status: { type: "STRING", enum: ["clear", "unclear"] }
      },
      required: ["text", "status"]
    },
    medications: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          lineNumber: { type: "INTEGER" },
          rawText: { type: "STRING" },
          medication: { type: "STRING" },
          strength: { type: "STRING", nullable: true },
          instructions: { type: "STRING", nullable: true },
          frequencyInterpreted: { type: "STRING", nullable: true },
          notes: { type: "STRING", nullable: true },
          confidence: { type: "STRING", enum: ["high", "medium", "low"] },
          status: { type: "STRING", enum: ["clear", "unclear"] }
        },
        required: [
          "lineNumber",
          "rawText",
          "medication",
          "strength",
          "instructions",
          "frequencyInterpreted",
          "notes",
          "confidence",
          "status"
        ]
      }
    },
    overallNotes: { type: "STRING", nullable: true }
  },
  required: ["patientName", "listDate", "medications", "overallNotes"]
};

export const IV_INFUSION_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    isIvInfusionForm: { type: "BOOLEAN" },
    formTitle: { type: "STRING", nullable: true },
    header: {
      type: "OBJECT",
      properties: {
        approved: { type: "STRING", nullable: true },
        accountNumber: { type: "STRING", nullable: true },
        patientName: { type: "STRING", nullable: true },
        dob: { type: "STRING", nullable: true },
        dateOfService: { type: "STRING", nullable: true }
      },
      required: ["approved", "accountNumber", "patientName", "dob", "dateOfService"]
    },
    vitals: {
      type: "OBJECT",
      properties: {
        bp: { type: "STRING", nullable: true },
        pulse: { type: "STRING", nullable: true },
        temp: { type: "STRING", nullable: true },
        spo2: { type: "STRING", nullable: true },
        respirations: { type: "STRING", nullable: true },
        weight: { type: "STRING", nullable: true },
        pain: { type: "STRING", nullable: true }
      },
      required: ["bp", "pulse", "temp", "spo2", "respirations", "weight", "pain"]
    },
    unclearFields: {
      type: "ARRAY",
      items: { type: "STRING" }
    },
    marginNotes: { type: "STRING", nullable: true },
    notes: { type: "STRING", nullable: true },
    pageNotes: { type: "STRING", nullable: true },
    rows: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          rowNumber: { type: "INTEGER" },
          startTime: { type: "STRING", nullable: true },
          medication: { type: "STRING", nullable: true },
          dose: { type: "STRING", nullable: true },
          route: { type: "STRING", nullable: true },
          waste: { type: "STRING", nullable: true },
          comments: { type: "STRING", nullable: true },
          stopTime: { type: "STRING", nullable: true },
          rowSource: {
            type: "STRING",
            enum: ["circled", "handwritten_added", "circled_and_handwritten"]
          },
          circleCertainty: {
            type: "STRING",
            enum: ["clear", "uncertain"]
          },
          unclearFields: {
            type: "ARRAY",
            items: {
              type: "STRING",
              enum: [
                "startTime",
                "medication",
                "dose",
                "route",
                "waste",
                "comments",
                "stopTime"
              ]
            }
          },
          rowNotes: { type: "STRING", nullable: true },
          nsCombo: { type: "BOOLEAN" },
          nsVolume: { type: "STRING", nullable: true },
          circledValues: {
            type: "OBJECT",
            properties: {
              medication: { type: "STRING", nullable: true },
              dose: { type: "STRING", nullable: true },
              route: { type: "STRING", nullable: true }
            },
            required: ["medication", "dose", "route"]
          }
        },
        required: [
          "rowNumber",
          "startTime",
          "medication",
          "dose",
          "route",
          "waste",
          "comments",
          "stopTime",
          "rowSource",
          "circleCertainty",
          "unclearFields",
          "rowNotes",
          "nsCombo",
          "nsVolume",
          "circledValues"
        ]
      }
    }
  },
  required: [
    "isIvInfusionForm",
    "formTitle",
    "header",
    "vitals",
    "unclearFields",
    "marginNotes",
    "notes",
    "pageNotes",
    "rows"
  ]
};

function normalizeMediaType(mediaType) {
  if (!mediaType || typeof mediaType !== "string") return "";
  const lower = mediaType.trim().toLowerCase();
  if (lower === "image/jpg") return "image/jpeg";
  return lower;
}

function stripDataUrlPrefix(base64Input) {
  if (typeof base64Input !== "string") return "";
  const trimmed = base64Input.trim();
  const match = trimmed.match(/^data:[^;]+;base64,([\s\S]+)$/i);
  return match ? match[1].trim() : trimmed;
}

function cleanModelName(value, fallback) {
  if (typeof value === "string" && value.trim()) {
    return value.trim().replace(/^models\//, "");
  }
  return fallback;
}

function clampInteger(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

export function buildGeminiEndpoint(modelName) {
  const cleanModel = cleanModelName(modelName, DEFAULT_GEMINI_MODEL);
  return `${GEMINI_API_BASE}/${encodeURIComponent(cleanModel)}:generateContent`;
}

function extractJsonObjectFromText(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Gemini returned an empty response. Please retry extraction.");
  }

  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) {
    throw new Error("The Gemini response did not contain valid JSON. Please retry.");
  }

  const candidate = cleaned.slice(firstBrace, lastBrace + 1);
  let parsed;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw new Error("Could not parse structured JSON from the Gemini response. Please retry.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Unexpected response structure from Gemini.");
  }
  return parsed;
}

function toNullableString(value) {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  return str.length > 0 ? str : null;
}

function toPlainString(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

/**
 * Strips markdown fences and parses Patient Intake JSON defensively.
 */
export function parseExtractionJson(rawText) {
  const parsed = extractJsonObjectFromText(rawText);

  const isoCandidate = toNullableString(parsed.dateOfBirthISO);
  const validIso =
    isoCandidate && /^\d{4}-\d{2}-\d{2}$/.test(isoCandidate)
      ? isoCandidate
      : null;

  const rawConfidence =
    parsed.confidence && typeof parsed.confidence === "object"
      ? parsed.confidence
      : {};

  const normalizeConfidence = (key, value) => {
    const level =
      typeof rawConfidence[key] === "string"
        ? rawConfidence[key].trim().toLowerCase()
        : "";
    if (CONFIDENCE_LEVELS.has(level)) return level;
    return value === null ? "low" : "medium";
  };

  const name = toNullableString(parsed.name);
  const dateOfBirth = toNullableString(parsed.dateOfBirth);
  const allergies = toNullableString(parsed.allergies);
  const currentMedications = toNullableString(parsed.currentMedications);
  const reasonForVisit = toNullableString(parsed.reasonForVisit);
  const notes = toNullableString(parsed.notes) ?? "";

  return {
    name,
    dateOfBirth,
    dateOfBirthISO: validIso,
    allergies,
    currentMedications,
    reasonForVisit,
    confidence: {
      name: normalizeConfidence("name", name),
      dateOfBirth: normalizeConfidence("dateOfBirth", dateOfBirth),
      allergies: normalizeConfidence("allergies", allergies),
      currentMedications: normalizeConfidence("currentMedications", currentMedications),
      reasonForVisit: normalizeConfidence("reasonForVisit", reasonForVisit)
    },
    notes
  };
}

/**
 * Parses and sanitizes Medication List JSON defensively.
 */
export function parseMedicationJson(rawText) {
  const parsed = extractJsonObjectFromText(rawText);

  const normalizeHeaderField = (rawField) => {
    if (typeof rawField === "string") {
      const text = toNullableString(rawField);
      return { text, status: text ? "clear" : "unclear" };
    }
    const obj = rawField && typeof rawField === "object" ? rawField : {};
    const text = toNullableString(obj.text);
    const rawStatus =
      typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
    const status = STATUS_LEVELS.has(rawStatus)
      ? rawStatus
      : text
        ? "clear"
        : "unclear";
    return { text, status };
  };

  const rawList = Array.isArray(parsed.medications) ? parsed.medications : [];
  const medications = rawList
    .filter((entry) => entry && typeof entry === "object")
    .map((entry, idx) => {
      const rawConf =
        typeof entry.confidence === "string"
          ? entry.confidence.trim().toLowerCase()
          : "";
      const confidence = CONFIDENCE_LEVELS.has(rawConf) ? rawConf : "low";

      const rawStatus =
        typeof entry.status === "string"
          ? entry.status.trim().toLowerCase()
          : "";
      const status = STATUS_LEVELS.has(rawStatus)
        ? rawStatus
        : confidence === "low"
          ? "unclear"
          : "clear";

      const lineNumber =
        Number.isInteger(entry.lineNumber) && entry.lineNumber > 0
          ? entry.lineNumber
          : idx + 1;

      const rawText = toPlainString(entry.rawText);
      const medication = toPlainString(entry.medication) || rawText;

      return {
        lineNumber,
        rawText,
        medication,
        strength: toNullableString(entry.strength),
        instructions: toNullableString(entry.instructions),
        frequencyInterpreted: toNullableString(entry.frequencyInterpreted),
        notes: toNullableString(entry.notes),
        confidence,
        status
      };
    });

  return {
    patientName: normalizeHeaderField(parsed.patientName),
    listDate: normalizeHeaderField(parsed.listDate),
    medications,
    overallNotes: toNullableString(parsed.overallNotes)
  };
}

/**
 * Parses and sanitizes single-page Infusion Form JSON defensively.
 * Coerces missing values to null/empty arrays and defaults circleCertainty to "uncertain".
 */
export function parseIvInfusionJson(rawText) {
  const parsed = extractJsonObjectFromText(rawText);

  const rawHeader =
    parsed.header && typeof parsed.header === "object" ? parsed.header : {};
  const rawVitals =
    parsed.vitals && typeof parsed.vitals === "object" ? parsed.vitals : {};

  const unclearFields = Array.isArray(parsed.unclearFields)
    ? Array.from(
        new Set(
          parsed.unclearFields
            .map((item) => toNullableString(item))
            .filter(Boolean)
        )
      )
    : [];

  const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
  const rows = rawRows
    .filter((entry) => entry && typeof entry === "object")
    .map((entry, idx) => {
      const rawSource =
        typeof entry.rowSource === "string"
          ? entry.rowSource.trim().toLowerCase()
          : "";
      const rowSource = ROW_SOURCES.has(rawSource) ? rawSource : "circled";

      const rawCertainty =
        typeof entry.circleCertainty === "string"
          ? entry.circleCertainty.trim().toLowerCase()
          : "";
      // Default to "uncertain" when missing or invalid so reviewers never miss faint marks
      const circleCertainty = CIRCLE_CERTAINTIES.has(rawCertainty)
        ? rawCertainty
        : "uncertain";

      const rowUnclear = Array.isArray(entry.unclearFields)
        ? Array.from(
            new Set(
              entry.unclearFields
                .map((col) => (typeof col === "string" ? col.trim() : ""))
                .filter((col) => ROW_COLUMN_KEYS.has(col))
            )
          )
        : [];

      const rowNumber =
        Number.isInteger(entry.rowNumber) && entry.rowNumber > 0
          ? entry.rowNumber
          : idx + 1;

      return {
        rowNumber,
        startTime: toNullableString(entry.startTime),
        medication: toNullableString(entry.medication),
        dose: toNullableString(entry.dose),
        route: toNullableString(entry.route),
        waste: toNullableString(entry.waste),
        comments: toNullableString(entry.comments),
        stopTime: toNullableString(entry.stopTime),
        rowSource,
        circleCertainty,
        unclearFields: rowUnclear,
        rowNotes: toNullableString(entry.rowNotes),
        nsCombo: Boolean(entry.nsCombo),
        nsVolume: toNullableString(entry.nsVolume),
        circledValues: {
          medication: toNullableString(entry.circledValues?.medication),
          dose: toNullableString(entry.circledValues?.dose),
          route: toNullableString(entry.circledValues?.route)
        }
      };
    });

  return {
    isIvInfusionForm: Boolean(parsed.isIvInfusionForm),
    formTitle: toNullableString(parsed.formTitle),
    header: {
      approved: toNullableString(rawHeader.approved),
      accountNumber: toNullableString(rawHeader.accountNumber),
      patientName: toNullableString(rawHeader.patientName),
      dob: toNullableString(rawHeader.dob),
      dateOfService: toNullableString(rawHeader.dateOfService)
    },
    vitals: {
      bp: toNullableString(rawVitals.bp),
      pulse: toNullableString(rawVitals.pulse),
      temp: toNullableString(rawVitals.temp),
      spo2: toNullableString(rawVitals.spo2),
      respirations: toNullableString(rawVitals.respirations),
      weight: toNullableString(rawVitals.weight),
      pain: toNullableString(rawVitals.pain)
    },
    unclearFields,
    marginNotes: toNullableString(parsed.marginNotes),
    notes: toNullableString(parsed.notes),
    pageNotes: toNullableString(parsed.pageNotes),
    rows
  };
}

function validateAndCleanFile(file, maxBytes = MAX_FILE_BYTES) {
  const mediaType = normalizeMediaType(file?.mediaType);
  if (!ALLOWED_MEDIA_TYPES.has(mediaType)) {
    throw new Error("Unsupported file format. Please upload a PDF, PNG, or JPG file.");
  }

  const base64Data = stripDataUrlPrefix(file?.base64Data);
  if (!base64Data) {
    throw new Error("The selected file could not be read. Please choose the file again.");
  }

  const estimatedBytes = Math.ceil((base64Data.length * 3) / 4);
  if (estimatedBytes > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`File exceeds the ${limitMb} MB limit. Please upload a smaller file.`);
  }

  return { mediaType, base64Data };
}

/**
 * Builds the Google Gemini REST API payload for a Patient Intake form.
 */
export function buildGeminiPayload(file) {
  const { mediaType, base64Data } = validateAndCleanFile(file, MAX_FILE_BYTES);
  return {
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: mediaType,
              data: base64Data
            }
          },
          {
            text: EXTRACTION_PROMPT
          }
        ]
      }
    ],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0
    }
  };
}

/**
 * Builds the Google Gemini REST API payload for a handwritten Medication List.
 */
export function buildMedicationPayload(file) {
  const { mediaType, base64Data } = validateAndCleanFile(file, MAX_FILE_BYTES);
  return {
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: mediaType,
              data: base64Data
            }
          },
          {
            text: MEDICATION_EXTRACTION_PROMPT
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: MEDICATION_RESPONSE_SCHEMA
    }
  };
}

/**
 * Builds the Google Gemini REST API payload for ONE rendered infusion form page (JPEG).
 */
export function buildIvInfusionPayload(pageImageBase64, mediaType = "image/jpeg") {
  const cleaned = validateAndCleanFile(
    { mediaType, base64Data: pageImageBase64 },
    MAX_PAGE_IMAGE_BYTES
  );
  return {
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: cleaned.mediaType,
              data: cleaned.base64Data
            }
          },
          {
            text: IV_INFUSION_EXTRACTION_PROMPT
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: IV_INFUSION_RESPONSE_SCHEMA
    }
  };
}

/**
 * Maps Gemini HTTP error status codes to clear user-facing panel messages.
 */
export function mapGeminiHttpError(status, modelName, apiMessage = "") {
  const cleanModel = modelName || DEFAULT_GEMINI_MODEL;

  if (status === 400) {
    return apiMessage
      ? `Bad request or invalid file (400): ${apiMessage}`
      : "Bad request or invalid file (400). Verify the PDF or image is readable and try again.";
  }
  if (status === 401 || status === 403) {
    return "Invalid Gemini API key or missing permission (403). Check your key in Extension Options.";
  }
  if (status === 404) {
    return `Gemini model "${cleanModel}" was not found (404). Update the model name in Extension Options.`;
  }
  if (status === 429) {
    return "Gemini free-tier rate limit reached (429). Please wait a moment and retry extraction.";
  }
  if (status >= 500) {
    return `Google Gemini service is temporarily busy or unavailable (HTTP ${status}). Please retry shortly.`;
  }
  return apiMessage
    ? `Gemini extraction failed (HTTP ${status}): ${apiMessage}`
    : `Gemini extraction failed (HTTP ${status}). Please retry.`;
}

function parseRetryDelaySeconds(retryAfterHeader, apiMessage, errorBody) {
  if (typeof retryAfterHeader === "string" && retryAfterHeader.trim()) {
    const numeric = Number(retryAfterHeader.trim());
    if (Number.isFinite(numeric) && numeric >= 0) return numeric;
  }

  const details = Array.isArray(errorBody?.error?.details)
    ? errorBody.error.details
    : [];
  for (const detail of details) {
    if (typeof detail?.retryDelay === "string") {
      const match = detail.retryDelay.match(/([\d.]+)\s*s/i);
      if (match) {
        const secs = Number(match[1]);
        if (Number.isFinite(secs)) return secs;
      }
    }
  }

  if (typeof apiMessage === "string") {
    const secMatch = apiMessage.match(/retry\s*(?:in|after)?\s*([\d.]+)\s*(?:s|sec|seconds)/i);
    if (secMatch) {
      const secs = Number(secMatch[1]);
      if (Number.isFinite(secs)) return secs;
    }
  }

  return null;
}

/**
 * Detects whether an HTTP 429 response indicates an exhausted daily quota.
 * @param {number} status
 * @param {string} [apiMessage]
 * @param {number | null} [retryDelaySeconds]
 */
export function isDailyQuotaError(status, apiMessage = "", retryDelaySeconds = null) {
  if (status !== 429) return false;
  if (typeof apiMessage === "string" && /perday/i.test(apiMessage)) {
    return true;
  }
  if (typeof retryDelaySeconds === "number" && retryDelaySeconds > 120) {
    return true;
  }
  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGeminiOnce(modelName, apiKey, payload) {
  const endpoint = buildGeminiEndpoint(modelName);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } catch (networkErr) {
    clearTimeout(timeoutId);
    if (networkErr && networkErr.name === "AbortError") {
      const err = new Error("Extraction timed out after 45 seconds. Check your connection and try again.");
      err.retryable = false;
      throw err;
    }
    const err = new Error("Network error: could not reach the Google Gemini API. Check connectivity and host permissions.");
    err.retryable = false;
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let apiMessage = "";
    let errBody = null;
    try {
      errBody = await response.json();
      if (typeof errBody?.error?.message === "string") {
        apiMessage = errBody.error.message;
      }
    } catch {
      // Ignore non-JSON error body
    }

    const rawBodyText = errBody ? JSON.stringify(errBody) : apiMessage;
    const retryAfterHeader = response.headers?.get?.("retry-after") || null;
    const retryDelaySeconds = parseRetryDelaySeconds(retryAfterHeader, apiMessage, errBody);
    const dailyQuota = isDailyQuotaError(response.status, rawBodyText, retryDelaySeconds);

    const err = new Error(
      dailyQuota
        ? "Daily free limit reached. Download what is done or resume later"
        : mapGeminiHttpError(response.status, modelName, apiMessage)
    );
    err.status = response.status;
    err.retryDelaySeconds = retryDelaySeconds;
    err.dailyQuota = dailyQuota;
    if (dailyQuota) {
      err.code = "DAILY_QUOTA_EXCEEDED";
    }
    err.retryable = !dailyQuota && (response.status === 429 || response.status === 503);
    throw err;
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("Received an unreadable response from the Gemini API.");
  }

  const firstCandidate = Array.isArray(body?.candidates) ? body.candidates[0] : null;
  const rawText = firstCandidate?.content?.parts?.[0]?.text;

  if (typeof rawText !== "string" || !rawText.trim()) {
    const blockReason = body?.promptFeedback?.blockReason || firstCandidate?.finishReason;
    if (blockReason && blockReason !== "STOP") {
      throw new Error(`Gemini did not return extracted text (reason: ${blockReason}). Please retry with a clearer photo.`);
    }
    throw new Error("Gemini response did not include extracted text. Please retry.");
  }

  return rawText;
}

/**
 * Calls primaryModel once; if HTTP 429 or 503 occurs and fallbackModel differs,
 * retries ONCE with fallbackModel, then surfaces the error.
 */
async function callGeminiWithFallback(primaryModel, fallbackModel, apiKey, payload) {
  const cleanPrimary = cleanModelName(primaryModel, DEFAULT_GEMINI_MODEL);
  const cleanFallback = cleanModelName(fallbackModel, DEFAULT_FALLBACK_MODEL);

  try {
    return await callGeminiOnce(cleanPrimary, apiKey, payload);
  } catch (primaryErr) {
    const shouldFallback =
      primaryErr?.retryable === true &&
      cleanFallback &&
      cleanFallback !== cleanPrimary;

    if (!shouldFallback) {
      throw primaryErr;
    }

    return await callGeminiOnce(cleanFallback, apiKey, payload);
  }
}

/**
 * Swappable extraction provider entry point for Patient Intake forms.
 */
export async function extractPatientData(file) {
  const stored = await chrome.storage.local.get([
    "geminiApiKey",
    "geminiModel",
    "fallbackModel"
  ]);
  const apiKey = typeof stored.geminiApiKey === "string" ? stored.geminiApiKey.trim() : "";

  if (!apiKey) {
    const err = new Error("No Gemini API key configured. Open Extension Options to add your key.");
    err.code = "MISSING_API_KEY";
    throw err;
  }

  const payload = buildGeminiPayload(file);
  const primaryModel = cleanModelName(stored.geminiModel, DEFAULT_GEMINI_MODEL);
  const fallbackModel = cleanModelName(stored.fallbackModel, DEFAULT_FALLBACK_MODEL);
  const rawText = await callGeminiWithFallback(primaryModel, fallbackModel, apiKey, payload);
  return parseExtractionJson(rawText);
}

/**
 * Extraction entry point for handwritten Medication Lists.
 */
export async function extractMedicationList(file) {
  const stored = await chrome.storage.local.get([
    "geminiApiKey",
    "medicationModel",
    "fallbackModel"
  ]);
  const apiKey = typeof stored.geminiApiKey === "string" ? stored.geminiApiKey.trim() : "";

  if (!apiKey) {
    const err = new Error("No Gemini API key configured. Open Extension Options to add your key.");
    err.code = "MISSING_API_KEY";
    throw err;
  }

  const payload = buildMedicationPayload(file);
  const primaryModel = cleanModelName(stored.medicationModel, DEFAULT_MEDICATION_MODEL);
  const fallbackModel = cleanModelName(stored.fallbackModel, DEFAULT_FALLBACK_MODEL);
  const rawText = await callGeminiWithFallback(primaryModel, fallbackModel, apiKey, payload);
  return parseMedicationJson(rawText);
}

/**
 * Extraction entry point for ONE page of a bulk Infusion Form PDF/image.
 *
 * Free-tier retry rules:
 * - On daily-quota 429 ("PerDay" or retry delay > 120s): stop immediately with DAILY_QUOTA_EXCEEDED.
 * - On per-minute 429: wait 60s and retry ONCE.
 * - On 503: wait 10s and retry ONCE.
 */
export async function extractIvInfusionPage(pageImageBase64, pageNumber, options = {}) {
  const stored = await chrome.storage.local.get([
    "geminiApiKey",
    "bulkModel",
    "rescanModel",
    "phiConsentAccepted"
  ]);

  const apiKey = typeof stored.geminiApiKey === "string" ? stored.geminiApiKey.trim() : "";
  if (!apiKey) {
    const err = new Error("No Gemini API key configured. Open Extension Options to add your key.");
    err.code = "MISSING_API_KEY";
    throw err;
  }

  if (options.enforceConsent && !stored.phiConsentAccepted) {
    const err = new Error("Acknowledge the PHI cloud processing notice before extracting.");
    err.code = "CONSENT_REQUIRED";
    throw err;
  }

  const useRescan = Boolean(options.useRescanModel);
  const modelName = useRescan
    ? cleanModelName(stored.rescanModel, DEFAULT_RESCAN_MODEL)
    : cleanModelName(stored.bulkModel, DEFAULT_BULK_MODEL);

  const retry429Ms =
    typeof options.retry429Ms === "number" && options.retry429Ms >= 0
      ? options.retry429Ms
      : 60000;
  const retry503Ms =
    typeof options.retry503Ms === "number" && options.retry503Ms >= 0
      ? options.retry503Ms
      : 10000;

  const payload = buildIvInfusionPayload(pageImageBase64, "image/jpeg");

  let rawText;
  try {
    rawText = await callGeminiOnce(modelName, apiKey, payload);
  } catch (err) {
    if (err?.dailyQuota || err?.code === "DAILY_QUOTA_EXCEEDED") {
      throw err;
    }
    if (err?.status === 429) {
      await sleep(retry429Ms);
      rawText = await callGeminiOnce(modelName, apiKey, payload);
    } else if (err?.status === 503) {
      await sleep(retry503Ms);
      rawText = await callGeminiOnce(modelName, apiKey, payload);
    } else {
      throw err;
    }
  }

  const parsed = parseIvInfusionJson(rawText);
  return {
    pageNumber: Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1,
    modelUsed: modelName,
    ...parsed
  };
}

// --- Chrome Offscreen Document Management (Local pdf.js Rendering) ---

let creatingOffscreenPromise = null;

async function ensureOffscreenDocument() {
  if (typeof chrome === "undefined" || !chrome.offscreen) {
    throw new Error("Chrome Offscreen API is unavailable in this browser version.");
  }

  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl]
    });
    if (existing.length > 0) {
      return;
    }
  }

  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return;
  }

  creatingOffscreenPromise = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ["BLOBS"],
      justification: "Render uploaded PDF infusion forms into canvas page images locally using pdf.js."
    })
    .finally(() => {
      creatingOffscreenPromise = null;
    });

  await creatingOffscreenPromise;
}

function sendToOffscreen(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ ...payload, target: "offscreen" }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false, error: "No response from offscreen PDF renderer." });
    });
  });
}

function uint8ArrayToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

// Guard Chrome extension runtime listeners so this module can also be imported in unit tests
if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string" || message.target === "offscreen") {
      return false;
    }

    if (message.type === "GET_SETTINGS") {
      chrome.storage.local
        .get([
          "geminiApiKey",
          "geminiModel",
          "medicationModel",
          "fallbackModel",
          "bulkModel",
          "rescanModel",
          "pageDelaySeconds",
          "maxPagesPerRun",
          "dateFormat",
          "phiConsentAccepted"
        ])
        .then((stored) => {
          sendResponse({
            ok: true,
            settings: {
              hasApiKey: Boolean(stored.geminiApiKey && String(stored.geminiApiKey).trim()),
              geminiModel: cleanModelName(stored.geminiModel, DEFAULT_GEMINI_MODEL),
              medicationModel: cleanModelName(stored.medicationModel, DEFAULT_MEDICATION_MODEL),
              fallbackModel: cleanModelName(stored.fallbackModel, DEFAULT_FALLBACK_MODEL),
              bulkModel: cleanModelName(stored.bulkModel, DEFAULT_BULK_MODEL),
              rescanModel: cleanModelName(stored.rescanModel, DEFAULT_RESCAN_MODEL),
              pageDelaySeconds: clampInteger(
                stored.pageDelaySeconds,
                3,
                60,
                DEFAULT_PAGE_DELAY_SECONDS
              ),
              maxPagesPerRun: clampInteger(
                stored.maxPagesPerRun,
                1,
                200,
                DEFAULT_MAX_PAGES_PER_RUN
              ),
              dateFormat: stored.dateFormat === "DD/MM/YYYY" ? "DD/MM/YYYY" : "MM/DD/YYYY",
              phiConsentAccepted: Boolean(stored.phiConsentAccepted)
            }
          });
        })
        .catch(() => {
          sendResponse({ ok: false, error: "Could not read extension settings." });
        });
      return true;
    }

    if (message.type === "SET_PHI_CONSENT") {
      chrome.storage.local
        .set({ phiConsentAccepted: true })
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false, error: "Could not save consent acknowledgment." }));
      return true;
    }

    if (message.type === "OPEN_OPTIONS_PAGE") {
      if (chrome.runtime.openOptionsPage) {
        chrome.runtime.openOptionsPage();
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "EXTRACT_PATIENT_DATA") {
      extractPatientData(message.file)
        .then((data) => {
          sendResponse({ ok: true, data });
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            code: err?.code || "EXTRACTION_ERROR",
            error: err instanceof Error ? err.message : "Extraction failed."
          });
        });
      return true;
    }

    if (message.type === "EXTRACT_MEDICATION_LIST") {
      extractMedicationList(message.file)
        .then((data) => {
          sendResponse({ ok: true, data });
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            code: err?.code || "EXTRACTION_ERROR",
            error: err instanceof Error ? err.message : "Medication extraction failed."
          });
        });
      return true;
    }

    if (message.type === "PDF_LOAD_DOCUMENT") {
      ensureOffscreenDocument()
        .then(() =>
          sendToOffscreen({
            type: "OFFSCREEN_LOAD_PDF",
            pdfBase64: message.pdfBase64
          })
        )
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Could not initialize PDF renderer."
          })
        );
      return true;
    }

    if (message.type === "PDF_RENDER_PAGE") {
      ensureOffscreenDocument()
        .then(() =>
          sendToOffscreen({
            type: "OFFSCREEN_RENDER_PAGE",
            sessionId: message.sessionId,
            pageNumber: message.pageNumber
          })
        )
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Could not render PDF page."
          })
        );
      return true;
    }

    if (message.type === "PDF_CLOSE_DOCUMENT") {
      sendToOffscreen({
        type: "OFFSCREEN_CLOSE_PDF",
        sessionId: message.sessionId || null
      })
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: true }));
      return true;
    }

    if (message.type === "EXTRACT_IV_INFUSION_PAGE") {
      extractIvInfusionPage(message.pageImageBase64, message.pageNumber, {
        useRescanModel: Boolean(message.useRescanModel),
        enforceConsent: true
      })
        .then((data) => {
          sendResponse({ ok: true, data });
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            code: err?.code || "EXTRACTION_ERROR",
            status: err?.status || null,
            error: err instanceof Error ? err.message : "Infusion form extraction failed."
          });
        });
      return true;
    }

    if (message.type === "DOWNLOAD_MEDICATION_DOCX") {
      try {
        const bytes = buildMedicationDocxBytes(message.docData);
        const base64 = uint8ArrayToBase64(bytes);
        const dataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${base64}`;
        const safeFilename =
          typeof message.filename === "string" && /^Medication_List_[\d_-]+\.docx$/.test(message.filename)
            ? message.filename
            : "Medication_List.docx";

        if (!chrome.downloads || !chrome.downloads.download) {
          sendResponse({ ok: false, error: "Browser downloads API is unavailable." });
          return false;
        }

        chrome.downloads.download(
          { url: dataUrl, filename: safeFilename, saveAs: false },
          () => {
            if (chrome.runtime.lastError) {
              sendResponse({ ok: false, error: chrome.runtime.lastError.message });
            } else {
              sendResponse({ ok: true });
            }
          }
        );
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Could not generate Word document."
        });
      }
      return true;
    }

    if (message.type === "DOWNLOAD_IV_INFUSION_DOCX") {
      try {
        const bytes = buildIvInfusionDocxBytes(message.docData);
        const base64 = uint8ArrayToBase64(bytes);
        const dataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${base64}`;
        const safeFilename =
          typeof message.filename === "string" &&
          /^Infusion_Records_[A-Za-z0-9._-]+_\d+patients\.docx$/.test(message.filename)
            ? message.filename
            : "Infusion_Records.docx";

        if (!chrome.downloads || !chrome.downloads.download) {
          sendResponse({ ok: false, error: "Browser downloads API is unavailable." });
          return false;
        }

        chrome.downloads.download(
          { url: dataUrl, filename: safeFilename, saveAs: false },
          () => {
            if (chrome.runtime.lastError) {
              sendResponse({ ok: false, error: chrome.runtime.lastError.message });
            } else {
              sendResponse({ ok: true });
            }
          }
        );
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Could not generate Word document."
        });
      }
      return true;
    }

    return false;
  });
}

if (typeof chrome !== "undefined" && chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener(async (tab) => {
    if (!tab?.id) return;
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_PANEL" });
    } catch {
      // Tab may not have content script injected (e.g. chrome:// pages)
    }
  });
}
