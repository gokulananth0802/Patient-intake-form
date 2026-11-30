export type ConfidenceLevel = "high" | "medium" | "low";
export type DateFormatOption = "MM/DD/YYYY" | "DD/MM/YYYY";
export type PatientFieldKey =
  | "name"
  | "dateOfBirth"
  | "allergies"
  | "currentMedications"
  | "reasonForVisit";

export interface PatientExtractionResult {
  name: string | null;
  dateOfBirth: string | null;
  dateOfBirthISO: string | null;
  allergies: string | null;
  currentMedications: string | null;
  reasonForVisit: string | null;
  confidence: Record<PatientFieldKey, ConfidenceLevel>;
  notes?: string;
}

export interface FillReportItem {
  key: PatientFieldKey;
  label: string;
  status: "filled" | "missing" | "skipped";
  reason: string;
}

export interface SampleDocumentPreset {
  id: string;
  title: string;
  fileName: string;
  mediaType: "application/pdf" | "image/png" | "image/jpeg";
  sizeBytes: number;
  summary: string;
  rawDocumentText: string;
  extraction: PatientExtractionResult;
}

export const PATIENT_FIELD_META: ReadonlyArray<{
  key: PatientFieldKey;
  label: string;
  multiline: boolean;
  placeholder: string;
}> = [
  { key: "name", label: "Name", multiline: false, placeholder: "Full patient name" },
  { key: "dateOfBirth", label: "Date of birth", multiline: false, placeholder: "MM/DD/YYYY" },
  { key: "allergies", label: "Allergies", multiline: false, placeholder: "None or list allergies" },
  { key: "currentMedications", label: "Current medications", multiline: true, placeholder: "Medications and dosages" },
  { key: "reasonForVisit", label: "Reason for visit", multiline: true, placeholder: "Chief complaint / reason" }
];

export const SAMPLE_PRESETS: ReadonlyArray<SampleDocumentPreset> = [
  {
    id: "daniel-hughes",
    title: "Daniel Hughes (Sample Intake PDF)",
    fileName: "daniel-hughes-intake-form.pdf",
    mediaType: "application/pdf",
    sizeBytes: 184320,
    summary: "Printed intake form with ambiguous DOB (04/12/1985)",
    rawDocumentText: [
      "Patient Intake Form",
      "Name: Daniel Hughes",
      "Date of birth: 04/12/1985",
      "Allergies: penicillin",
      "Current medications: Lisinopril 10mg daily",
      "Reason for visit: persistent cough 2 weeks"
    ].join("\n"),
    extraction: {
      name: "Daniel Hughes",
      dateOfBirth: "04/12/1985",
      dateOfBirthISO: null,
      allergies: "penicillin",
      currentMedications: "Lisinopril 10mg daily",
      reasonForVisit: "persistent cough 2 weeks",
      confidence: {
        name: "high",
        dateOfBirth: "medium",
        allergies: "high",
        currentMedications: "high",
        reasonForVisit: "high"
      },
      notes: "Date of birth \"04/12/1985\" could be April 12 or December 4; dateOfBirthISO returned as null for clinician verification."
    }
  },
  {
    id: "handwritten-partial",
    title: "Elena Morales (Handwritten Scan JPG)",
    fileName: "morales-handwritten-intake.jpg",
    mediaType: "image/jpeg",
    sizeBytes: 412640,
    summary: "Low-confidence cursive medications & illegible allergies",
    rawDocumentText: [
      "Patient Intake Form (Handwritten)",
      "Name: Elena Morales",
      "Date of birth: 08/24/1972",
      "Allergies: [smudged / illegible]",
      "Current medications: Metformin 500mg BID (faint ink)",
      "Reason for visit: routine diabetes follow-up & numbness in feet"
    ].join("\n"),
    extraction: {
      name: "Elena Morales",
      dateOfBirth: "08/24/1972",
      dateOfBirthISO: "1972-08-24",
      allergies: null,
      currentMedications: "Metformin 500mg BID",
      reasonForVisit: "routine diabetes follow-up & numbness in feet",
      confidence: {
        name: "high",
        dateOfBirth: "high",
        allergies: "low",
        currentMedications: "low",
        reasonForVisit: "medium"
      },
      notes: "Allergies line was smudged and left null rather than guessed. Verify Metformin dosage against pharmacy chart."
    }
  }
];

export type MedicationStatus = "clear" | "unclear";

export interface MedicationHeaderField {
  text: string | null;
  status: MedicationStatus;
}

export interface MedicationRow {
  lineNumber: number;
  rawText: string;
  medication: string;
  strength: string | null;
  instructions: string | null;
  frequencyInterpreted: string | null;
  notes: string | null;
  confidence: ConfidenceLevel;
  status: MedicationStatus;
}

export interface MedicationExtractionResult {
  patientName: MedicationHeaderField;
  listDate: MedicationHeaderField;
  medications: MedicationRow[];
  overallNotes: string | null;
}

export interface MedicationSamplePreset {
  id: string;
  title: string;
  fileName: string;
  mediaType: "application/pdf" | "image/png" | "image/jpeg";
  sizeBytes: number;
  summary: string;
  extraction: MedicationExtractionResult;
}

export const MEDICATION_SAMPLE_PRESETS: ReadonlyArray<MedicationSamplePreset> = [
  {
    id: "handwritten-med-list",
    title: "Handwritten Medication Photo (Poor Cursive)",
    fileName: "handwritten-med-list-photo.jpg",
    mediaType: "image/jpeg",
    sizeBytes: 642880,
    summary: "Slanted cursive on ruled paper with unclear dose, 1/2 tablet, and margin arrow",
    extraction: {
      patientName: { text: "Margaret O'Connor", status: "clear" },
      listDate: { text: "10/08/26", status: "unclear" },
      medications: [
        {
          lineNumber: 1,
          rawText: "Lisinopril 10 mg - 1 daily AM",
          medication: "Lisinopril",
          strength: "10 mg",
          instructions: "1 daily AM",
          frequencyInterpreted: "once daily in the morning",
          notes: "Tick mark in left margin",
          confidence: "high",
          status: "clear"
        },
        {
          lineNumber: 2,
          rawText: "Metoprolol tart 25mg - 1/2 tab twice a day",
          medication: "Metoprolol tartrate",
          strength: "25 mg",
          instructions: "1/2 tab twice a day",
          frequencyInterpreted: "twice daily",
          notes: "Arrow pointing to 1/2 tab",
          confidence: "medium",
          status: "clear"
        },
        {
          lineNumber: 3,
          rawText: "Glipizide 5mg? - 2 twice a day w/ meals",
          medication: "Glipizide",
          strength: "5 mg",
          instructions: "2 twice a day w/ meals",
          frequencyInterpreted: "twice daily with meals",
          notes: "Strength smudged; dashed underline beneath dose",
          confidence: "low",
          status: "unclear"
        },
        {
          lineNumber: 4,
          rawText: "Atorvastin 20mg 1 qhs",
          medication: "Atorvastatin",
          strength: "20 mg",
          instructions: "1 qhs",
          frequencyInterpreted: "once daily at bedtime",
          notes: "Spelling corrected from 'Atorvastin'",
          confidence: "high",
          status: "clear"
        },
        {
          lineNumber: 5,
          rawText: "Furosemid [smudged] mg - prn swelling",
          medication: "Furosemide",
          strength: null,
          instructions: "prn swelling",
          frequencyInterpreted: "as needed for swelling",
          notes: "Strength illegible (ink smudge); circled in margin",
          confidence: "low",
          status: "unclear"
        }
      ],
      overallNotes:
        "Photographed at a slight angle on ruled paper. Verify the list date (08 vs 09), Glipizide strength, and Furosemide strength against pharmacy bottles. Line 2 has an arrow pointing to '1/2 tab'."
    }
  },
  {
    id: "typed-med-list",
    title: "Clear Typed Medication List (PDF)",
    fileName: "typed-medications-summary.pdf",
    mediaType: "application/pdf",
    sizeBytes: 148900,
    summary: "Clean printed medication summary with 3 high-confidence rows",
    extraction: {
      patientName: { text: "Daniel Hughes", status: "clear" },
      listDate: { text: "03/15/2026", status: "clear" },
      medications: [
        {
          lineNumber: 1,
          rawText: "Lisinopril 10mg daily",
          medication: "Lisinopril",
          strength: "10 mg",
          instructions: "1 tablet daily",
          frequencyInterpreted: "once daily",
          notes: null,
          confidence: "high",
          status: "clear"
        },
        {
          lineNumber: 2,
          rawText: "Atorvastatin 20mg nightly",
          medication: "Atorvastatin",
          strength: "20 mg",
          instructions: "1 tablet nightly",
          frequencyInterpreted: "once daily at night",
          notes: null,
          confidence: "high",
          status: "clear"
        },
        {
          lineNumber: 3,
          rawText: "Metformin 500mg 1 twice daily with food",
          medication: "Metformin",
          strength: "500 mg",
          instructions: "1 twice daily with food",
          frequencyInterpreted: "twice daily with meals",
          notes: null,
          confidence: "high",
          status: "clear"
        }
      ],
      overallNotes: "Printed list; all lines clearly legible."
    }
  },
  {
    id: "non-medication-image",
    title: "Non-Medication Image (0 Rows)",
    fileName: "blank-waiting-room-photo.png",
    mediaType: "image/png",
    sizeBytes: 98400,
    summary: "Simulates an unreadable or non-medication image returning 0 rows",
    extraction: {
      patientName: { text: null, status: "unclear" },
      listDate: { text: null, status: "unclear" },
      medications: [],
      overallNotes: "No handwritten or printed medication entries found in the uploaded image."
    }
  }
];

export function formatMedicationDocxFilename(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `Medication_List_${yyyy}-${mm}-${dd}_${hh}${min}.docx`;
}

const ALLOWED_EXTENSIONS = /\.(pdf|png|jpe?g)$/i;
const ALLOWED_MIME = new Set(["application/pdf", "image/png", "image/jpeg", "image/jpg"]);
export const MAX_INTAKE_FILE_BYTES = 10 * 1024 * 1024;

export function validateIntakeFile(file: {
  name: string;
  type?: string;
  size: number;
}): { ok: true; mediaType: string } | { ok: false; error: string } {
  const name = file.name || "";
  const rawType = (file.type || "").trim().toLowerCase();

  let mediaType = "";
  if (rawType && ALLOWED_MIME.has(rawType)) {
    mediaType = rawType === "image/jpg" ? "image/jpeg" : rawType;
  } else if (name.toLowerCase().endsWith(".pdf")) {
    mediaType = "application/pdf";
  } else if (name.toLowerCase().endsWith(".png")) {
    mediaType = "image/png";
  } else if (name.toLowerCase().endsWith(".jpg") || name.toLowerCase().endsWith(".jpeg")) {
    mediaType = "image/jpeg";
  }

  if (!mediaType || !ALLOWED_EXTENSIONS.test(name)) {
    return {
      ok: false,
      error: "Unsupported file type. Please choose a PDF, PNG, or JPG file."
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      error: "Selected file appears to be empty."
    };
  }

  if (file.size > MAX_INTAKE_FILE_BYTES) {
    return {
      ok: false,
      error: "File exceeds the 10 MB limit. Please upload a smaller intake form."
    };
  }

  return { ok: true, mediaType };
}

// --- Infusion Forms (Bulk) Types, Validation & Realistic Sample Presets ---

export type InfusionRowSource = "circled" | "handwritten_added" | "circled_and_handwritten";
export type InfusionCircleCertainty = "clear" | "uncertain";

export interface InfusionMedicationRow {
  rowNumber: number;
  startTime: string | null;
  medication: string | null;
  dose: string | null;
  route: string | null;
  waste: string | null;
  comments: string | null;
  stopTime: string | null;
  rowSource: InfusionRowSource;
  circleCertainty: InfusionCircleCertainty;
  unclearFields: string[];
  rowNotes: string | null;
  nsCombo: boolean;
  nsVolume: string | null;
  circledValues: {
    medication: string | null;
    dose: string | null;
    route: string | null;
  };
}

export interface InfusionPageExtraction {
  pageNumber: number;
  isIvInfusionForm: boolean;
  formTitle: string | null;
  header: {
    approved: string | null;
    accountNumber: string | null;
    patientName: string | null;
    dob: string | null;
    dateOfService: string | null;
  };
  vitals: {
    bp: string | null;
    pulse: string | null;
    temp: string | null;
    spo2: string | null;
    respirations: string | null;
    weight: string | null;
    pain: string | null;
  };
  unclearFields: string[];
  marginNotes: string | null;
  notes: string | null;
  pageNotes: string | null;
  rows: InfusionMedicationRow[];
}

export interface InfusionBatchSamplePreset {
  id: string;
  title: string;
  fileName: string;
  mediaType: "application/pdf" | "image/png" | "image/jpeg";
  sizeBytes: number;
  summary: string;
  pages: InfusionPageExtraction[];
}

export const MAX_INFUSION_FILE_BYTES = 50 * 1024 * 1024;

export function validateInfusionFile(file: {
  name: string;
  type?: string;
  size: number;
}): { ok: true; mediaType: string } | { ok: false; error: string } {
  const name = file.name || "";
  const rawType = (file.type || "").trim().toLowerCase();

  let mediaType = "";
  if (rawType && ALLOWED_MIME.has(rawType)) {
    mediaType = rawType === "image/jpg" ? "image/jpeg" : rawType;
  } else if (name.toLowerCase().endsWith(".pdf")) {
    mediaType = "application/pdf";
  } else if (name.toLowerCase().endsWith(".png")) {
    mediaType = "image/png";
  } else if (name.toLowerCase().endsWith(".jpg") || name.toLowerCase().endsWith(".jpeg")) {
    mediaType = "image/jpeg";
  }

  if (!mediaType || !ALLOWED_EXTENSIONS.test(name)) {
    return {
      ok: false,
      error: "Unsupported file type. Please choose a PDF, PNG, or JPG file."
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      error: "Selected file appears to be empty."
    };
  }

  if (file.size > MAX_INFUSION_FILE_BYTES) {
    return {
      ok: false,
      error: "File exceeds the 50 MB limit for bulk infusion forms."
    };
  }

  return { ok: true, mediaType };
}

export const INFUSION_SAMPLE_PRESETS: ReadonlyArray<InfusionBatchSamplePreset> = [
  {
    id: "infusion-batch-mixed",
    title: "3-Page Mixed Infusion Batch (IV + MVI + Cover Sheet)",
    fileName: "infusion-clinic-batch-04-14-2026.pdf",
    mediaType: "application/pdf",
    sizeBytes: 3420800,
    summary: "Page 1: IV INFUSION (circled + handwritten row), Page 2: MVI INFUSION (faint circle + differing date), Page 3: non-form cover sheet",
    pages: [
      {
        pageNumber: 1,
        isIvInfusionForm: true,
        formTitle: "IV INFUSION",
        header: {
          approved: "Yes - Dr. Patel",
          accountNumber: "ACC-88412",
          patientName: "Robert Alvarez",
          dob: "09/18/1961",
          dateOfService: "04/14/2026"
        },
        vitals: {
          bp: "128/76",
          pulse: "74",
          temp: "98.4",
          spo2: "98%",
          respirations: "16",
          weight: "184 lb",
          pain: "1/10"
        },
        unclearFields: [],
        marginNotes: "Right AC 20G PIV intact, no erythema",
        notes: "Patient tolerated infusion well; discharged home in stable condition.",
        pageNotes: "3 given medication rows identified (2 pencil-circled, 1 handwritten added row).",
        rows: [
          {
            rowNumber: 1,
            startTime: "09:10",
            medication: "Diphenhydramine",
            dose: "25mg",
            route: "IVP",
            waste: "0",
            comments: "Pre-med",
            stopTime: "09:15",
            rowSource: "circled",
            circleCertainty: "clear",
            unclearFields: [],
            rowNotes: "Circled 25mg out of 12.5mg/25mg/50mg and IVP out of IVP/IVPB",
            nsCombo: false,
            nsVolume: null,
            circledValues: { medication: "Diphenhydramine", dose: "25mg", route: "IVP" }
          },
          {
            rowNumber: 2,
            startTime: "09:20",
            medication: "NS",
            dose: "100ML",
            route: "IVPB",
            waste: null,
            comments: "Diluent",
            stopTime: "10:20",
            rowSource: "circled",
            circleCertainty: "clear",
            unclearFields: [],
            rowNotes: "Circled 100ML out of 100ML/50ML",
            nsCombo: false,
            nsVolume: null,
            circledValues: { medication: null, dose: "100ML", route: "IVPB" }
          },
          {
            rowNumber: 3,
            startTime: "10:25",
            medication: "Ondansetron",
            dose: "4mg",
            route: "IVP",
            waste: "0",
            comments: "Added PRN nausea",
            stopTime: "10:28",
            rowSource: "handwritten_added",
            circleCertainty: "clear",
            unclearFields: [],
            rowNotes: "Handwritten row added at bottom of table",
            nsCombo: false,
            nsVolume: null,
            circledValues: { medication: null, dose: null, route: null }
          }
        ]
      },
      {
        pageNumber: 2,
        isIvInfusionForm: true,
        formTitle: "MVI INFUSION",
        header: {
          approved: "Yes",
          accountNumber: "ACC-88419",
          patientName: "Sandra Kim",
          dob: "02/03/1978",
          dateOfService: "04/13/2026"
        },
        vitals: {
          bp: "116/72",
          pulse: "68",
          temp: "98.1",
          spo2: "99%",
          respirations: "14",
          weight: "136 lb",
          pain: "0/10"
        },
        unclearFields: ["temp"],
        marginNotes: "Top margin: Hold zinc next visit per MD",
        notes: "No adverse reaction observed during multivitamin infusion.",
        pageNotes: "Row 2 has a very faint pencil oval around Saline/10mL; verify against original scan.",
        rows: [
          {
            rowNumber: 1,
            startTime: "11:00",
            medication: "Multivitamin (MVI-12)",
            dose: "10mL",
            route: "IVPB",
            waste: "0",
            comments: "In 250mL NS",
            stopTime: "12:00",
            rowSource: "circled",
            circleCertainty: "clear",
            unclearFields: [],
            rowNotes: "Single-option row circled in pencil",
            nsCombo: false,
            nsVolume: null,
            circledValues: { medication: null, dose: "10mL", route: "IVPB" }
          },
          {
            rowNumber: 2,
            startTime: "12:05",
            medication: "Saline",
            dose: "10mL",
            route: "IVP",
            waste: null,
            comments: "Line flush",
            stopTime: "12:06",
            rowSource: "circled",
            circleCertainty: "uncertain",
            unclearFields: ["stopTime"],
            rowNotes: "Very light graphite circle around Saline out of Heparin/Saline",
            nsCombo: false,
            nsVolume: null,
            circledValues: { medication: "Saline", dose: "10mL", route: "IVP" }
          }
        ]
      },
      {
        pageNumber: 3,
        isIvInfusionForm: false,
        formTitle: null,
        header: {
          approved: null,
          accountNumber: null,
          patientName: null,
          dob: null,
          dateOfService: null
        },
        vitals: {
          bp: null,
          pulse: null,
          temp: null,
          spo2: null,
          respirations: null,
          weight: null,
          pain: null
        },
        unclearFields: [],
        marginNotes: null,
        notes: null,
        pageNotes: "Fax cover sheet / batch separator page — does not contain infusion header, vitals, or medication table.",
        rows: []
      }
    ]
  },
  {
    id: "infusion-single-image",
    title: "1-Page Infusion Scan (JPG)",
    fileName: "iv-infusion-single-scan.jpg",
    mediaType: "image/jpeg",
    sizeBytes: 912400,
    summary: "Single color JPG scan with 2 circled rows (Heparin/Saline + NS diluent)",
    pages: [
      {
        pageNumber: 1,
        isIvInfusionForm: true,
        formTitle: "IV INFUSION",
        header: {
          approved: "Yes",
          accountNumber: "ACC-90104",
          patientName: "Marcus Vance",
          dob: "11/29/1954",
          dateOfService: "04/14/2026"
        },
        vitals: {
          bp: "134/82",
          pulse: "78",
          temp: "98.6",
          spo2: "97%",
          respirations: "18",
          weight: "202 lb",
          pain: "2/10"
        },
        unclearFields: [],
        marginNotes: "Port-a-Cath accessed with 20G Huber needle",
        notes: "Flushed per protocol after infusion.",
        pageNotes: "2 circled rows extracted; 5 uncircled printed rows omitted.",
        rows: [
          {
            rowNumber: 1,
            startTime: "13:15",
            medication: "NS",
            dose: "50ML",
            route: "IVPB",
            waste: null,
            comments: "Secondary flush",
            stopTime: "13:45",
            rowSource: "circled",
            circleCertainty: "clear",
            unclearFields: [],
            rowNotes: "Circled 50ML out of 100ML/50ML",
            nsCombo: false,
            nsVolume: null,
            circledValues: { medication: null, dose: "50ML", route: "IVPB" }
          },
          {
            rowNumber: 2,
            startTime: "13:50",
            medication: "Heparin",
            dose: "500 units",
            route: "IVP",
            waste: "0",
            comments: "Port lock",
            stopTime: "13:52",
            rowSource: "circled",
            circleCertainty: "clear",
            unclearFields: [],
            rowNotes: "Circled Heparin out of Heparin/Saline",
            nsCombo: false,
            nsVolume: null,
            circledValues: { medication: "Heparin", dose: "500 units", route: "IVP" }
          }
        ]
      }
    ]
  }
];

/**
 * Generates a synthetic 600px color preview scan on a browser canvas so
 * "Show page image" works cleanly in the sandbox without external image URLs.
 */
export function generateSampleInfusionThumbnail(page: InfusionPageExtraction): string {
  if (typeof document === "undefined") return "";
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 760;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  // Warm paper background (color preserved)
  ctx.fillStyle = "#fdfcf9";
  ctx.fillRect(0, 0, 600, 760);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 12, 576, 736);

  if (!page.isIvInfusionForm) {
    ctx.fillStyle = "#334155";
    ctx.font = "bold 20px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("CLINIC BATCH COVER SHEET", 300, 180);
    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#64748b";
    ctx.fillText(`Page ${page.pageNumber} — Not an infusion record form`, 300, 215);
    return canvas.toDataURL("image/jpeg", 0.85);
  }

  // Printed heading
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 20px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(page.formTitle || "INFUSION RECORD", 300, 48);

  // Margin note in blue ink
  if (page.marginNotes) {
    ctx.save();
    ctx.fillStyle = "#1d4ed8";
    ctx.font = "italic 12px sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(page.marginNotes.slice(0, 48), 572, 28);
    ctx.restore();
  }

  // Header box
  ctx.textAlign = "left";
  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = 1;
  ctx.strokeRect(24, 64, 552, 64);
  ctx.font = "12px sans-serif";
  ctx.fillStyle = "#334155";
  ctx.fillText(`Approved: ${page.header.approved || "—"}`, 34, 86);
  ctx.fillText(`Account #: ${page.header.accountNumber || "—"}`, 220, 86);
  ctx.fillText(`DOS: ${page.header.dateOfService || "—"}`, 420, 86);
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 13px sans-serif";
  ctx.fillText(`Name: ${page.header.patientName || "—"}`, 34, 114);
  ctx.font = "12px sans-serif";
  ctx.fillText(`DOB: ${page.header.dob || "—"}`, 420, 114);

  // Vitals strip
  ctx.strokeRect(24, 140, 552, 42);
  ctx.fillStyle = "#334155";
  ctx.font = "11px sans-serif";
  ctx.fillText(
    `B/P: ${page.vitals.bp || "—"}   Pulse: ${page.vitals.pulse || "—"}   Temp: ${page.vitals.temp || "—"}   SpO2: ${page.vitals.spo2 || "—"}   Resp: ${page.vitals.respirations || "—"}   Wt: ${page.vitals.weight || "—"}   Pain: ${page.vitals.pain || "—"}`,
    34,
    166
  );

  // Medication table header
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(24, 198, 552, 26);
  ctx.strokeRect(24, 198, 552, 340);
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 11px sans-serif";
  ctx.fillText("Start", 32, 215);
  ctx.fillText("Medication", 92, 215);
  ctx.fillText("Dose", 242, 215);
  ctx.fillText("Route", 322, 215);
  ctx.fillText("Comments", 386, 215);
  ctx.fillText("Stop", 522, 215);

  let y = 246;
  page.rows.forEach((row) => {
    ctx.strokeStyle = "#cbd5e1";
    ctx.beginPath();
    ctx.moveTo(24, y + 12);
    ctx.lineTo(576, y + 12);
    ctx.stroke();

    const isHandwritten = row.rowSource === "handwritten_added";
    ctx.fillStyle = isHandwritten ? "#1e3a8a" : "#0f172a";
    ctx.font = isHandwritten ? "italic 12px sans-serif" : "12px sans-serif";
    ctx.fillText(row.startTime || "", 32, y);
    ctx.fillText((row.medication || "").slice(0, 22), 92, y);
    ctx.fillText((row.dose || "").slice(0, 12), 242, y);
    ctx.fillText((row.route || "").slice(0, 8), 322, y);
    ctx.fillText((row.comments || "").slice(0, 20), 386, y);
    ctx.fillText(row.stopTime || "", 522, y);

    // Draw realistic graphite pencil oval around circled rows
    if (row.rowSource !== "handwritten_added") {
      ctx.save();
      ctx.strokeStyle =
        row.circleCertainty === "uncertain"
          ? "rgba(100, 116, 139, 0.42)"
          : "rgba(51, 65, 85, 0.78)";
      ctx.lineWidth = row.circleCertainty === "uncertain" ? 1.4 : 2.1;
      ctx.beginPath();
      ctx.ellipse(148, y - 4, 62, 13, -0.04, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(268, y - 4, 34, 12, 0.05, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    y += 38;
  });

  // Uncircled dummy printed rows (not given)
  const unused = [
    ["", "Heparin / Saline", "100u / 10mL", "IVP"],
    ["", "Acetaminophen", "650mg / 1000mg", "PO"]
  ];
  unused.forEach(([st, med, dose, route]) => {
    if (y > 515) return;
    ctx.fillStyle = "#64748b";
    ctx.font = "11.5px sans-serif";
    ctx.fillText(st, 32, y);
    ctx.fillText(med, 92, y);
    ctx.fillText(dose, 242, y);
    ctx.fillText(route, 322, y);
    y += 34;
  });

  // Notes area
  ctx.strokeStyle = "#64748b";
  ctx.strokeRect(24, 558, 552, 140);
  ctx.fillStyle = "#334155";
  ctx.font = "bold 11.5px sans-serif";
  ctx.fillText("Notes:", 34, 578);
  ctx.fillStyle = "#1e293b";
  ctx.font = "italic 12px sans-serif";
  ctx.fillText((page.notes || "").slice(0, 74), 34, 602);

  return canvas.toDataURL("image/jpeg", 0.86);
}

type DateParts =
  | { kind: "iso"; year: number; month: number; day: number }
  | { kind: "slash"; first: number; second: number; year: number };

export function parseNumericDateParts(raw: string | null | undefined): DateParts | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();

  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { kind: "iso", year, month, day };
    }
    return null;
  }

  const slashMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    if (first >= 1 && first <= 31 && second >= 1 && second <= 31) {
      return { kind: "slash", first, second, year };
    }
  }
  return null;
}

export function isAmbiguousDate(raw: string | null | undefined): boolean {
  const parts = parseNumericDateParts(raw);
  if (!parts || parts.kind !== "slash") return false;
  return parts.first <= 12 && parts.second <= 12 && parts.first !== parts.second;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function resolveDateForField(
  rawDate: string | null | undefined,
  isoDate: string | null | undefined,
  dateFormat: DateFormatOption,
  isDateInput: boolean
): string | null {
  const raw = typeof rawDate === "string" ? rawDate.trim() : "";
  const iso =
    typeof isoDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())
      ? isoDate.trim()
      : null;

  if (isDateInput) {
    if (iso) return iso;
    const parts = parseNumericDateParts(raw);
    if (!parts) return null;
    if (parts.kind === "iso") {
      return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
    }
    let month: number;
    let day: number;
    if (parts.first > 12 && parts.second <= 12) {
      day = parts.first;
      month = parts.second;
    } else if (parts.second > 12 && parts.first <= 12) {
      month = parts.first;
      day = parts.second;
    } else if (dateFormat === "DD/MM/YYYY") {
      day = parts.first;
      month = parts.second;
    } else {
      month = parts.first;
      day = parts.second;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${parts.year}-${pad2(month)}-${pad2(day)}`;
  }

  if (!raw && iso) {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      return dateFormat === "DD/MM/YYYY" ? `${m[3]}/${m[2]}/${m[1]}` : `${m[2]}/${m[3]}/${m[1]}`;
    }
  }

  const parts = parseNumericDateParts(raw);
  if (!parts) return raw;
  if (parts.kind === "iso") {
    return dateFormat === "DD/MM/YYYY"
      ? `${pad2(parts.day)}/${pad2(parts.month)}/${parts.year}`
      : `${pad2(parts.month)}/${pad2(parts.day)}/${parts.year}`;
  }

  if (parts.first > 12 && parts.second <= 12) {
    return dateFormat === "DD/MM/YYYY"
      ? `${pad2(parts.first)}/${pad2(parts.second)}/${parts.year}`
      : `${pad2(parts.second)}/${pad2(parts.first)}/${parts.year}`;
  }
  if (parts.second > 12 && parts.first <= 12) {
    return dateFormat === "DD/MM/YYYY"
      ? `${pad2(parts.second)}/${pad2(parts.first)}/${parts.year}`
      : `${pad2(parts.first)}/${pad2(parts.second)}/${parts.year}`;
  }

  return raw;
}

export function matchSelectOptionValue(
  options: ReadonlyArray<{ value: string; text: string }>,
  targetValue: string
): string | null {
  const needle = targetValue.trim().toLowerCase();
  if (!needle) return null;
  const exactVal = options.find((o) => o.value.trim().toLowerCase() === needle);
  if (exactVal) return exactVal.value;
  const exactText = options.find((o) => o.text.trim().toLowerCase() === needle);
  if (exactText) return exactText.value;
  const partial = options.find((o) => o.text.trim().toLowerCase().includes(needle));
  return partial ? partial.value : null;
}

// --- Browser DOM Automation Helpers (matching extension/content.js 1-to-1) ---

export function findFirstMatchingElement(selectors: ReadonlyArray<string>): HTMLElement | null {
  for (const selector of selectors) {
    if (!selector) continue;
    try {
      const el = document.querySelector<HTMLElement>(selector);
      if (el) return el;
    } catch {
      // Skip invalid CSS selector
    }
  }
  return null;
}

export function waitForField(
  selectors: ReadonlyArray<string>,
  timeoutMs = 3000
): Promise<HTMLElement | null> {
  const immediate = findFirstMatchingElement(selectors);
  if (immediate) return Promise.resolve(immediate);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (el: HTMLElement | null) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      resolve(el);
    };

    const observer = new MutationObserver(() => {
      const found = findFirstMatchingElement(selectors);
      if (found) finish(found);
    });

    observer.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["id", "name", "class", "type"]
    });

    const timer = setTimeout(() => {
      finish(findFirstMatchingElement(selectors));
    }, timeoutMs);
  });
}

export function setControlledFieldValue(
  element: HTMLElement,
  rawValue: string
): { ok: true } | { ok: false; reason: string } {
  let valueToSet = rawValue;

  if (element instanceof HTMLSelectElement) {
    const options = Array.from(element.options).map((o) => ({
      value: o.value,
      text: o.textContent || ""
    }));
    const matched = matchSelectOptionValue(options, valueToSet);
    if (matched === null) {
      return { ok: false, reason: "no matching option" };
    }
    valueToSet = matched;
  }

  let setter: ((v: string) => void) | undefined;
  if (element instanceof HTMLTextAreaElement) {
    setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  } else if (element instanceof HTMLSelectElement) {
    setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  } else if (element instanceof HTMLInputElement) {
    setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  }

  if (setter) {
    setter.call(element, valueToSet);
  } else if ("value" in element) {
    (element as HTMLInputElement).value = valueToSet;
  }

  element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  element.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  element.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
  element.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));

  return { ok: true };
}

export function highlightFilledField(element: HTMLElement, durationMs = 1500): void {
  const prevOutline = element.style.outline;
  const prevOutlineOffset = element.style.outlineOffset;
  const prevTransition = element.style.transition;

  element.style.transition = "outline-color 180ms ease";
  element.style.outline = "2px solid #16a34a";
  element.style.outlineOffset = "2px";

  setTimeout(() => {
    element.style.outline = prevOutline;
    element.style.outlineOffset = prevOutlineOffset;
    element.style.transition = prevTransition;
  }, durationMs);
}
