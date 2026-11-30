import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FIELD_SELECTORS } from "../../extension/selectors.js";
import {
  buildIvInfusionDocx,
  buildMedicationDocx,
  formatIvInfusionDocxFilename
} from "../../extension/docx-builder.js";
import { EXTENSION_PANEL_CSS } from "../utils/extensionBundle";
import {
  DateFormatOption,
  FillReportItem,
  INFUSION_SAMPLE_PRESETS,
  InfusionCircleCertainty,
  InfusionPageExtraction,
  InfusionRowSource,
  MEDICATION_SAMPLE_PRESETS,
  MedicationExtractionResult,
  MedicationRow,
  MedicationStatus,
  PATIENT_FIELD_META,
  PatientExtractionResult,
  PatientFieldKey,
  SAMPLE_PRESETS,
  formatMedicationDocxFilename,
  generateSampleInfusionThumbnail,
  highlightFilledField,
  isAmbiguousDate,
  resolveDateForField,
  setControlledFieldValue,
  validateInfusionFile,
  validateIntakeFile,
  waitForField
} from "../utils/extensionLogic";

type PanelTab = "intake" | "medication" | "infusion";

interface SelectedFileMeta {
  name: string;
  size: number;
  mediaType: string;
  presetId?: string;
}

interface EditableMedRow {
  uid: string;
  lineNumber: number;
  rawText: string;
  medication: string;
  strength: string;
  instructions: string;
  frequencyInterpreted: string;
  notes: string;
  confidence: "high" | "medium" | "low";
  status: MedicationStatus;
  verified: boolean;
}

interface EditableInfusionRow {
  uid: string;
  rowNumber: number;
  startTime: string;
  medication: string;
  dose: string;
  route: string;
  waste: string;
  comments: string;
  stopTime: string;
  rowSource: InfusionRowSource;
  circleCertainty: InfusionCircleCertainty;
  keptConfirmed: boolean;
  verified: boolean;
  unclearFields: string[];
  rowNotes: string;
  nsCombo?: boolean;
  nsVolume?: string;
  circledValues?: {
    medication: string | null;
    dose: string | null;
    route: string | null;
  };
}

interface EditableInfusionPage {
  pageNumber: number;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  rescanning: boolean;
  errorMessage: string;
  isIvInfusionForm: boolean;
  includeInWord: boolean;
  verified: boolean;
  expanded: boolean;
  showThumbnail: boolean;
  thumbnailDataUrl: string;
  formTitle: string;
  header: {
    approved: string;
    accountNumber: string;
    patientName: string;
    dob: string;
    dateOfService: string;
  };
  vitals: {
    bp: string;
    pulse: string;
    temp: string;
    spo2: string;
    respirations: string;
    weight: string;
    pain: string;
  };
  unclearFields: string[];
  marginNotes: string;
  notes: string;
  pageNotes: string;
  rows: EditableInfusionRow[];
}

export interface LiveShadowPanelProps {
  hasApiKey: boolean;
  dateFormat: DateFormatOption;
  phiConsentAccepted: boolean;
  onAcceptConsent: () => void;
  onOpenOptions: () => void;
  pendingPresetRequest: { id: string; nonce: number } | null;
  pendingMedicationPresetRequest: { id: string; nonce: number } | null;
  pendingInfusionPresetRequest: { id: string; nonce: number } | null;
}

const EMPTY_VALUES: Record<PatientFieldKey, string> = {
  name: "",
  dateOfBirth: "",
  allergies: "",
  currentMedications: "",
  reasonForVisit: ""
};

const INFUSION_HEADER_FIELDS = [
  { key: "approved", label: "Approved", placeholder: "Approved" },
  { key: "accountNumber", label: "Account #", placeholder: "Account #" },
  { key: "patientName", label: "Name", placeholder: "Patient name" },
  { key: "dob", label: "DOB", placeholder: "MM/DD/YYYY" }
] as const;

const INFUSION_VITALS_FIELDS = [
  { key: "bp", label: "B/P", placeholder: "120/80" },
  { key: "pulse", label: "Pulse", placeholder: "72" },
  { key: "temp", label: "Temp", placeholder: "98.6" },
  { key: "spo2", label: "SpO2", placeholder: "99%" },
  { key: "respirations", label: "Respirations", placeholder: "16" },
  { key: "weight", label: "Weight", placeholder: "lb / kg" },
  { key: "pain", label: "Pain", placeholder: "0/10" }
] as const;

const INFUSION_ROW_COLS = [
  { key: "startTime", label: "Start time", placeholder: "09:00" },
  { key: "medication", label: "Medication", placeholder: "Medication" },
  { key: "dose", label: "Dose", placeholder: "Dose" },
  { key: "route", label: "Route", placeholder: "Route" },
  { key: "waste", label: "Waste", placeholder: "Waste" },
  { key: "comments", label: "Comments", placeholder: "Comments" },
  { key: "stopTime", label: "Stop time", placeholder: "10:00" }
] as const;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toEditableMedRows(rows: MedicationRow[]): EditableMedRow[] {
  return rows.map((row, idx) => ({
    uid: `med-${idx}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    lineNumber: row.lineNumber || idx + 1,
    rawText: row.rawText || "",
    medication: row.medication || "",
    strength: row.strength ?? "",
    instructions: row.instructions ?? "",
    frequencyInterpreted: row.frequencyInterpreted ?? "",
    notes: row.notes ?? "",
    confidence: row.confidence || "low",
    status: row.status || (row.confidence === "low" ? "unclear" : "clear"),
    verified: false
  }));
}

function createPendingInfusionPage(pageNumber: number): EditableInfusionPage {
  return {
    pageNumber,
    status: "pending",
    rescanning: false,
    errorMessage: "",
    isIvInfusionForm: true,
    includeInWord: true,
    verified: false,
    expanded: false,
    showThumbnail: false,
    thumbnailDataUrl: "",
    formTitle: "",
    header: {
      approved: "",
      accountNumber: "",
      patientName: "",
      dob: "",
      dateOfService: ""
    },
    vitals: {
      bp: "",
      pulse: "",
      temp: "",
      spo2: "",
      respirations: "",
      weight: "",
      pain: ""
    },
    unclearFields: [],
    marginNotes: "",
    notes: "",
    pageNotes: "",
    rows: []
  };
}

function mapExtractionToEditablePage(
  extraction: InfusionPageExtraction,
  thumbnailDataUrl: string
): EditableInfusionPage {
  const isForm = Boolean(extraction.isIvInfusionForm);
  return {
    pageNumber: extraction.pageNumber,
    status: isForm ? "done" : "skipped",
    rescanning: false,
    errorMessage: "",
    isIvInfusionForm: isForm,
    includeInWord: isForm,
    verified: false,
    expanded: false,
    showThumbnail: false,
    thumbnailDataUrl,
    formTitle: extraction.formTitle ?? "",
    header: {
      approved: extraction.header.approved ?? "",
      accountNumber: extraction.header.accountNumber ?? "",
      patientName: extraction.header.patientName ?? "",
      dob: extraction.header.dob ?? "",
      dateOfService: extraction.header.dateOfService ?? ""
    },
    vitals: {
      bp: extraction.vitals.bp ?? "",
      pulse: extraction.vitals.pulse ?? "",
      temp: extraction.vitals.temp ?? "",
      spo2: extraction.vitals.spo2 ?? "",
      respirations: extraction.vitals.respirations ?? "",
      weight: extraction.vitals.weight ?? "",
      pain: extraction.vitals.pain ?? ""
    },
    unclearFields: [...extraction.unclearFields],
    marginNotes: extraction.marginNotes ?? "",
    notes: extraction.notes ?? "",
    pageNotes: extraction.pageNotes ?? "",
    rows: extraction.rows.map((r, idx) => ({
      uid: `inf-${extraction.pageNumber}-${idx}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      rowNumber: r.rowNumber || idx + 1,
      startTime: r.startTime ?? "",
      medication: r.medication ?? "",
      dose: r.dose ?? "",
      route: r.route ?? "",
      waste: r.waste ?? "",
      comments: r.comments ?? "",
      stopTime: r.stopTime ?? "",
      rowSource: r.rowSource || "circled",
      circleCertainty: r.circleCertainty === "clear" ? "clear" : "uncertain",
      keptConfirmed: false,
      verified: false,
      unclearFields: [...r.unclearFields],
      rowNotes: r.rowNotes ?? "",
      nsCombo: Boolean(r.nsCombo),
      nsVolume: r.nsVolume ?? "",
      circledValues: r.circledValues
    }))
  };
}

export function LiveShadowPanel({
  hasApiKey,
  dateFormat,
  phiConsentAccepted,
  onAcceptConsent,
  onOpenOptions,
  pendingPresetRequest,
  pendingMedicationPresetRequest,
  pendingInfusionPresetRequest
}: LiveShadowPanelProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [shadowMount, setShadowMount] = useState<HTMLDivElement | null>(null);

  const [activeTab, setActiveTab] = useState<PanelTab>("intake");
  const [collapsed, setCollapsed] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const dragRef = useRef<{ offsetX: number; offsetY: number } | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const reportRef = useRef<HTMLDivElement | null>(null);

  // --- Tab 1: Patient intake state ---
  const [selectedFile, setSelectedFile] = useState<SelectedFileMeta | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [filling, setFilling] = useState(false);
  const [extracted, setExtracted] = useState<PatientExtractionResult | null>(null);
  const [editedValues, setEditedValues] = useState<Record<PatientFieldKey, string>>(EMPTY_VALUES);
  const [dobEditedManually, setDobEditedManually] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusKind, setStatusKind] = useState<"idle" | "error" | "success">("idle");
  const [fillReport, setFillReport] = useState<FillReportItem[]>([]);
  const [missingKeys, setMissingKeys] = useState<PatientFieldKey[]>([]);

  // --- Tab 2: Medication list state ---
  const [medFile, setMedFile] = useState<SelectedFileMeta | null>(null);
  const [medDragOver, setMedDragOver] = useState(false);
  const [medExtracting, setMedExtracting] = useState(false);
  const [medExtracted, setMedExtracted] = useState<MedicationExtractionResult | null>(null);
  const [medPatientName, setMedPatientName] = useState("");
  const [medPatientNameStatus, setMedPatientNameStatus] = useState<MedicationStatus>("clear");
  const [medListDate, setMedListDate] = useState("");
  const [medListDateStatus, setMedListDateStatus] = useState<MedicationStatus>("clear");
  const [medRows, setMedRows] = useState<EditableMedRow[]>([]);
  const [medOverallNotes, setMedOverallNotes] = useState("");
  const [medStatusMessage, setMedStatusMessage] = useState("");
  const [medStatusKind, setMedStatusKind] = useState<"idle" | "error" | "success">("idle");

  // --- Tab 3: Infusion forms (bulk) state ---
  const [infFile, setInfFile] = useState<(SelectedFileMeta & { pageCount: number }) | null>(null);
  const [infDragOver, setInfDragOver] = useState(false);
  const [infRunning, setInfRunning] = useState(false);
  const infCancelRef = useRef(false);
  const [infCurrentPage, setInfCurrentPage] = useState(0);
  const [infCommonDos, setInfCommonDos] = useState("");
  const [infCommonDosManual, setInfCommonDosManual] = useState(false);
  const [infPages, setInfPages] = useState<EditableInfusionPage[]>([]);
  const [infStatusMessage, setInfStatusMessage] = useState("");
  const [infStatusKind, setInfStatusKind] = useState<"idle" | "error" | "success">("idle");

  // Mount real isolated Shadow DOM with extension/panel.css
  useEffect(() => {
    const hostEl = hostRef.current;
    if (!hostEl) return;

    const shadow = hostEl.shadowRoot || hostEl.attachShadow({ mode: "open" });
    shadow.innerHTML = "";

    const styleEl = document.createElement("style");
    styleEl.textContent = EXTENSION_PANEL_CSS;
    shadow.appendChild(styleEl);

    const mountNode = document.createElement("div");
    shadow.appendChild(mountNode);
    setShadowMount(mountNode);

    return () => {
      setShadowMount(null);
    };
  }, []);

  // Wipe in-memory PHI across ALL 3 tabs on page unload
  useEffect(() => {
    const wipe = () => {
      setSelectedFile(null);
      setExtracted(null);
      setEditedValues(EMPTY_VALUES);
      setFillReport([]);
      setMissingKeys([]);

      setMedFile(null);
      setMedExtracted(null);
      setMedPatientName("");
      setMedPatientNameStatus("clear");
      setMedListDate("");
      setMedListDateStatus("clear");
      setMedRows([]);
      setMedOverallNotes("");

      infCancelRef.current = true;
      setInfFile(null);
      setInfPages([]);
      setInfCommonDos("");
      setInfCommonDosManual(false);
    };
    window.addEventListener("pagehide", wipe);
    window.addEventListener("beforeunload", wipe);
    return () => {
      window.removeEventListener("pagehide", wipe);
      window.removeEventListener("beforeunload", wipe);
    };
  }, []);

  useEffect(() => {
    if (fillReport.length > 0 && reportRef.current) {
      reportRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [fillReport]);

  // Load Patient intake sample
  useEffect(() => {
    if (!pendingPresetRequest) return;
    const preset = SAMPLE_PRESETS.find((p) => p.id === pendingPresetRequest.id);
    if (!preset) return;

    setActiveTab("intake");
    setCollapsed(false);
    setSelectedFile({
      name: preset.fileName,
      size: preset.sizeBytes,
      mediaType: preset.mediaType,
      presetId: preset.id
    });
    setFillReport([]);
    setMissingKeys([]);
    setStatusKind("idle");
    setStatusMessage(`Loaded sample file "${preset.fileName}". Click Extract to simulate vision extraction.`);
  }, [pendingPresetRequest]);

  // Load Medication list sample
  useEffect(() => {
    if (!pendingMedicationPresetRequest) return;
    const preset = MEDICATION_SAMPLE_PRESETS.find(
      (p) => p.id === pendingMedicationPresetRequest.id
    );
    if (!preset) return;

    setActiveTab("medication");
    setCollapsed(false);
    setMedFile({
      name: preset.fileName,
      size: preset.sizeBytes,
      mediaType: preset.mediaType,
      presetId: preset.id
    });
    setMedStatusKind("idle");
    setMedStatusMessage(
      `Loaded sample file "${preset.fileName}". Click Extract medications to simulate Gemini extraction.`
    );
  }, [pendingMedicationPresetRequest]);

  // Load Infusion forms bulk sample
  useEffect(() => {
    if (!pendingInfusionPresetRequest) return;
    const preset = INFUSION_SAMPLE_PRESETS.find(
      (p) => p.id === pendingInfusionPresetRequest.id
    );
    if (!preset) return;

    infCancelRef.current = true;
    setActiveTab("infusion");
    setCollapsed(false);
    setInfRunning(false);
    setInfCurrentPage(0);
    setInfCommonDos("");
    setInfCommonDosManual(false);
    setInfFile({
      name: preset.fileName,
      size: preset.sizeBytes,
      mediaType: preset.mediaType,
      presetId: preset.id,
      pageCount: preset.pages.length
    });
    setInfPages(preset.pages.map((p) => createPendingInfusionPage(p.pageNumber)));
    setInfStatusKind("idle");
    setInfStatusMessage(
      `Loaded ${preset.pages.length} ${preset.pages.length === 1 ? "page" : "pages"} from "${preset.fileName}". Click Extract all pages to begin.`
    );
  }, [pendingInfusionPresetRequest]);

  // --- Patient intake handlers ---
  const handleFileInput = (file: File | null | undefined) => {
    if (!file) return;
    const check = validateIntakeFile({ name: file.name, type: file.type, size: file.size });
    if (!check.ok) {
      setSelectedFile(null);
      setStatusKind("error");
      setStatusMessage(check.error);
      return;
    }

    setSelectedFile({ name: file.name, size: file.size, mediaType: check.mediaType });
    setFillReport([]);
    setMissingKeys([]);
    setStatusKind("idle");
    setStatusMessage("File ready. Click Extract to read fields.");
  };

  const handleExtract = async () => {
    if (!selectedFile || extracting) return;
    if (!phiConsentAccepted) {
      setStatusKind("error");
      setStatusMessage("Acknowledge the PHI cloud processing notice before extracting.");
      return;
    }
    if (!hasApiKey) {
      setStatusKind("error");
      setStatusMessage("No Gemini API key configured. Open Extension Options to add your key.");
      return;
    }

    setExtracting(true);
    setStatusKind("idle");
    setStatusMessage("Extracting fields from intake form...");
    setFillReport([]);
    setMissingKeys([]);

    await new Promise((r) => setTimeout(r, 380));

    const matchedPreset =
      SAMPLE_PRESETS.find((p) => p.id === selectedFile.presetId) ||
      (selectedFile.name.toLowerCase().includes("morales")
        ? SAMPLE_PRESETS[1]
        : SAMPLE_PRESETS[0]);

    const data = matchedPreset.extraction;
    setExtracting(false);
    setExtracted(data);
    setDobEditedManually(false);
    setEditedValues({
      name: data.name ?? "",
      dateOfBirth: data.dateOfBirth ?? "",
      allergies: data.allergies ?? "",
      currentMedications: data.currentMedications ?? "",
      reasonForVisit: data.reasonForVisit ?? ""
    });
    setStatusKind("success");
    setStatusMessage("Review extracted values, correct any errors, then click Fill it.");
  };

  const handleFill = async (onlyKeys: PatientFieldKey[] | null) => {
    if (filling) return;
    const keysToProcess: PatientFieldKey[] =
      onlyKeys && onlyKeys.length > 0
        ? onlyKeys
        : PATIENT_FIELD_META.map((f) => f.key);

    setFilling(true);
    setStatusKind("idle");
    setStatusMessage("Locating hospital form fields...");

    const reportByKey = new Map<PatientFieldKey, FillReportItem>(
      fillReport.map((item) => [item.key, item])
    );

    const selectorsMap = FIELD_SELECTORS as Record<PatientFieldKey, string[]>;

    await Promise.all(
      keysToProcess.map(async (key) => {
        const meta = PATIENT_FIELD_META.find((f) => f.key === key);
        const label = meta ? meta.label : key;
        const rawVal = (editedValues[key] || "").trim();

        if (!rawVal) {
          reportByKey.set(key, { key, label, status: "skipped", reason: "empty value" });
          return;
        }

        const selectors = selectorsMap[key] || [];
        const element = await waitForField(selectors, 1800);

        if (!element) {
          reportByKey.set(key, { key, label, status: "missing", reason: "field not found" });
          return;
        }

        let valueToFill = rawVal;
        if (key === "dateOfBirth") {
          const isDateInput =
            element instanceof HTMLInputElement && element.type === "date";
          const isoSource = dobEditedManually
            ? null
            : extracted?.dateOfBirthISO ?? null;
          const resolved = resolveDateForField(rawVal, isoSource, dateFormat, isDateInput);
          if (!resolved) {
            reportByKey.set(key, {
              key,
              label,
              status: "missing",
              reason: "could not format date for input"
            });
            return;
          }
          valueToFill = resolved;
        }

        const result = setControlledFieldValue(element, valueToFill);
        if (!result.ok) {
          reportByKey.set(key, { key, label, status: "missing", reason: result.reason });
          return;
        }

        highlightFilledField(element, 1500);
        reportByKey.set(key, { key, label, status: "filled", reason: "filled" });
      })
    );

    const orderedReport = PATIENT_FIELD_META.map((f) => reportByKey.get(f.key)).filter(
      (item): item is FillReportItem => Boolean(item)
    );
    const missing = orderedReport
      .filter((item) => item.status === "missing")
      .map((item) => item.key);
    const filledCount = orderedReport.filter((item) => item.status === "filled").length;

    setFilling(false);
    setFillReport(orderedReport);
    setMissingKeys(missing);

    if (missing.length > 0) {
      setStatusKind("error");
      setStatusMessage(
        `Filled ${filledCount} field(s); ${missing.length} not found. Verify form and retry.`
      );
    } else if (filledCount > 0) {
      setStatusKind("success");
      setStatusMessage(
        `Filled ${filledCount} field(s). Review the page and click Save manually.`
      );
    } else {
      setStatusKind("idle");
      setStatusMessage("No non-empty fields to fill.");
    }
  };

  const handleClearIntake = () => {
    setSelectedFile(null);
    setExtracted(null);
    setDobEditedManually(false);
    setEditedValues(EMPTY_VALUES);
    setFillReport([]);
    setMissingKeys([]);
    setStatusKind("idle");
    setStatusMessage("Cleared from memory.");
  };

  // --- Medication list handlers ---
  const handleMedFileInput = (file: File | null | undefined) => {
    if (!file) return;
    const check = validateIntakeFile({ name: file.name, type: file.type, size: file.size });
    if (!check.ok) {
      setMedFile(null);
      setMedStatusKind("error");
      setMedStatusMessage(check.error);
      return;
    }

    setMedFile({ name: file.name, size: file.size, mediaType: check.mediaType });
    setMedStatusKind("idle");
    setMedStatusMessage("File ready. Click Extract medications to transcribe.");
  };

  const handleExtractMedications = async () => {
    if (!medFile || medExtracting) return;
    if (!phiConsentAccepted) {
      setMedStatusKind("error");
      setMedStatusMessage("Acknowledge the PHI cloud processing notice before extracting.");
      return;
    }
    if (!hasApiKey) {
      setMedStatusKind("error");
      setMedStatusMessage("No Gemini API key configured. Open Extension Options to add your key.");
      return;
    }

    setMedExtracting(true);
    setMedStatusKind("idle");
    setMedStatusMessage("Preprocessing image & transcribing medications...");

    await new Promise((r) => setTimeout(r, 420));

    const lowerName = medFile.name.toLowerCase();
    const matchedPreset =
      MEDICATION_SAMPLE_PRESETS.find((p) => p.id === medFile.presetId) ||
      (lowerName.includes("blank") || lowerName.includes("empty")
        ? MEDICATION_SAMPLE_PRESETS[2]
        : lowerName.includes("typed")
          ? MEDICATION_SAMPLE_PRESETS[1]
          : MEDICATION_SAMPLE_PRESETS[0]);

    const data = matchedPreset.extraction;
    setMedExtracting(false);
    setMedExtracted(data);
    setMedPatientName(data.patientName?.text ?? "");
    setMedPatientNameStatus(data.patientName?.status ?? "clear");
    setMedListDate(data.listDate?.text ?? "");
    setMedListDateStatus(data.listDate?.status ?? "clear");
    setMedRows(toEditableMedRows(data.medications));
    setMedOverallNotes(data.overallNotes ?? "");

    if (data.medications.length === 0) {
      setMedStatusKind("error");
      setMedStatusMessage("No medications detected. Try a clearer photo");
    } else {
      const unclearCount = data.medications.filter(
        (m) => m.status === "unclear" || m.confidence === "low"
      ).length;
      setMedStatusKind("success");
      setMedStatusMessage(
        unclearCount > 0
          ? `Extracted ${data.medications.length} row(s) (${unclearCount} marked unclear). Verify amber rows before downloading.`
          : `Extracted ${data.medications.length} row(s). Review every row against the original before downloading.`
      );
    }
  };

  const handleUpdateMedRow = (
    uid: string,
    field: keyof Pick<
      EditableMedRow,
      "medication" | "strength" | "instructions" | "frequencyInterpreted" | "notes"
    >,
    value: string
  ) => {
    setMedRows((prev) =>
      prev.map((row) => (row.uid === uid ? { ...row, [field]: value } : row))
    );
  };

  const handleAddMedRow = () => {
    setMedRows((prev) => [
      ...prev,
      {
        uid: `med-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        lineNumber: prev.length + 1,
        rawText: "",
        medication: "",
        strength: "",
        instructions: "",
        frequencyInterpreted: "",
        notes: "",
        confidence: "medium",
        status: "clear",
        verified: false
      }
    ]);
  };

  const handleToggleMedVerified = (uid: string) => {
    setMedRows((prev) =>
      prev.map((row) => (row.uid === uid ? { ...row, verified: !row.verified } : row))
    );
  };

  const handleDeleteMedRow = (uid: string) => {
    setMedRows((prev) => prev.filter((row) => row.uid !== uid));
  };

  const handleClearMedications = () => {
    setMedFile(null);
    setMedExtracted(null);
    setMedPatientName("");
    setMedPatientNameStatus("clear");
    setMedListDate("");
    setMedListDateStatus("clear");
    setMedRows([]);
    setMedOverallNotes("");
    setMedStatusKind("idle");
    setMedStatusMessage("Cleared medication list from memory.");
  };

  const handleDownloadWordDocx = () => {
    if (medRows.length === 0) return;

    try {
      const filename = formatMedicationDocxFilename(new Date());
      const docPayload = {
        patientName: {
          text: medPatientName.trim() || null,
          status: medPatientNameStatus
        },
        listDate: {
          text: medListDate.trim() || null,
          status: medListDateStatus
        },
        generatedOn: new Date().toLocaleString(),
        sourceFileName: medFile?.name || "Uploaded medication list",
        medications: medRows.map((row, index) => ({
          lineNumber: index + 1,
          rawText: row.rawText,
          medication: row.medication,
          strength: row.strength || null,
          instructions: row.instructions || null,
          frequencyInterpreted: row.frequencyInterpreted || null,
          notes: row.notes || null,
          confidence: row.confidence,
          status: row.status
        })),
        overallNotes: medOverallNotes.trim() || null
      };

      const blob = buildMedicationDocx(docPayload);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      setMedStatusKind("success");
      setMedStatusMessage("Word document downloaded.");
    } catch (err) {
      setMedStatusKind("error");
      setMedStatusMessage(
        err instanceof Error ? err.message : "Could not generate Word document."
      );
    }
  };

  // --- Infusion forms (bulk) handlers (NEVER touch FIELD_SELECTORS or host EHR fields) ---
  const getInfusionPresetForFile = (fileMeta: SelectedFileMeta) => {
    return (
      INFUSION_SAMPLE_PRESETS.find((p) => p.id === fileMeta.presetId) ||
      (fileMeta.mediaType === "application/pdf"
        ? INFUSION_SAMPLE_PRESETS[0]
        : INFUSION_SAMPLE_PRESETS[1])
    );
  };

  const handleInfFileInput = (file: File | null | undefined) => {
    if (!file) return;
    const check = validateInfusionFile({ name: file.name, type: file.type, size: file.size });
    if (!check.ok) {
      setInfStatusKind("error");
      setInfStatusMessage(check.error);
      return;
    }

    const isPdf = check.mediaType === "application/pdf";
    const preset = isPdf ? INFUSION_SAMPLE_PRESETS[0] : INFUSION_SAMPLE_PRESETS[1];
    const pageCount = preset.pages.length;

    infCancelRef.current = true;
    setInfRunning(false);
    setInfCurrentPage(0);
    setInfCommonDos("");
    setInfCommonDosManual(false);
    setInfFile({
      name: file.name,
      size: file.size,
      mediaType: check.mediaType,
      presetId: preset.id,
      pageCount
    });
    setInfPages(preset.pages.map((p) => createPendingInfusionPage(p.pageNumber)));
    setInfStatusKind("idle");
    setInfStatusMessage(
      `Loaded ${pageCount} ${pageCount === 1 ? "page" : "pages"}. Click Extract all pages to begin.`
    );
  };

  const handleRunInfusionBatch = async (resumeOnly: boolean) => {
    if (!infFile || infRunning) return;
    if (!phiConsentAccepted) {
      setInfStatusKind("error");
      setInfStatusMessage("Acknowledge the PHI cloud processing notice before extracting.");
      return;
    }
    if (!hasApiKey) {
      setInfStatusKind("error");
      setInfStatusMessage("No Gemini API key configured. Open Extension Options to add your key.");
      return;
    }

    const preset = getInfusionPresetForFile(infFile);
    const targetPageNumbers = infPages
      .filter((p) => (resumeOnly ? p.status === "pending" : p.status === "pending" || p.status === "failed"))
      .map((p) => p.pageNumber);

    if (targetPageNumbers.length === 0) {
      setInfStatusKind("idle");
      setInfStatusMessage("All pages have already been processed.");
      return;
    }

    setInfRunning(true);
    infCancelRef.current = false;
    setInfStatusKind("idle");

    let discoveredDos = infCommonDos;
    let doneCount = infPages.filter((p) => p.status === "done").length;

    for (let i = 0; i < targetPageNumbers.length; i++) {
      if (infCancelRef.current) break;

      const pageNum = targetPageNumbers[i];
      setInfCurrentPage(pageNum);
      setInfStatusMessage(`Extracting page ${pageNum} of ${infPages.length}...`);
      setInfPages((prev) =>
        prev.map((p) => (p.pageNumber === pageNum ? { ...p, status: "running" } : p))
      );

      await new Promise((r) => setTimeout(r, 260));
      if (infCancelRef.current) {
        setInfPages((prev) =>
          prev.map((p) => (p.pageNumber === pageNum ? { ...p, status: "pending" } : p))
        );
        break;
      }

      const samplePage =
        preset.pages.find((sp) => sp.pageNumber === pageNum) || preset.pages[0];
      const thumbUrl = generateSampleInfusionThumbnail(samplePage);
      const mapped = mapExtractionToEditablePage(samplePage, thumbUrl);
      if (mapped.status === "done") {
        doneCount++;
        if (doneCount === 1) {
          mapped.expanded = true;
        }
        if (!infCommonDosManual && !discoveredDos.trim() && mapped.header.dateOfService.trim()) {
          discoveredDos = mapped.header.dateOfService.trim();
          setInfCommonDos(discoveredDos);
        }
      }

      setInfPages((prev) =>
        prev.map((p) => (p.pageNumber === pageNum ? mapped : p))
      );
    }

    setInfRunning(false);
    setInfCurrentPage(0);

    if (infCancelRef.current) {
      setInfStatusKind("idle");
      setInfStatusMessage("Cancelled. Download what is done or click Resume remaining pages.");
    } else {
      setInfStatusKind("success");
      setInfStatusMessage(
        `Extracted ${doneCount} infusion ${doneCount === 1 ? "form" : "forms"}. Review every patient before downloading.`
      );
    }
    infCancelRef.current = false;
  };

  const handleRescanInfusionPage = async (pageNumber: number) => {
    if (!infFile || infRunning) return;
    setInfPages((prev) =>
      prev.map((p) => (p.pageNumber === pageNumber ? { ...p, rescanning: true } : p))
    );
    setInfStatusKind("idle");
    setInfStatusMessage(`Re-scanning page ${pageNumber} with stronger model...`);

    await new Promise((r) => setTimeout(r, 340));

    setInfPages((prev) =>
      prev.map((p) => {
        if (p.pageNumber !== pageNumber) return p;
        return {
          ...p,
          rescanning: false,
          expanded: true,
          unclearFields: [],
          pageNotes: p.pageNotes
            ? `${p.pageNotes} (Re-scanned with stronger model.)`
            : "Re-scanned with stronger model."
        };
      })
    );
    setInfStatusKind("success");
    setInfStatusMessage(`Page ${pageNumber} re-scanned with stronger model. Review updated values.`);
  };

  const handleClearInfusion = () => {
    infCancelRef.current = true;
    setInfRunning(false);
    setInfCurrentPage(0);
    setInfFile(null);
    setInfPages([]);
    setInfCommonDos("");
    setInfCommonDosManual(false);
    setInfStatusKind("idle");
    setInfStatusMessage("Cleared infusion forms from memory.");
  };

  const handleDownloadInfusionDocx = () => {
    const included = infPages.filter(
      (p) => p.includeInWord && p.status === "done" && p.isIvInfusionForm
    );
    if (included.length === 0) return;

    try {
      const commonDate = infCommonDos.trim();
      const filename = formatIvInfusionDocxFilename(commonDate, included.length);
      const docData = {
        dateOfService: commonDate,
        patients: included.map((p) => ({
          pageNumber: p.pageNumber,
          formTitle: p.formTitle,
          header: {
            approved: p.header.approved,
            accountNumber: p.header.accountNumber,
            patientName: p.header.patientName,
            dob: p.header.dob,
            dateOfService: commonDate || p.header.dateOfService
          },
          vitals: { ...p.vitals },
          unclearFields: [...p.unclearFields],
          marginNotes: p.marginNotes,
          notes: p.notes,
          rows: p.rows.map((r, idx) => ({
            rowNumber: idx + 1,
            startTime: r.startTime,
            medication: r.medication,
            dose: r.dose,
            route: r.route,
            waste: r.waste,
            comments: r.comments,
            stopTime: r.stopTime,
            rowSource: r.rowSource,
            circleCertainty: r.circleCertainty,
            unclearFields: [...r.unclearFields],
            rowNotes: r.rowNotes
          }))
        }))
      };

      const blob = buildIvInfusionDocx(docData);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      setInfStatusKind("success");
      setInfStatusMessage(
        `Downloaded ${filename} (${included.length} ${included.length === 1 ? "patient" : "patients"}).`
      );
    } catch (err) {
      setInfStatusKind("error");
      setInfStatusMessage(
        err instanceof Error ? err.message : "Could not generate Word document."
      );
    }
  };

  // --- Drag handlers ---
  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    if (!panelRef.current) return;
    const rect = panelRef.current.getBoundingClientRect();
    dragRef.current = {
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current || !panelRef.current) return;
    const maxLeft = Math.max(8, window.innerWidth - panelRef.current.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - panelRef.current.offsetHeight - 8);
    const left = Math.min(Math.max(8, e.clientX - dragRef.current.offsetX), maxLeft);
    const top = Math.min(Math.max(8, e.clientY - dragRef.current.offsetY), maxTop);
    setPosition({ left, top });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const hasAnyIntakeValue =
    Boolean(extracted) ||
    Object.values(editedValues).some((v) => v.trim().length > 0);
  const dobAmbiguous = isAmbiguousDate(editedValues.dateOfBirth);
  const showMedReviewSection = Boolean(medExtracted) || medRows.length > 0;
  const isWidePanel = !collapsed && activeTab === "medication" && showMedReviewSection;
  const isExtraWidePanel = !collapsed && activeTab === "infusion" && infPages.length > 0;

  const infCompletedPages = infPages.filter(
    (p) => p.status === "done" || p.status === "failed" || p.status === "skipped"
  );
  const infPendingPages = infPages.filter((p) => p.status === "pending");
  const infIncludedPages = infPages.filter(
    (p) => p.includeInWord && p.status === "done" && p.isIvInfusionForm
  );
  const infTotalGivenRows = infIncludedPages.reduce((sum, p) => sum + p.rows.length, 0);
  const infFlaggedRows = infIncludedPages.reduce(
    (sum, p) => sum + p.rows.filter((r) => r.circleCertainty === "uncertain").length,
    0
  );
  const infVerifiedRows = infIncludedPages.reduce(
    (sum, p) => sum + p.rows.filter((r) => r.verified).length,
    0
  );
  const medVerifiedCount = medRows.filter((r) => r.verified).length;

  const panelStyle: React.CSSProperties | undefined = position
    ? { left: `${position.left}px`, top: `${position.top}px`, right: "auto", bottom: "auto" }
    : undefined;

  const panelContent = (
    <section
      ref={panelRef}
      className={`pia-panel ${collapsed ? "is-collapsed" : ""} ${isWidePanel ? "is-wide" : ""} ${isExtraWidePanel ? "is-extra-wide" : ""}`}
      style={panelStyle}
      role="dialog"
      aria-label="Patient Intake AutoFill"
    >
      <header
        className="pia-header"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        <div className="pia-title-group">
          <span className="pia-logo" aria-hidden="true">
            Rx
          </span>
          <h2 className="pia-title">Patient Intake AutoFill</h2>
        </div>
        <div className="pia-header-actions">
          <button
            type="button"
            className="pia-icon-btn"
            title="Extension Options"
            aria-label="Open Extension Options"
            onClick={onOpenOptions}
          >
            &#9881;
          </button>
          <button
            type="button"
            className="pia-icon-btn"
            title={collapsed ? "Expand panel" : "Collapse panel"}
            aria-label={collapsed ? "Expand panel" : "Collapse panel"}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
          >
            {collapsed ? "+" : "\u2212"}
          </button>
        </div>
      </header>

      <div className="pia-body">
        <div className="pia-tabs" role="tablist" aria-label="Extension modes">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "intake"}
            className={`pia-tab ${activeTab === "intake" ? "is-active" : ""}`}
            onClick={() => setActiveTab("intake")}
          >
            Patient intake
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "medication"}
            className={`pia-tab ${activeTab === "medication" ? "is-active" : ""}`}
            onClick={() => setActiveTab("medication")}
          >
            Medication list
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "infusion"}
            className={`pia-tab ${activeTab === "infusion" ? "is-active" : ""}`}
            onClick={() => setActiveTab("infusion")}
          >
            Infusion forms (bulk)
          </button>
        </div>

        {!phiConsentAccepted && (
          <div className="pia-notice is-warning" role="region" aria-label="Patient data privacy notice">
            <div className="pia-notice-title">Patient Data (PHI) Cloud Processing Notice</div>
            <p>
              Uploaded intake forms, medication lists, and infusion forms are transmitted to
              Google&apos;s Gemini API for text extraction. Extracted values stay in browser memory
              only and are never saved persistently or auto-submitted.
            </p>
            <button
              type="button"
              className="pia-btn pia-btn-primary"
              onClick={onAcceptConsent}
            >
              I Understand &amp; Continue
            </button>
          </div>
        )}

        {!hasApiKey && (
          <div className="pia-notice is-error" role="alert">
            <div className="pia-notice-title">Gemini API key required</div>
            <p>Add your Gemini API key on the extension options page before extracting documents.</p>
            <button
              type="button"
              className="pia-link-btn"
              onClick={onOpenOptions}
            >
              Open Extension Options
            </button>
          </div>
        )}

        {/* ================= TAB 1: PATIENT INTAKE ================= */}
        {phiConsentAccepted && activeTab === "intake" && (
          <>
            <div
              className={`pia-dropzone ${dragOver ? "is-dragover" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                handleFileInput(e.dataTransfer.files?.[0]);
              }}
            >
              <span className="pia-dropzone-label">Drop intake form or browse</span>
              <span className="pia-dropzone-hint">PDF, PNG, or JPG (max 10 MB)</span>
              <input
                className="pia-file-input"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                aria-label="Upload patient intake form"
                onChange={(e) => {
                  handleFileInput(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>

            {selectedFile && (
              <div className="pia-file-row">
                <span className="pia-file-name" title={selectedFile.name}>
                  {selectedFile.name}
                </span>
                <span className="pia-file-meta">{formatBytes(selectedFile.size)}</span>
              </div>
            )}

            <div className="pia-actions">
              <button
                type="button"
                className="pia-btn pia-btn-primary"
                disabled={!selectedFile || !hasApiKey || extracting}
                onClick={handleExtract}
              >
                {extracting ? (
                  <>
                    <span className="pia-spinner" aria-hidden="true" />
                    Extracting...
                  </>
                ) : (
                  "Extract"
                )}
              </button>
              <button
                type="button"
                className="pia-btn pia-btn-secondary"
                onClick={handleClearIntake}
              >
                Clear
              </button>
            </div>

            {hasAnyIntakeValue && (
              <>
                <div className="pia-fields">
                  {PATIENT_FIELD_META.map((field) => {
                    const conf = extracted?.confidence?.[field.key];
                    const isLow = conf === "low";
                    const inputId = `pia-field-${field.key}`;
                    const confidenceLabel = conf
                      ? isLow
                        ? "Low confidence — verify"
                        : `${conf.charAt(0).toUpperCase()}${conf.slice(1)} confidence`
                      : "";

                    return (
                      <div
                        key={field.key}
                        className={`pia-field ${isLow ? "is-low-confidence" : ""}`}
                      >
                        <div className="pia-field-head">
                          <label className="pia-label" htmlFor={inputId}>
                            {field.label}
                          </label>
                          {confidenceLabel && (
                            <span className="pia-confidence">{confidenceLabel}</span>
                          )}
                        </div>

                        {field.multiline ? (
                          <textarea
                            id={inputId}
                            className="pia-textarea"
                            value={editedValues[field.key]}
                            placeholder={field.placeholder}
                            onChange={(e) =>
                              setEditedValues((prev) => ({
                                ...prev,
                                [field.key]: e.target.value
                              }))
                            }
                          />
                        ) : (
                          <input
                            id={inputId}
                            className="pia-input"
                            type="text"
                            value={editedValues[field.key]}
                            placeholder={field.placeholder}
                            onChange={(e) => {
                              setEditedValues((prev) => ({
                                ...prev,
                                [field.key]: e.target.value
                              }));
                              if (field.key === "dateOfBirth") {
                                setDobEditedManually(true);
                              }
                            }}
                          />
                        )}

                        {field.key === "dateOfBirth" && dobAmbiguous && (
                          <div className="pia-field-warning" role="note">
                            Ambiguous date (month and day are both &le; 12). Output format is set to{" "}
                            <strong>{dateFormat}</strong> — verify before filling.
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {extracted?.notes && (
                  <div className="pia-notes">
                    <strong>Model notes:</strong> {extracted.notes}
                  </div>
                )}

                <div className="pia-actions">
                  <button
                    type="button"
                    className="pia-btn pia-btn-primary"
                    disabled={filling}
                    onClick={() => handleFill(null)}
                  >
                    {filling ? (
                      <>
                        <span className="pia-spinner" aria-hidden="true" />
                        Filling...
                      </>
                    ) : (
                      "Fill it"
                    )}
                  </button>
                  {missingKeys.length > 0 && (
                    <button
                      type="button"
                      className="pia-btn pia-btn-retry"
                      disabled={filling}
                      onClick={() => handleFill(missingKeys)}
                    >
                      Retry Missing ({missingKeys.length})
                    </button>
                  )}
                </div>
              </>
            )}

            {statusMessage && (
              <div
                className={`pia-status ${
                  statusKind === "error"
                    ? "is-error"
                    : statusKind === "success"
                      ? "is-success"
                      : ""
                }`}
                role="status"
                aria-live="polite"
              >
                {statusMessage}
              </div>
            )}

            {fillReport.length > 0 && (
              <div ref={reportRef} className="pia-report">
                <div className="pia-report-title">Fill report</div>
                <ul className="pia-report-list">
                  {fillReport.map((item) => (
                    <li
                      key={item.key}
                      className={`pia-report-item ${
                        item.status === "filled"
                          ? "is-filled"
                          : item.status === "missing"
                            ? "is-missing"
                            : "is-skipped"
                      }`}
                    >
                      {item.status === "filled"
                        ? `\u2713 ${item.label} filled`
                        : item.status === "missing"
                          ? `\u2717 ${item.label}: ${item.reason}`
                          : `\u2013 ${item.label}: ${item.reason}`}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="pia-safety-foot">
              Human review required — this extension never clicks Save or Submit.
            </div>
          </>
        )}

        {/* ================= TAB 2: MEDICATION LIST ================= */}
        {phiConsentAccepted && activeTab === "medication" && (
          <>
            <div
              className={`pia-dropzone ${medDragOver ? "is-dragover" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setMedDragOver(true);
              }}
              onDragLeave={() => setMedDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setMedDragOver(false);
                handleMedFileInput(e.dataTransfer.files?.[0]);
              }}
            >
              <span className="pia-dropzone-label">Drop handwritten medication list or browse</span>
              <span className="pia-dropzone-hint">PDF, PNG, or JPG (max 10 MB)</span>
              <input
                className="pia-file-input"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                aria-label="Upload handwritten medication list"
                onChange={(e) => {
                  handleMedFileInput(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>

            {medFile && (
              <div className="pia-file-row">
                <span className="pia-file-name" title={medFile.name}>
                  {medFile.name}
                </span>
                <span className="pia-file-meta">{formatBytes(medFile.size)}</span>
              </div>
            )}

            <div className="pia-actions">
              <button
                type="button"
                className="pia-btn pia-btn-primary"
                disabled={!medFile || !hasApiKey || medExtracting}
                onClick={handleExtractMedications}
              >
                {medExtracting ? (
                  <>
                    <span className="pia-spinner" aria-hidden="true" />
                    Extracting...
                  </>
                ) : (
                  "Extract medications"
                )}
              </button>
              <button
                type="button"
                className="pia-btn pia-btn-secondary"
                onClick={handleClearMedications}
              >
                Clear
              </button>
            </div>

            {medStatusMessage && (
              <div
                className={`pia-status ${
                  medStatusKind === "error"
                    ? "is-error"
                    : medStatusKind === "success"
                      ? "is-success"
                      : ""
                }`}
                role="status"
                aria-live="polite"
              >
                {medStatusMessage}
              </div>
            )}

            {showMedReviewSection && (
              <>
                <div className="pia-meta-grid">
                  <div
                    className={`pia-field ${
                      medPatientNameStatus === "unclear" ? "is-low-confidence" : ""
                    }`}
                  >
                    <div className="pia-field-head">
                      <label className="pia-label" htmlFor="pia-med-patient-name">
                        Patient name (as written)
                      </label>
                      <span className="pia-confidence">
                        {medPatientNameStatus === "unclear" ? "Unclear: please verify" : "Clear"}
                      </span>
                    </div>
                    <input
                      id="pia-med-patient-name"
                      type="text"
                      className="pia-input"
                      value={medPatientName}
                      placeholder="Not written on list"
                      onChange={(e) => setMedPatientName(e.target.value)}
                    />
                  </div>

                  <div
                    className={`pia-field ${
                      medListDateStatus === "unclear" ? "is-low-confidence" : ""
                    }`}
                  >
                    <div className="pia-field-head">
                      <label className="pia-label" htmlFor="pia-med-list-date">
                        Date on list (as written)
                      </label>
                      <span className="pia-confidence">
                        {medListDateStatus === "unclear" ? "Unclear: please verify" : "Clear"}
                      </span>
                    </div>
                    <input
                      id="pia-med-list-date"
                      type="text"
                      className="pia-input"
                      value={medListDate}
                      placeholder="Not written on list"
                      onChange={(e) => setMedListDate(e.target.value)}
                    />
                  </div>
                </div>

                <div className="pia-table-bar">
                  <span className="pia-table-title">
                    Medications ({medRows.length} {medRows.length === 1 ? "row" : "rows"}
                    {medVerifiedCount > 0 ? ` · ${medVerifiedCount} checked` : ""})
                  </span>
                  <button
                    type="button"
                    className="pia-btn pia-btn-secondary pia-btn-sm"
                    onClick={handleAddMedRow}
                  >
                    + Add row
                  </button>
                </div>

                {medRows.length > 0 && (
                  <div className="pia-table-wrap">
                    <table className="pia-med-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Medication</th>
                          <th>Strength</th>
                          <th>Instructions (as written)</th>
                          <th>Frequency (interpreted)</th>
                          <th>Notes</th>
                          <th>Confidence</th>
                          <th aria-label="Row actions" />
                        </tr>
                      </thead>
                      <tbody>
                        {medRows.map((row, idx) => {
                          const isUnclear = row.status === "unclear" || row.confidence === "low";
                          const isVerified = Boolean(row.verified);
                          const badgeClass = isVerified
                            ? "is-verified"
                            : isUnclear
                              ? "is-unclear"
                              : row.confidence === "high"
                                ? "is-high"
                                : "is-medium";
                          const badgeText = isVerified
                            ? "\u2713 Checked"
                            : isUnclear
                              ? "Unclear: please verify"
                              : row.confidence === "high"
                                ? "High"
                                : "Medium";
                          const rowClass = [
                            isUnclear ? "is-unclear" : "",
                            isVerified ? "is-verified" : ""
                          ]
                            .filter(Boolean)
                            .join(" ");

                          return (
                            <tr key={row.uid} className={rowClass}>
                              <td className="pia-row-num">{idx + 1}</td>
                              <td>
                                <input
                                  type="text"
                                  className="pia-cell-input"
                                  aria-label={`Row ${idx + 1} medication`}
                                  value={row.medication}
                                  placeholder="Medication name"
                                  onChange={(e) =>
                                    handleUpdateMedRow(row.uid, "medication", e.target.value)
                                  }
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="pia-cell-input"
                                  aria-label={`Row ${idx + 1} strength`}
                                  value={row.strength}
                                  placeholder="e.g. 10 mg"
                                  onChange={(e) =>
                                    handleUpdateMedRow(row.uid, "strength", e.target.value)
                                  }
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="pia-cell-input"
                                  aria-label={`Row ${idx + 1} instructions`}
                                  value={row.instructions}
                                  placeholder="As written"
                                  onChange={(e) =>
                                    handleUpdateMedRow(row.uid, "instructions", e.target.value)
                                  }
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="pia-cell-input"
                                  aria-label={`Row ${idx + 1} frequency`}
                                  value={row.frequencyInterpreted}
                                  placeholder="Plain language"
                                  onChange={(e) =>
                                    handleUpdateMedRow(
                                      row.uid,
                                      "frequencyInterpreted",
                                      e.target.value
                                    )
                                  }
                                />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="pia-cell-input"
                                  aria-label={`Row ${idx + 1} notes`}
                                  value={row.notes}
                                  placeholder="Marks / remarks"
                                  onChange={(e) =>
                                    handleUpdateMedRow(row.uid, "notes", e.target.value)
                                  }
                                />
                              </td>
                              <td>
                                <span className={`pia-conf-badge ${badgeClass}`}>{badgeText}</span>
                              </td>
                              <td>
                                <div className="pia-row-actions">
                                  <button
                                    type="button"
                                    className={`pia-row-check ${row.verified ? "is-verified" : ""}`}
                                    aria-pressed={Boolean(row.verified)}
                                    title={
                                      row.verified
                                        ? "Checked & corrected (click to unmark)"
                                        : "Mark row as checked & corrected"
                                    }
                                    aria-label={
                                      row.verified
                                        ? `Unmark row ${idx + 1} as checked`
                                        : `Mark row ${idx + 1} as checked`
                                    }
                                    onClick={() => handleToggleMedVerified(row.uid)}
                                  >
                                    &#10003;
                                  </button>
                                  <button
                                    type="button"
                                    className="pia-row-del"
                                    title="Delete row"
                                    aria-label={`Delete row ${idx + 1}`}
                                    onClick={() => handleDeleteMedRow(row.uid)}
                                  >
                                    &times;
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {medOverallNotes && (
                  <div className="pia-notes">
                    <strong>Model remarks:</strong> {medOverallNotes}
                  </div>
                )}

                <div className="pia-actions">
                  <button
                    type="button"
                    className="pia-btn pia-btn-primary"
                    disabled={medRows.length === 0}
                    onClick={handleDownloadWordDocx}
                  >
                    Download Word (.docx)
                  </button>
                </div>

                <div className="pia-safety-foot">
                  Review every row against the original before downloading.
                </div>
              </>
            )}
          </>
        )}

        {/* ================= TAB 3: INFUSION FORMS (BULK) ================= */}
        {phiConsentAccepted && activeTab === "infusion" && (
          <>
            <div
              className={`pia-dropzone ${infDragOver ? "is-dragover" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setInfDragOver(true);
              }}
              onDragLeave={() => setInfDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setInfDragOver(false);
                handleInfFileInput(e.dataTransfer.files?.[0]);
              }}
            >
              <span className="pia-dropzone-label">Drop infusion forms PDF or image or browse</span>
              <span className="pia-dropzone-hint">
                Multi-page PDF (up to 50 MB, 1 page = 1 patient) or single PNG/JPG — kept in color for faint pencil circles
              </span>
              <input
                className="pia-file-input"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                aria-label="Upload infusion forms"
                onChange={(e) => {
                  handleInfFileInput(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>

            {infFile && (
              <div className="pia-file-row">
                <span className="pia-file-name" title={infFile.name}>
                  {infFile.name}
                </span>
                <span className="pia-file-meta">
                  {infFile.pageCount} {infFile.pageCount === 1 ? "page" : "pages"} &middot;{" "}
                  {formatBytes(infFile.size)}
                </span>
              </div>
            )}

            <div className="pia-actions">
              <button
                type="button"
                className="pia-btn pia-btn-primary"
                disabled={
                  !infFile ||
                  !hasApiKey ||
                  infRunning ||
                  (infPages.length > 0 &&
                    infPages.every((p) => p.status === "done" || p.status === "skipped"))
                }
                onClick={() => handleRunInfusionBatch(false)}
              >
                {infRunning ? (
                  <>
                    <span className="pia-spinner" aria-hidden="true" />
                    Extracting...
                  </>
                ) : (
                  "Extract all pages"
                )}
              </button>
              {infRunning && (
                <button
                  type="button"
                  className="pia-btn pia-btn-danger"
                  onClick={() => {
                    infCancelRef.current = true;
                  }}
                >
                  Cancel
                </button>
              )}
              {!infRunning && infPendingPages.length > 0 && infCompletedPages.length > 0 && (
                <button
                  type="button"
                  className="pia-btn pia-btn-retry"
                  onClick={() => handleRunInfusionBatch(true)}
                >
                  Resume remaining pages ({infPendingPages.length})
                </button>
              )}
              <button
                type="button"
                className="pia-btn pia-btn-secondary"
                onClick={handleClearInfusion}
              >
                Clear
              </button>
            </div>

            {infStatusMessage && (
              <div
                className={`pia-status ${
                  infStatusKind === "error"
                    ? "is-error"
                    : infStatusKind === "success"
                      ? "is-success"
                      : ""
                }`}
                role="status"
                aria-live="polite"
              >
                {infStatusMessage}
              </div>
            )}

            {infPages.length > 0 && (
              <>
                <div className="pia-progress-box">
                  <div className="pia-progress-head">
                    <span>
                      {infRunning && infCurrentPage > 0
                        ? `Page ${infCurrentPage} of ${infPages.length}`
                        : `${infCompletedPages.length} of ${infPages.length} processed`}
                    </span>
                    <span>
                      {Math.round((infCompletedPages.length / Math.max(1, infPages.length)) * 100)}%
                    </span>
                  </div>
                  <div className="pia-progress-track">
                    <div
                      className="pia-progress-fill"
                      style={{
                        width: `${Math.round((infCompletedPages.length / Math.max(1, infPages.length)) * 100)}%`
                      }}
                    />
                  </div>
                  <div className="pia-page-strip">
                    {infPages.map((p) => (
                      <span
                        key={p.pageNumber}
                        className={`pia-page-chip ${
                          p.status === "done"
                            ? p.verified
                              ? "is-done is-verified"
                              : "is-done"
                            : p.status === "running"
                              ? "is-running"
                              : p.status === "failed"
                                ? "is-failed"
                                : p.status === "skipped"
                                  ? "is-skipped"
                                  : ""
                        }`}
                      >
                        P{p.pageNumber}: {p.status}
                        {p.verified ? " \u2713" : ""}
                      </span>
                    ))}
                  </div>
                </div>

                {infCompletedPages.length > 0 && (
                  <>
                    <div className="pia-field">
                      <div className="pia-field-head">
                        <label className="pia-label" htmlFor="pia-inf-common-dos">
                          Date of Service (applies to all patients)
                        </label>
                        <span className="pia-confidence">Used on every exported Word page</span>
                      </div>
                      <input
                        id="pia-inf-common-dos"
                        type="text"
                        className="pia-input"
                        value={infCommonDos}
                        placeholder="MM/DD/YYYY"
                        onChange={(e) => {
                          setInfCommonDos(e.target.value);
                          setInfCommonDosManual(true);
                        }}
                      />
                    </div>

                    <div className="pia-summary-bar">
                      {infIncludedPages.length}{" "}
                      {infIncludedPages.length === 1 ? "patient" : "patients"}, {infTotalGivenRows}{" "}
                      given medication {infTotalGivenRows === 1 ? "row" : "rows"}, {infFlaggedRows}{" "}
                      {infFlaggedRows === 1 ? "row" : "rows"} flagged for circle check
                      {infVerifiedRows > 0 ? `, ${infVerifiedRows}/${infTotalGivenRows} checked` : ""}.
                    </div>

                    <div className="pia-card-list">
                      {infPages
                        .filter((p) => p.status !== "pending")
                        .map((p) => {
                          const pageTitle = p.formTitle.trim() || "[?] INFUSION RECORD";
                          const patientLabel = p.header.patientName.trim() || "Unnamed patient";
                          const headerSummary =
                            p.status === "skipped"
                              ? `Page ${p.pageNumber}: Skipped (not an infusion form)`
                              : p.status === "failed"
                                ? `Page ${p.pageNumber}: Failed to extract`
                                : `Page ${p.pageNumber}: ${pageTitle} - ${patientLabel}`;

                          const pageDos = p.header.dateOfService.trim();
                          const dateDiffers =
                            p.status === "done" &&
                            Boolean(infCommonDos.trim()) &&
                            Boolean(pageDos) &&
                            pageDos !== infCommonDos.trim();

                          const unclearSet = new Set(p.unclearFields);
                          const titleUnclear = !p.formTitle.trim() || unclearSet.has("formTitle");

                          return (
                            <div
                              key={p.pageNumber}
                              className={`pia-patient-card ${p.expanded ? "" : "is-collapsed"} ${
                                p.status === "failed"
                                  ? "is-failed"
                                  : p.status === "skipped"
                                    ? "is-skipped"
                                    : ""
                              } ${p.verified ? "is-verified" : ""}`}
                            >
                              <div className="pia-card-header">
                                <button
                                  type="button"
                                  className="pia-card-toggle"
                                  aria-expanded={p.expanded}
                                  onClick={() =>
                                    setInfPages((prev) =>
                                      prev.map((item) =>
                                        item.pageNumber === p.pageNumber
                                          ? { ...item, expanded: !item.expanded }
                                          : item
                                      )
                                    )
                                  }
                                >
                                  <span>{p.expanded ? "\u25BE" : "\u25B8"}</span>
                                  <span className="pia-card-title-text" title={headerSummary}>
                                    {headerSummary}
                                  </span>
                                </button>

                                <div className="pia-card-meta-right">
                                  {dateDiffers && (
                                    <span className="pia-conf-badge is-unclear">
                                      Page date differs
                                    </span>
                                  )}
                                  <span
                                    className={`pia-conf-badge ${
                                      p.status === "done"
                                        ? "is-high"
                                        : p.status === "failed"
                                          ? "is-error"
                                          : "is-medium"
                                    }`}
                                  >
                                    {p.status}
                                  </span>
                                  {p.status === "done" && (
                                    <>
                                      <button
                                        type="button"
                                        className={`pia-card-check ${p.verified ? "is-verified" : ""}`}
                                        aria-pressed={Boolean(p.verified)}
                                        title={
                                          p.verified
                                            ? "Page checked & corrected (click to unmark)"
                                            : "Mark patient page as checked & corrected"
                                        }
                                        aria-label={
                                          p.verified
                                            ? `Unmark page ${p.pageNumber} as checked`
                                            : `Mark page ${p.pageNumber} as checked`
                                        }
                                        onClick={() =>
                                          setInfPages((prev) =>
                                            prev.map((item) =>
                                              item.pageNumber === p.pageNumber
                                                ? { ...item, verified: !item.verified }
                                                : item
                                            )
                                          )
                                        }
                                      >
                                        &#10003;
                                      </button>
                                      <label className="pia-include-label">
                                        <input
                                          type="checkbox"
                                          checked={p.includeInWord}
                                          onChange={(e) =>
                                            setInfPages((prev) =>
                                              prev.map((item) =>
                                                item.pageNumber === p.pageNumber
                                                  ? { ...item, includeInWord: e.target.checked }
                                                  : item
                                              )
                                            )
                                          }
                                        />
                                        Include in Word
                                      </label>
                                    </>
                                  )}
                                </div>
                              </div>

                              <div className="pia-card-body">
                                {p.status === "skipped" ? (
                                  <>
                                    <div className="pia-notes">
                                      <strong>Skipped non-infusion page:</strong>{" "}
                                      {p.pageNotes ||
                                        "This page does not match an infusion record form."}
                                    </div>
                                    <div className="pia-card-toolbar">
                                      {p.thumbnailDataUrl && (
                                        <button
                                          type="button"
                                          className="pia-btn pia-btn-secondary pia-btn-sm"
                                          onClick={() =>
                                            setInfPages((prev) =>
                                              prev.map((item) =>
                                                item.pageNumber === p.pageNumber
                                                  ? { ...item, showThumbnail: !item.showThumbnail }
                                                  : item
                                              )
                                            )
                                          }
                                        >
                                          {p.showThumbnail ? "Hide page image" : "Show page image"}
                                        </button>
                                      )}
                                    </div>
                                    {p.showThumbnail && p.thumbnailDataUrl && (
                                      <div className="pia-thumb-box">
                                        <img
                                          className="pia-thumb-img"
                                          src={p.thumbnailDataUrl}
                                          alt={`Page ${p.pageNumber} preview`}
                                        />
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <div className="pia-card-toolbar">
                                      <div className="pia-actions">
                                        {p.thumbnailDataUrl && (
                                          <button
                                            type="button"
                                            className="pia-btn pia-btn-secondary pia-btn-sm"
                                            onClick={() =>
                                              setInfPages((prev) =>
                                                prev.map((item) =>
                                                  item.pageNumber === p.pageNumber
                                                    ? { ...item, showThumbnail: !item.showThumbnail }
                                                    : item
                                                )
                                              )
                                            }
                                          >
                                            {p.showThumbnail
                                              ? "Hide page image"
                                              : "Show page image"}
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          className="pia-btn pia-btn-secondary pia-btn-sm"
                                          disabled={infRunning || p.rescanning}
                                          onClick={() => handleRescanInfusionPage(p.pageNumber)}
                                        >
                                          {p.rescanning
                                            ? "Re-scanning..."
                                            : "Re-scan page with stronger model"}
                                        </button>
                                      </div>
                                      {dateDiffers && (
                                        <span className="pia-conf-badge is-unclear">
                                          Page date differs ({pageDos}) — Word uses common date
                                        </span>
                                      )}
                                    </div>

                                    {p.showThumbnail && p.thumbnailDataUrl && (
                                      <div className="pia-thumb-box">
                                        <img
                                          className="pia-thumb-img"
                                          src={p.thumbnailDataUrl}
                                          alt={`Page ${p.pageNumber} preview`}
                                        />
                                      </div>
                                    )}

                                    <div
                                      className={`pia-field ${
                                        titleUnclear ? "is-low-confidence" : ""
                                      }`}
                                    >
                                      <div className="pia-field-head">
                                        <label
                                          className="pia-label"
                                          htmlFor={`pia-inf-title-${p.pageNumber}`}
                                        >
                                          Form title
                                        </label>
                                        {titleUnclear && (
                                          <span className="pia-confidence">
                                            Unclear: please verify
                                          </span>
                                        )}
                                      </div>
                                      <input
                                        id={`pia-inf-title-${p.pageNumber}`}
                                        type="text"
                                        className="pia-input"
                                        value={p.formTitle}
                                        placeholder="e.g. IV INFUSION"
                                        onChange={(e) =>
                                          setInfPages((prev) =>
                                            prev.map((item) =>
                                              item.pageNumber === p.pageNumber
                                                ? { ...item, formTitle: e.target.value }
                                                : item
                                            )
                                          )
                                        }
                                      />
                                    </div>

                                    <div className="pia-grid-4">
                                      {INFUSION_HEADER_FIELDS.map((f) => {
                                        const isUnclear = unclearSet.has(f.key);
                                        return (
                                          <div
                                            key={f.key}
                                            className={`pia-field ${
                                              isUnclear ? "is-low-confidence" : ""
                                            }`}
                                          >
                                            <div className="pia-field-head">
                                              <label className="pia-label">{f.label}</label>
                                              {isUnclear && (
                                                <span className="pia-confidence">
                                                  Unclear: please verify
                                                </span>
                                              )}
                                            </div>
                                            <input
                                              type="text"
                                              className="pia-input"
                                              value={p.header[f.key]}
                                              placeholder={f.placeholder}
                                              onChange={(e) =>
                                                setInfPages((prev) =>
                                                  prev.map((item) =>
                                                    item.pageNumber === p.pageNumber
                                                      ? {
                                                          ...item,
                                                          header: {
                                                            ...item.header,
                                                            [f.key]: e.target.value
                                                          }
                                                        }
                                                      : item
                                                  )
                                                )
                                              }
                                            />
                                          </div>
                                        );
                                      })}
                                    </div>

                                    <div className="pia-grid-vitals">
                                      {INFUSION_VITALS_FIELDS.map((f) => {
                                        const isUnclear = unclearSet.has(f.key);
                                        return (
                                          <div
                                            key={f.key}
                                            className={`pia-field ${
                                              isUnclear ? "is-low-confidence" : ""
                                            }`}
                                          >
                                            <div className="pia-field-head">
                                              <label className="pia-label">{f.label}</label>
                                              {isUnclear && (
                                                <span className="pia-confidence">Verify</span>
                                              )}
                                            </div>
                                            <input
                                              type="text"
                                              className="pia-input"
                                              value={p.vitals[f.key]}
                                              placeholder={f.placeholder}
                                              onChange={(e) =>
                                                setInfPages((prev) =>
                                                  prev.map((item) =>
                                                    item.pageNumber === p.pageNumber
                                                      ? {
                                                          ...item,
                                                          vitals: {
                                                            ...item.vitals,
                                                            [f.key]: e.target.value
                                                          }
                                                        }
                                                      : item
                                                  )
                                                )
                                              }
                                            />
                                          </div>
                                        );
                                      })}
                                    </div>

                                    <div className="pia-table-bar">
                                      <span className="pia-table-title">
                                        Given medications ({p.rows.length}{" "}
                                        {p.rows.length === 1 ? "row" : "rows"}
                                        {p.rows.some((r) => r.verified)
                                          ? ` · ${p.rows.filter((r) => r.verified).length} checked`
                                          : ""}
                                        )
                                      </span>
                                      <button
                                        type="button"
                                        className="pia-btn pia-btn-secondary pia-btn-sm"
                                        onClick={() =>
                                          setInfPages((prev) =>
                                            prev.map((item) =>
                                              item.pageNumber === p.pageNumber
                                                ? {
                                                    ...item,
                                                    rows: [
                                                      ...item.rows,
                                                      {
                                                        uid: `inf-add-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                                        rowNumber: item.rows.length + 1,
                                                        startTime: "",
                                                        medication: "",
                                                        dose: "",
                                                        route: "",
                                                        waste: "",
                                                        comments: "",
                                                        stopTime: "",
                                                        rowSource: "handwritten_added",
                                                        circleCertainty: "clear",
                                                        keptConfirmed: false,
                                                        verified: false,
                                                        unclearFields: [],
                                                        rowNotes: ""
                                                      }
                                                    ]
                                                  }
                                                : item
                                            )
                                          )
                                        }
                                      >
                                        + Add row
                                      </button>
                                    </div>

                                    {p.rows.length === 0 ? (
                                      <div className="pia-notes">
                                        No medications marked as given on this page. Use{" "}
                                        <strong>+ Add row</strong> if a row was missed.
                                      </div>
                                    ) : (
                                      <div className="pia-table-wrap">
                                        <table className="pia-inf-table">
                                          <thead>
                                            <tr>
                                              <th>Start time</th>
                                              <th>Medication</th>
                                              <th>Dose</th>
                                              <th>Route</th>
                                              <th>Waste</th>
                                              <th>Comments</th>
                                              <th>Stop time</th>
                                              <th>Review</th>
                                              <th aria-label="Row actions" />
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {p.rows.map((row, rIdx) => {
                                              const isUncertain =
                                                row.circleCertainty === "uncertain";
                                              const isVerified = Boolean(row.verified);
                                              const isHandwritten =
                                                row.rowSource === "handwritten_added" ||
                                                row.rowSource === "circled_and_handwritten";
                                              const rowUnclear = new Set(row.unclearFields);

                                              return (
                                                <tr
                                                  key={row.uid}
                                                  className={[
                                                    isUncertain ? "is-uncertain" : "",
                                                    isVerified ? "is-verified" : ""
                                                  ]
                                                    .filter(Boolean)
                                                    .join(" ")}
                                                >
                                                  {INFUSION_ROW_COLS.map((col) => {
                                                    const cellUnclear = rowUnclear.has(col.key);
                                                    const circledVal =
                                                      row.circledValues &&
                                                      (col.key === "medication" ||
                                                        col.key === "dose" ||
                                                        col.key === "route")
                                                        ? row.circledValues[col.key]
                                                        : null;
                                                    const cellTitle = circledVal
                                                      ? `Circled: ${circledVal}${cellUnclear ? " (unclear — please verify)" : ""}`
                                                      : cellUnclear
                                                        ? "Unclear: please verify"
                                                        : undefined;
                                                    return (
                                                      <td
                                                        key={col.key}
                                                        className={`${
                                                          cellUnclear ? "is-cell-unclear" : ""
                                                        }${row.nsCombo && col.key === "medication" ? " is-ns-combo" : ""}`}
                                                      >
                                                        <input
                                                          type="text"
                                                          className="pia-cell-input"
                                                          aria-label={`Page ${p.pageNumber} row ${rIdx + 1} ${col.label}`}
                                                          title={cellTitle}
                                                          value={row[col.key]}
                                                          placeholder={col.placeholder}
                                                          onChange={(e) =>
                                                            setInfPages((prev) =>
                                                              prev.map((item) =>
                                                                item.pageNumber === p.pageNumber
                                                                  ? {
                                                                      ...item,
                                                                      rows: item.rows.map((r) =>
                                                                        r.uid === row.uid
                                                                          ? {
                                                                              ...r,
                                                                              [col.key]:
                                                                                e.target.value
                                                                            }
                                                                          : r
                                                                      )
                                                                    }
                                                                  : item
                                                              )
                                                            )
                                                          }
                                                        />
                                                        {row.nsCombo &&
                                                          col.key === "dose" &&
                                                          row.nsVolume && (
                                                            <span className="pia-ns-volume-hint">
                                                              NS: {row.nsVolume}
                                                            </span>
                                                          )}
                                                      </td>
                                                    );
                                                  })}
                                                  <td>
                                                    <div className="pia-row-flags">
                                                      {isVerified && (
                                                        <span className="pia-conf-badge is-verified">
                                                          &#10003; Checked
                                                        </span>
                                                      )}
                                                      {row.nsCombo && (
                                                        <span className="pia-conf-badge is-ns-combo">
                                                          + NS
                                                        </span>
                                                      )}
                                                      {isUncertain && (
                                                        <>
                                                          <span className="pia-conf-badge is-unclear">
                                                            {row.keptConfirmed
                                                              ? "Check circle (kept)"
                                                              : "Check circle"}
                                                          </span>
                                                          {!row.keptConfirmed && (
                                                            <button
                                                              type="button"
                                                              className="pia-mini-btn is-keep"
                                                              onClick={() =>
                                                                setInfPages((prev) =>
                                                                  prev.map((item) =>
                                                                    item.pageNumber === p.pageNumber
                                                                      ? {
                                                                          ...item,
                                                                          rows: item.rows.map((r) =>
                                                                            r.uid === row.uid
                                                                              ? {
                                                                                  ...r,
                                                                                  keptConfirmed: true
                                                                                }
                                                                              : r
                                                                          )
                                                                        }
                                                                      : item
                                                                  )
                                                                )
                                                              }
                                                            >
                                                              Keep
                                                            </button>
                                                          )}
                                                          <button
                                                            type="button"
                                                            className="pia-mini-btn is-remove"
                                                            onClick={() =>
                                                              setInfPages((prev) =>
                                                                prev.map((item) =>
                                                                  item.pageNumber === p.pageNumber
                                                                    ? {
                                                                        ...item,
                                                                        rows: item.rows.filter(
                                                                          (r) => r.uid !== row.uid
                                                                        )
                                                                      }
                                                                    : item
                                                                )
                                                              )
                                                            }
                                                          >
                                                            Remove
                                                          </button>
                                                        </>
                                                      )}
                                                      {isHandwritten && (
                                                        <span className="pia-conf-badge is-handwritten">
                                                          Handwritten
                                                        </span>
                                                      )}
                                                      {rowUnclear.size > 0 && !isVerified && (
                                                        <span className="pia-conf-badge is-unclear">
                                                          Unclear: please verify
                                                        </span>
                                                      )}
                                                      {!isVerified &&
                                                        !row.nsCombo &&
                                                        !isUncertain &&
                                                        !isHandwritten &&
                                                        rowUnclear.size === 0 && (
                                                          <span className="pia-conf-badge is-high">
                                                            Clear
                                                          </span>
                                                        )}
                                                    </div>
                                                  </td>
                                                  <td>
                                                    <div className="pia-row-actions">
                                                      <button
                                                        type="button"
                                                        className={`pia-row-check ${isVerified ? "is-verified" : ""}`}
                                                        aria-pressed={isVerified}
                                                        title={
                                                          isVerified
                                                            ? "Checked & corrected (click to unmark)"
                                                            : "Mark row as checked & corrected"
                                                        }
                                                        aria-label={
                                                          isVerified
                                                            ? `Unmark row ${rIdx + 1} as checked`
                                                            : `Mark row ${rIdx + 1} as checked`
                                                        }
                                                        onClick={() =>
                                                          setInfPages((prev) =>
                                                            prev.map((item) =>
                                                              item.pageNumber === p.pageNumber
                                                                ? {
                                                                    ...item,
                                                                    rows: item.rows.map((r) =>
                                                                      r.uid === row.uid
                                                                        ? {
                                                                            ...r,
                                                                            verified: !r.verified
                                                                          }
                                                                        : r
                                                                    )
                                                                  }
                                                                : item
                                                            )
                                                          )
                                                        }
                                                      >
                                                        &#10003;
                                                      </button>
                                                      <button
                                                        type="button"
                                                        className="pia-row-del"
                                                        title="Delete row"
                                                        aria-label={`Delete row ${rIdx + 1}`}
                                                        onClick={() =>
                                                          setInfPages((prev) =>
                                                            prev.map((item) =>
                                                              item.pageNumber === p.pageNumber
                                                                ? {
                                                                    ...item,
                                                                    rows: item.rows.filter(
                                                                      (r) => r.uid !== row.uid
                                                                    )
                                                                  }
                                                                : item
                                                            )
                                                          )
                                                        }
                                                      >
                                                        &times;
                                                      </button>
                                                    </div>
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}

                                    <div className="pia-meta-grid">
                                      <div className="pia-field">
                                        <label className="pia-label">Notes</label>
                                        <textarea
                                          className="pia-textarea"
                                          value={p.notes}
                                          placeholder="Notes area at bottom of form"
                                          onChange={(e) =>
                                            setInfPages((prev) =>
                                              prev.map((item) =>
                                                item.pageNumber === p.pageNumber
                                                  ? { ...item, notes: e.target.value }
                                                  : item
                                              )
                                            )
                                          }
                                        />
                                      </div>
                                      <div className="pia-field">
                                        <label className="pia-label">
                                          Handwritten margin notes
                                        </label>
                                        <textarea
                                          className="pia-textarea"
                                          value={p.marginNotes}
                                          placeholder="Top or side margin notes"
                                          onChange={(e) =>
                                            setInfPages((prev) =>
                                              prev.map((item) =>
                                                item.pageNumber === p.pageNumber
                                                  ? { ...item, marginNotes: e.target.value }
                                                  : item
                                              )
                                            )
                                          }
                                        />
                                      </div>
                                    </div>

                                    {p.pageNotes && (
                                      <div className="pia-notes">
                                        <strong>Model remarks:</strong> {p.pageNotes}
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                    </div>

                    <div className="pia-actions">
                      <button
                        type="button"
                        className="pia-btn pia-btn-primary"
                        disabled={infIncludedPages.length === 0}
                        onClick={handleDownloadInfusionDocx}
                      >
                        Download Word (.docx)
                      </button>
                    </div>

                    <div className="pia-safety-foot">
                      Review every patient against the original forms before downloading.
                    </div>
                  </>
                )}
              </>
            )}
          </>
        )}

        {!phiConsentAccepted && (
          <div className="pia-safety-foot">
            Human review required — this extension never clicks Save or Submit.
          </div>
        )}
      </div>
    </section>
  );

  return (
    <div ref={hostRef} id="patient-intake-autofill-host">
      {shadowMount ? createPortal(panelContent, shadowMount) : null}
    </div>
  );
}
