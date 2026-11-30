/**
 * Patient Intake AutoFill — Content Script (Manifest V3)
 *
 * Injects an isolated Shadow DOM floating panel with three independent tabs:
 * 1. "Patient intake" — extracts intake fields and autofills hospital EHR forms.
 * 2. "Medication list" — transcribes handwritten medication lists into an editable
 *    review table and downloads a landscape Word (.docx) document.
 * 3. "Infusion forms (bulk)" — renders multi-page infusion PDFs locally via
 *    offscreen pdf.js (or a single PNG/JPG) in color, extracts header, vitals, and
 *    GIVEN medication rows sequentially, and downloads one portrait Word (.docx)
 *    with one patient per page.
 *
 * Safety & Privacy:
 * - Extracted patient data (PHI) lives strictly in memory across all tabs and is
 *   wiped on Clear or page unload.
 * - Never auto-submits or clicks Save/Submit buttons on the host page.
 * - The Medication list and Infusion forms (bulk) tabs NEVER read FIELD_SELECTORS
 *   or touch any fields on the host web page.
 * - Never logs patient data or API keys to the browser console.
 */

(async () => {
  const HOST_ID = "patient-intake-autofill-host";
  if (document.getElementById(HOST_ID)) {
    return;
  }

  const FIELD_CONFIG = [
    { key: "name", label: "Name", multiline: false, placeholder: "Full patient name" },
    { key: "dateOfBirth", label: "Date of birth", multiline: false, placeholder: "MM/DD/YYYY" },
    { key: "allergies", label: "Allergies", multiline: false, placeholder: "None or list allergies" },
    { key: "currentMedications", label: "Current medications", multiline: true, placeholder: "Medications and dosages" },
    { key: "reasonForVisit", label: "Reason for visit", multiline: true, placeholder: "Chief complaint / reason" }
  ];

  const INFUSION_HEADER_FIELDS = [
    { key: "approved", label: "Approved", placeholder: "Approved" },
    { key: "accountNumber", label: "Account #", placeholder: "Account #" },
    { key: "patientName", label: "Name", placeholder: "Patient name" },
    { key: "dob", label: "DOB", placeholder: "MM/DD/YYYY" }
  ];

  const INFUSION_VITALS_FIELDS = [
    { key: "bp", label: "B/P", placeholder: "120/80" },
    { key: "pulse", label: "Pulse", placeholder: "72" },
    { key: "temp", label: "Temp", placeholder: "98.6" },
    { key: "spo2", label: "SpO2", placeholder: "99%" },
    { key: "respirations", label: "Respirations", placeholder: "16" },
    { key: "weight", label: "Weight", placeholder: "lb / kg" },
    { key: "pain", label: "Pain", placeholder: "0/10" }
  ];

  const INFUSION_ROW_COLS = [
    { key: "startTime", label: "Start time", placeholder: "09:00" },
    { key: "medication", label: "Medication", placeholder: "Medication" },
    { key: "dose", label: "Dose", placeholder: "Dose" },
    { key: "route", label: "Route", placeholder: "Route" },
    { key: "waste", label: "Waste", placeholder: "Waste" },
    { key: "comments", label: "Comments", placeholder: "Comments" },
    { key: "stopTime", label: "Stop time", placeholder: "10:00" }
  ];

  const ALLOWED_EXTENSIONS = /\.(pdf|png|jpe?g)$/i;
  const ALLOWED_MIME = new Set(["application/pdf", "image/png", "image/jpeg", "image/jpg"]);
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_INFUSION_FILE_BYTES = 50 * 1024 * 1024;
  const FIELD_WAIT_TIMEOUT_MS = 3000;
  const HIGHLIGHT_DURATION_MS = 1500;
  const IMAGE_MAX_LONGEST_SIDE = 2000;
  const IMAGE_CONTRAST_FACTOR = 1.22;
  const IMAGE_JPEG_QUALITY = 0.9;
  const INFUSION_IMAGE_MAX_LONGEST_SIDE = 2200;
  const INFUSION_IMAGE_JPEG_QUALITY = 0.92;
  const INFUSION_THUMB_WIDTH = 600;
  const INFUSION_THUMB_QUALITY = 0.84;

  // Dynamically import selector map from selectors.js (declared in web_accessible_resources)
  let FIELD_SELECTORS = {
    name: ["#patient-name"],
    dateOfBirth: ["#patient-dob"],
    allergies: ["#patient-allergies"],
    currentMedications: ["#patient-medications"],
    reasonForVisit: ["#patient-reason"]
  };

  try {
    const selectorsModule = await import(chrome.runtime.getURL("selectors.js"));
    if (selectorsModule && selectorsModule.FIELD_SELECTORS) {
      FIELD_SELECTORS = selectorsModule.FIELD_SELECTORS;
    }
  } catch {
    // Fall back to default selectors if module import is blocked by a strict host CSP
  }

  function createEmptyIntakeState() {
    return {
      selectedFile: null, // { name, size, mediaType, base64Data }
      extracting: false,
      filling: false,
      extracted: null,
      editedValues: {
        name: "",
        dateOfBirth: "",
        allergies: "",
        currentMedications: "",
        reasonForVisit: ""
      },
      dobEditedManually: false,
      statusMessage: "",
      statusKind: "idle",
      fillReport: [],
      missingKeys: []
    };
  }

  function createEmptyMedicationState() {
    return {
      selectedFile: null, // { name, size, mediaType, rawFile }
      extracting: false,
      downloading: false,
      hasExtracted: false,
      patientName: { text: "", status: "clear" },
      listDate: { text: "", status: "clear" },
      medications: [], // [{ id, lineNumber, rawText, medication, strength, instructions, frequencyInterpreted, notes, confidence, status }]
      overallNotes: "",
      statusMessage: "",
      statusKind: "idle"
    };
  }

  function createEmptyInfusionState() {
    return {
      selectedFile: null, // { name, size, mediaType, pageCount, pdfSessionId, singleImageBase64, singleThumbDataUrl }
      loadingFile: false,
      running: false,
      cancelRequested: false,
      dailyLimitReached: false,
      downloading: false,
      currentPageNumber: 0,
      commonDateOfService: "",
      commonDateEditedManually: false,
      pages: [], // Array of page state objects
      statusMessage: "",
      statusKind: "idle"
    };
  }

  let nextMedRowId = 1;
  let nextInfRowId = 1;

  // In-memory state ONLY (never persisted to storage)
  const state = {
    activeTab: "intake", // "intake" | "medication" | "infusion"
    collapsed: false,
    visible: true,
    hasApiKey: false,
    dateFormat: "MM/DD/YYYY",
    phiConsentAccepted: false,
    pageDelaySeconds: 7,
    maxPagesPerRun: 40,
    intake: createEmptyIntakeState(),
    medication: createEmptyMedicationState(),
    infusion: createEmptyInfusionState()
  };

  // --- Date & Ambiguity Helpers (Patient Intake Tab) ---

  function parseNumericDateParts(raw) {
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

    const dmyMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (dmyMatch) {
      const first = Number(dmyMatch[1]);
      const second = Number(dmyMatch[2]);
      const year = Number(dmyMatch[3]);
      if (first >= 1 && first <= 31 && second >= 1 && second <= 31) {
        return { kind: "slash", first, second, year };
      }
    }
    return null;
  }

  function isAmbiguousDate(raw) {
    const parts = parseNumericDateParts(raw);
    if (!parts || parts.kind !== "slash") return false;
    return parts.first <= 12 && parts.second <= 12 && parts.first !== parts.second;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function resolveDateForField(rawDate, isoDate, dateFormat, isDateInput) {
    const raw = typeof rawDate === "string" ? rawDate.trim() : "";
    const iso = typeof isoDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())
      ? isoDate.trim()
      : null;

    if (isDateInput) {
      if (iso) return iso;
      const parts = parseNumericDateParts(raw);
      if (!parts) return null;
      if (parts.kind === "iso") {
        return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
      }
      let month;
      let day;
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
      const [, y, m, d] = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/) || [];
      if (y && m && d) {
        return dateFormat === "DD/MM/YYYY" ? `${d}/${m}/${y}` : `${m}/${d}/${y}`;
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

  // --- DOM Automation Engine (Strictly for Patient Intake Tab) ---

  function findFirstMatchingElement(selectors) {
    if (!Array.isArray(selectors)) return null;
    for (const selector of selectors) {
      if (!selector || typeof selector !== "string") continue;
      try {
        const el = document.querySelector(selector);
        if (el) return el;
      } catch {
        // Skip invalid selector syntax
      }
    }
    return null;
  }

  function waitForField(selectors, timeoutMs = FIELD_WAIT_TIMEOUT_MS) {
    const immediate = findFirstMatchingElement(selectors);
    if (immediate) return Promise.resolve(immediate);

    return new Promise((resolve) => {
      let settled = false;
      const done = (el) => {
        if (settled) return;
        settled = true;
        observer.disconnect();
        clearTimeout(timer);
        resolve(el);
      };

      const observer = new MutationObserver(() => {
        const found = findFirstMatchingElement(selectors);
        if (found) done(found);
      });

      observer.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["id", "name", "class", "type"]
      });

      const timer = setTimeout(() => {
        done(findFirstMatchingElement(selectors));
      }, timeoutMs);
    });
  }

  function getNativeValueSetter(element) {
    if (element instanceof HTMLTextAreaElement) {
      return Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    }
    if (element instanceof HTMLSelectElement) {
      return Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    }
    if (element instanceof HTMLInputElement) {
      return Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    }
    return null;
  }

  function matchSelectOption(selectEl, targetValue) {
    const needle = String(targetValue).trim().toLowerCase();
    if (!needle) return null;
    const options = Array.from(selectEl.options);
    const exactValue = options.find((opt) => opt.value.trim().toLowerCase() === needle);
    if (exactValue) return exactValue.value;
    const exactText = options.find((opt) => (opt.textContent || "").trim().toLowerCase() === needle);
    if (exactText) return exactText.value;
    const partialText = options.find((opt) => (opt.textContent || "").trim().toLowerCase().includes(needle));
    if (partialText) return partialText.value;
    return null;
  }

  function setControlledFieldValue(element, rawValue) {
    let valueToSet = String(rawValue);

    if (element instanceof HTMLSelectElement) {
      const matched = matchSelectOption(element, valueToSet);
      if (matched === null) {
        return { ok: false, reason: "no matching option" };
      }
      valueToSet = matched;
    }

    const setter = getNativeValueSetter(element);
    if (setter) {
      setter.call(element, valueToSet);
    } else {
      element.value = valueToSet;
    }

    element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    element.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    element.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
    element.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));

    return { ok: true };
  }

  function highlightFilledField(element) {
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
    }, HIGHLIGHT_DURATION_MS);
  }

  // --- Chrome Messaging Helpers ---

  function sendMessage(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false, error: "No response from extension service worker." });
        });
      } catch {
        resolve({ ok: false, error: "Extension context was invalidated. Reload the page." });
      }
    });
  }

  function clampNumber(value, min, max, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  }

  async function refreshSettings() {
    const res = await sendMessage({ type: "GET_SETTINGS" });
    if (res?.ok && res.settings) {
      state.hasApiKey = Boolean(res.settings.hasApiKey);
      state.dateFormat = res.settings.dateFormat === "DD/MM/YYYY" ? "DD/MM/YYYY" : "MM/DD/YYYY";
      state.phiConsentAccepted = Boolean(res.settings.phiConsentAccepted);
      state.pageDelaySeconds = clampNumber(res.settings.pageDelaySeconds, 3, 60, 7);
      state.maxPagesPerRun = clampNumber(res.settings.maxPagesPerRun, 1, 200, 40);
    }
    render();
  }

  // --- File Reading, Validation & Image Preprocessing ---

  function inferMediaType(file) {
    if (file.type && ALLOWED_MIME.has(file.type.toLowerCase())) {
      return file.type.toLowerCase() === "image/jpg" ? "image/jpeg" : file.type.toLowerCase();
    }
    const lower = (file.name || "").toLowerCase();
    if (lower.endsWith(".pdf")) return "application/pdf";
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    return "";
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const commaIdx = result.indexOf(",");
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error("Could not read the selected file."));
      reader.readAsDataURL(file);
    });
  }

  /**
   * Preprocesses handwritten medication photos on an offscreen canvas:
   * - Downscales so longest side <= 2000px
   * - Converts to luminance grayscale
   * - Slightly increases contrast
   * - Encodes as JPEG quality 0.9
   * PDFs are returned unchanged.
   */
  async function preprocessMedicationFile(file, mediaType) {
    if (mediaType === "application/pdf") {
      const base64Data = await readFileAsBase64(file);
      return { mediaType: "application/pdf", base64Data };
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Could not decode image for preprocessing."));
        el.src = objectUrl;
      });

      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      const longest = Math.max(srcW, srcH, 1);
      const scale = longest > IMAGE_MAX_LONGEST_SIDE ? IMAGE_MAX_LONGEST_SIDE / longest : 1;
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement("canvas");
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        const fallbackBase64 = await readFileAsBase64(file);
        return { mediaType, base64Data: fallbackBase64 };
      }

      ctx.drawImage(img, 0, 0, dstW, dstH);
      const imageData = ctx.getImageData(0, 0, dstW, dstH);
      const pixels = imageData.data;

      for (let i = 0; i < pixels.length; i += 4) {
        const gray = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
        const contrasted = (gray - 128) * IMAGE_CONTRAST_FACTOR + 128;
        const clamped = contrasted < 0 ? 0 : contrasted > 255 ? 255 : Math.round(contrasted);
        pixels[i] = clamped;
        pixels[i + 1] = clamped;
        pixels[i + 2] = clamped;
      }

      ctx.putImageData(imageData, 0, 0);
      const dataUrl = canvas.toDataURL("image/jpeg", IMAGE_JPEG_QUALITY);
      const commaIdx = dataUrl.indexOf(",");
      const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

      return { mediaType: "image/jpeg", base64Data };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  /**
   * Prepares a single PNG/JPG infusion form image in FULL COLOR (no binarization
   * or contrast boost so faint pencil circles survive), downscaled to <= 2200px
   * longest side JPEG 0.92, plus a 600px review thumbnail.
   */
  async function prepareInfusionSingleImage(file) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Could not decode the selected image."));
        el.src = objectUrl;
      });

      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      const longest = Math.max(srcW, srcH, 1);
      const scale =
        longest > INFUSION_IMAGE_MAX_LONGEST_SIDE
          ? INFUSION_IMAGE_MAX_LONGEST_SIDE / longest
          : 1;
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement("canvas");
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) {
        const fallbackBase64 = await readFileAsBase64(file);
        return {
          imageBase64: fallbackBase64,
          thumbnailDataUrl: `data:image/jpeg;base64,${fallbackBase64}`
        };
      }

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, dstW, dstH);
      ctx.drawImage(img, 0, 0, dstW, dstH);

      const fullDataUrl = canvas.toDataURL("image/jpeg", INFUSION_IMAGE_JPEG_QUALITY);
      const commaIdx = fullDataUrl.indexOf(",");
      const imageBase64 = commaIdx >= 0 ? fullDataUrl.slice(commaIdx + 1) : fullDataUrl;

      const thumbScale = Math.min(1, INFUSION_THUMB_WIDTH / Math.max(dstW, 1));
      const thumbW = Math.max(1, Math.round(dstW * thumbScale));
      const thumbH = Math.max(1, Math.round(dstH * thumbScale));
      const thumbCanvas = document.createElement("canvas");
      thumbCanvas.width = thumbW;
      thumbCanvas.height = thumbH;
      const thumbCtx = thumbCanvas.getContext("2d", { alpha: false });
      let thumbnailDataUrl = fullDataUrl;
      if (thumbCtx) {
        thumbCtx.fillStyle = "#ffffff";
        thumbCtx.fillRect(0, 0, thumbW, thumbH);
        thumbCtx.drawImage(canvas, 0, 0, thumbW, thumbH);
        thumbnailDataUrl = thumbCanvas.toDataURL("image/jpeg", INFUSION_THUMB_QUALITY);
      }

      canvas.width = 0;
      canvas.height = 0;
      thumbCanvas.width = 0;
      thumbCanvas.height = 0;

      return { imageBase64, thumbnailDataUrl };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  function handleIntakeFileSelection(file) {
    if (!file) return;
    const intake = state.intake;
    const mediaType = inferMediaType(file);

    if (!mediaType || !ALLOWED_EXTENSIONS.test(file.name || "")) {
      intake.selectedFile = null;
      intake.statusKind = "error";
      intake.statusMessage = "Unsupported file type. Please choose a PDF, PNG, or JPG file.";
      render();
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      intake.selectedFile = null;
      intake.statusKind = "error";
      intake.statusMessage = "File is larger than 10 MB. Please upload a smaller intake form.";
      render();
      return;
    }

    readFileAsBase64(file)
      .then((base64Data) => {
        intake.selectedFile = {
          name: file.name,
          size: file.size,
          mediaType,
          base64Data
        };
        intake.statusKind = "idle";
        intake.statusMessage = "File ready. Click Extract to read fields.";
        intake.fillReport = [];
        intake.missingKeys = [];
        render();
      })
      .catch(() => {
        intake.selectedFile = null;
        intake.statusKind = "error";
        intake.statusMessage = "Could not read the selected file. Please try again.";
        render();
      });
  }

  function handleMedicationFileSelection(file) {
    if (!file) return;
    const med = state.medication;
    const mediaType = inferMediaType(file);

    if (!mediaType || !ALLOWED_EXTENSIONS.test(file.name || "")) {
      med.selectedFile = null;
      med.statusKind = "error";
      med.statusMessage = "Unsupported file type. Please choose a PDF, PNG, or JPG file.";
      render();
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      med.selectedFile = null;
      med.statusKind = "error";
      med.statusMessage = "File is larger than 10 MB. Please upload a smaller photo or PDF.";
      render();
      return;
    }

    med.selectedFile = {
      name: file.name,
      size: file.size,
      mediaType,
      rawFile: file
    };
    med.statusKind = "idle";
    med.statusMessage = "File ready. Click Extract medications to transcribe.";
    render();
  }

  function createPendingInfusionPage(pageNumber, thumbnailDataUrl = null) {
    return {
      pageNumber,
      status: "pending", // "pending" | "running" | "done" | "failed" | "skipped"
      rescanning: false,
      errorMessage: "",
      isIvInfusionForm: true,
      includeInWord: true,
      verified: false,
      expanded: false,
      showThumbnail: false,
      thumbnailDataUrl,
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

  async function closeInfusionPdfSession() {
    const sessionId = state.infusion.selectedFile?.pdfSessionId;
    if (sessionId) {
      await sendMessage({ type: "PDF_CLOSE_DOCUMENT", sessionId });
    }
  }

  async function handleInfusionFileSelection(file) {
    if (!file) return;
    const inf = state.infusion;
    if (inf.running) {
      inf.cancelRequested = true;
    }

    const mediaType = inferMediaType(file);
    if (!mediaType || !ALLOWED_EXTENSIONS.test(file.name || "")) {
      inf.statusKind = "error";
      inf.statusMessage = "Unsupported file type. Please choose a PDF, PNG, or JPG file.";
      render();
      return;
    }

    if (file.size > MAX_INFUSION_FILE_BYTES) {
      inf.statusKind = "error";
      inf.statusMessage = "File exceeds the 50 MB limit for bulk infusion forms.";
      render();
      return;
    }

    await closeInfusionPdfSession();

    state.infusion = createEmptyInfusionState();
    state.infusion.loadingFile = true;
    state.infusion.statusKind = "idle";
    state.infusion.statusMessage =
      mediaType === "application/pdf"
        ? "Loading PDF locally with pdf.js..."
        : "Preparing color image for review...";
    render();

    try {
      if (mediaType === "application/pdf") {
        const pdfBase64 = await readFileAsBase64(file);
        const loadRes = await sendMessage({
          type: "PDF_LOAD_DOCUMENT",
          pdfBase64
        });

        if (!loadRes?.ok || !loadRes.sessionId || !loadRes.pageCount) {
          state.infusion.loadingFile = false;
          state.infusion.statusKind = "error";
          state.infusion.statusMessage =
            loadRes?.error || "Could not open PDF file. Ensure pdf.js files are in extension/lib/.";
          render();
          return;
        }

        const pageCount = Number(loadRes.pageCount);
        state.infusion.loadingFile = false;
        state.infusion.selectedFile = {
          name: file.name,
          size: file.size,
          mediaType,
          pageCount,
          pdfSessionId: loadRes.sessionId,
          singleImageBase64: null,
          singleThumbDataUrl: null
        };
        state.infusion.pages = Array.from({ length: pageCount }, (_, i) =>
          createPendingInfusionPage(i + 1)
        );
        state.infusion.statusKind = "idle";
        state.infusion.statusMessage = `Loaded ${pageCount} ${pageCount === 1 ? "page" : "pages"}. Click Extract all pages to begin.`;
        render();
        clampPanelIntoViewport();
      } else {
        const prepared = await prepareInfusionSingleImage(file);
        state.infusion.loadingFile = false;
        state.infusion.selectedFile = {
          name: file.name,
          size: file.size,
          mediaType: "image/jpeg",
          pageCount: 1,
          pdfSessionId: null,
          singleImageBase64: prepared.imageBase64,
          singleThumbDataUrl: prepared.thumbnailDataUrl
        };
        state.infusion.pages = [createPendingInfusionPage(1, prepared.thumbnailDataUrl)];
        state.infusion.statusKind = "idle";
        state.infusion.statusMessage = "Loaded 1 page image. Click Extract all pages to begin.";
        render();
        clampPanelIntoViewport();
      }
    } catch (err) {
      state.infusion.loadingFile = false;
      state.infusion.statusKind = "error";
      state.infusion.statusMessage =
        err instanceof Error ? err.message : "Could not read the selected file.";
      render();
    }
  }

  // --- Patient Intake Workflows ---

  async function runIntakeExtraction() {
    const intake = state.intake;
    if (!intake.selectedFile || intake.extracting) return;

    if (!state.phiConsentAccepted) {
      intake.statusKind = "error";
      intake.statusMessage = "Acknowledge the PHI cloud processing notice before extracting.";
      render();
      return;
    }

    if (!state.hasApiKey) {
      intake.statusKind = "error";
      intake.statusMessage = "No Gemini API key configured. Open Extension Options to add your key.";
      render();
      return;
    }

    intake.extracting = true;
    intake.statusKind = "idle";
    intake.statusMessage = "Extracting fields from intake form...";
    intake.fillReport = [];
    intake.missingKeys = [];
    render();

    const response = await sendMessage({
      type: "EXTRACT_PATIENT_DATA",
      file: {
        name: intake.selectedFile.name,
        mediaType: intake.selectedFile.mediaType,
        base64Data: intake.selectedFile.base64Data
      }
    });

    intake.extracting = false;

    if (!response?.ok || !response.data) {
      if (response?.code === "MISSING_API_KEY") {
        state.hasApiKey = false;
      }
      intake.statusKind = "error";
      intake.statusMessage = response?.error || "Extraction failed. Please try again.";
      render();
      return;
    }

    const data = response.data;
    intake.extracted = data;
    intake.dobEditedManually = false;
    intake.editedValues = {
      name: data.name ?? "",
      dateOfBirth: data.dateOfBirth ?? "",
      allergies: data.allergies ?? "",
      currentMedications: data.currentMedications ?? "",
      reasonForVisit: data.reasonForVisit ?? ""
    };

    intake.statusKind = "success";
    intake.statusMessage = "Review extracted values, correct any errors, then click Fill it.";
    render();
  }

  async function runIntakeFill(onlyKeys = null) {
    const intake = state.intake;
    if (intake.filling) return;
    const keysToProcess = Array.isArray(onlyKeys) && onlyKeys.length > 0
      ? onlyKeys
      : FIELD_CONFIG.map((f) => f.key);

    intake.filling = true;
    intake.statusKind = "idle";
    intake.statusMessage = "Locating hospital form fields...";
    render();

    const reportByKey = new Map(intake.fillReport.map((item) => [item.key, item]));

    await Promise.all(
      keysToProcess.map(async (key) => {
        const meta = FIELD_CONFIG.find((f) => f.key === key);
        const label = meta ? meta.label : key;
        const rawVal = (intake.editedValues[key] || "").trim();

        if (!rawVal) {
          reportByKey.set(key, {
            key,
            label,
            status: "skipped",
            reason: "empty value"
          });
          return;
        }

        const selectors = FIELD_SELECTORS[key] || [];
        const element = await waitForField(selectors, FIELD_WAIT_TIMEOUT_MS);

        if (!element) {
          reportByKey.set(key, {
            key,
            label,
            status: "missing",
            reason: "field not found"
          });
          return;
        }

        let valueToFill = rawVal;
        if (key === "dateOfBirth") {
          const isDateInput = element instanceof HTMLInputElement && element.type === "date";
          const isoSource = intake.dobEditedManually ? null : intake.extracted?.dateOfBirthISO ?? null;
          const resolved = resolveDateForField(rawVal, isoSource, state.dateFormat, isDateInput);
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
          reportByKey.set(key, {
            key,
            label,
            status: "missing",
            reason: result.reason || "could not set value"
          });
          return;
        }

        highlightFilledField(element);
        reportByKey.set(key, {
          key,
          label,
          status: "filled",
          reason: "filled"
        });
      })
    );

    const orderedReport = FIELD_CONFIG
      .map((f) => reportByKey.get(f.key))
      .filter(Boolean);

    const missingKeys = orderedReport
      .filter((item) => item.status === "missing")
      .map((item) => item.key);

    const filledCount = orderedReport.filter((item) => item.status === "filled").length;

    intake.filling = false;
    intake.fillReport = orderedReport;
    intake.missingKeys = missingKeys;

    if (missingKeys.length > 0) {
      intake.statusKind = "error";
      intake.statusMessage = `Filled ${filledCount} field(s); ${missingKeys.length} not found. Verify form and retry.`;
    } else if (filledCount > 0) {
      intake.statusKind = "success";
      intake.statusMessage = `Filled ${filledCount} field(s). Review the page and click Save manually.`;
    } else {
      intake.statusKind = "idle";
      intake.statusMessage = "No non-empty fields to fill.";
    }

    render();
    const reportEl = body.querySelector(".pia-report");
    if (reportEl && typeof reportEl.scrollIntoView === "function") {
      reportEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function clearIntakeMemory() {
    state.intake = createEmptyIntakeState();
    state.intake.statusMessage = "Cleared from memory.";
    render();
  }

  // --- Medication List Workflows ---

  async function runMedicationExtraction() {
    const med = state.medication;
    if (!med.selectedFile || med.extracting) return;

    if (!state.phiConsentAccepted) {
      med.statusKind = "error";
      med.statusMessage = "Acknowledge the PHI cloud processing notice before extracting.";
      render();
      return;
    }

    if (!state.hasApiKey) {
      med.statusKind = "error";
      med.statusMessage = "No Gemini API key configured. Open Extension Options to add your key.";
      render();
      return;
    }

    med.extracting = true;
    med.statusKind = "idle";
    med.statusMessage =
      med.selectedFile.mediaType === "application/pdf"
        ? "Transcribing medication list PDF..."
        : "Enhancing image contrast and transcribing handwriting...";
    render();

    let prepared;
    try {
      prepared = await preprocessMedicationFile(
        med.selectedFile.rawFile,
        med.selectedFile.mediaType
      );
    } catch (prepErr) {
      med.extracting = false;
      med.statusKind = "error";
      med.statusMessage =
        prepErr instanceof Error ? prepErr.message : "Could not process the selected image.";
      render();
      return;
    }

    const response = await sendMessage({
      type: "EXTRACT_MEDICATION_LIST",
      file: {
        name: med.selectedFile.name,
        mediaType: prepared.mediaType,
        base64Data: prepared.base64Data
      }
    });

    med.extracting = false;

    if (!response?.ok || !response.data) {
      if (response?.code === "MISSING_API_KEY") {
        state.hasApiKey = false;
      }
      med.statusKind = "error";
      med.statusMessage = response?.error || "Medication extraction failed. Please try again.";
      render();
      return;
    }

    const data = response.data;
    med.hasExtracted = true;
    med.patientName = {
      text: data.patientName?.text ?? "",
      status: data.patientName?.status === "unclear" ? "unclear" : "clear"
    };
    med.listDate = {
      text: data.listDate?.text ?? "",
      status: data.listDate?.status === "unclear" ? "unclear" : "clear"
    };
    med.overallNotes = data.overallNotes ?? "";
    med.medications = (Array.isArray(data.medications) ? data.medications : []).map((row, idx) => ({
      id: nextMedRowId++,
      lineNumber: row.lineNumber || idx + 1,
      rawText: row.rawText ?? "",
      medication: row.medication ?? "",
      strength: row.strength ?? "",
      instructions: row.instructions ?? "",
      frequencyInterpreted: row.frequencyInterpreted ?? "",
      notes: row.notes ?? "",
      confidence: row.confidence || "low",
      status: row.status === "unclear" ? "unclear" : "clear",
      verified: false
    }));

    if (med.medications.length === 0) {
      med.statusKind = "error";
      med.statusMessage = "No medications detected. Try a clearer photo";
    } else {
      const unclearCount = med.medications.filter(
        (r) => r.status === "unclear" || r.confidence === "low"
      ).length;
      med.statusKind = "success";
      med.statusMessage =
        unclearCount > 0
          ? `Extracted ${med.medications.length} medication(s); ${unclearCount} marked unclear — verify highlighted rows.`
          : `Extracted ${med.medications.length} medication(s). Review every row before downloading.`;
    }

    render();
    clampPanelIntoViewport();
  }

  function buildDocxFilename() {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = pad2(now.getMonth() + 1);
    const dd = pad2(now.getDate());
    const hh = pad2(now.getHours());
    const min = pad2(now.getMinutes());
    return `Medication_List_${yyyy}-${mm}-${dd}_${hh}${min}.docx`;
  }

  async function runDownloadWordDocx() {
    const med = state.medication;
    if (med.medications.length === 0 || med.downloading) return;

    med.downloading = true;
    med.statusKind = "idle";
    med.statusMessage = "Building Word document...";
    render();

    const docData = {
      patientName: {
        text: med.patientName.text,
        status: med.patientName.status
      },
      listDate: {
        text: med.listDate.text,
        status: med.listDate.status
      },
      generatedOn: new Date().toLocaleString(),
      sourceFileName: med.selectedFile?.name || "Manual entry",
      medications: med.medications.map((row, idx) => ({
        lineNumber: idx + 1,
        rawText: row.rawText,
        medication: row.medication,
        strength: row.strength,
        instructions: row.instructions,
        frequencyInterpreted: row.frequencyInterpreted,
        notes: row.notes,
        confidence: row.confidence,
        status: row.status
      })),
      overallNotes: med.overallNotes
    };

    const filename = buildDocxFilename();

    try {
      const docxMod = await import(chrome.runtime.getURL("docx-builder.js"));
      const blob = docxMod.buildMedicationDocx(docData);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      shadow.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      med.downloading = false;
      med.statusKind = "success";
      med.statusMessage = "Word document downloaded.";
      render();
      return;
    } catch {
      // Fallback when host page CSP blocks dynamic module import from chrome-extension://
    }

    const fallbackRes = await sendMessage({
      type: "DOWNLOAD_MEDICATION_DOCX",
      docData,
      filename
    });

    med.downloading = false;
    if (fallbackRes?.ok) {
      med.statusKind = "success";
      med.statusMessage = "Word document downloaded.";
    } else {
      med.statusKind = "error";
      med.statusMessage = fallbackRes?.error || "Could not download Word document.";
    }
    render();
  }

  function addMedicationRow() {
    state.medication.medications.push({
      id: nextMedRowId++,
      lineNumber: state.medication.medications.length + 1,
      rawText: "",
      medication: "",
      strength: "",
      instructions: "",
      frequencyInterpreted: "",
      notes: "",
      confidence: "medium",
      status: "clear",
      verified: false
    });
    state.medication.hasExtracted = true;
    render();
    clampPanelIntoViewport();
  }

  function deleteMedicationRow(rowId) {
    state.medication.medications = state.medication.medications.filter((r) => r.id !== rowId);
    render();
  }

  function toggleMedicationRowVerified(rowId) {
    const row = state.medication.medications.find((r) => r.id === rowId);
    if (!row) return;
    row.verified = !row.verified;
    render();
  }

  function clearMedicationMemory() {
    state.medication = createEmptyMedicationState();
    state.medication.statusMessage = "Cleared from memory.";
    render();
  }

  // --- Bulk Infusion Forms Workflows (NEVER touch FIELD_SELECTORS or host page) ---

  function interruptibleDelay(seconds) {
    const ms = Math.max(0, seconds * 1000);
    if (ms === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        if (state.infusion.cancelRequested || Date.now() - start >= ms) {
          resolve();
          return;
        }
        setTimeout(tick, 200);
      };
      setTimeout(tick, Math.min(200, ms));
    });
  }

  async function renderInfusionPageImage(pageNumber) {
    const selected = state.infusion.selectedFile;
    if (!selected) {
      throw new Error("No infusion file loaded.");
    }
    if (selected.mediaType !== "application/pdf") {
      return {
        imageBase64: selected.singleImageBase64,
        thumbnailDataUrl: selected.singleThumbDataUrl
      };
    }

    const renderRes = await sendMessage({
      type: "PDF_RENDER_PAGE",
      sessionId: selected.pdfSessionId,
      pageNumber
    });
    if (!renderRes?.ok || !renderRes.imageBase64) {
      throw new Error(renderRes?.error || `Could not render PDF page ${pageNumber}.`);
    }
    return {
      imageBase64: renderRes.imageBase64,
      thumbnailDataUrl: renderRes.thumbnailDataUrl || null
    };
  }

  function applyInfusionExtractionToPage(page, data) {
    page.errorMessage = "";
    page.verified = false;
    page.isIvInfusionForm = Boolean(data.isIvInfusionForm);
    page.formTitle = data.formTitle ?? "";
    page.header = {
      approved: data.header?.approved ?? "",
      accountNumber: data.header?.accountNumber ?? "",
      patientName: data.header?.patientName ?? "",
      dob: data.header?.dob ?? "",
      dateOfService: data.header?.dateOfService ?? ""
    };
    page.vitals = {
      bp: data.vitals?.bp ?? "",
      pulse: data.vitals?.pulse ?? "",
      temp: data.vitals?.temp ?? "",
      spo2: data.vitals?.spo2 ?? "",
      respirations: data.vitals?.respirations ?? "",
      weight: data.vitals?.weight ?? "",
      pain: data.vitals?.pain ?? ""
    };
    page.unclearFields = Array.isArray(data.unclearFields) ? [...data.unclearFields] : [];
    page.marginNotes = data.marginNotes ?? "";
    page.notes = data.notes ?? "";
    page.pageNotes = data.pageNotes ?? "";
    page.rows = (Array.isArray(data.rows) ? data.rows : []).map((row, idx) => ({
      id: nextInfRowId++,
      rowNumber: row.rowNumber || idx + 1,
      startTime: row.startTime ?? "",
      medication: row.medication ?? "",
      dose: row.dose ?? "",
      route: row.route ?? "",
      waste: row.waste ?? "",
      comments: row.comments ?? "",
      stopTime: row.stopTime ?? "",
      rowSource: row.rowSource || "circled",
      circleCertainty: row.circleCertainty === "clear" ? "clear" : "uncertain",
      keptConfirmed: false,
      verified: false,
      unclearFields: Array.isArray(row.unclearFields) ? [...row.unclearFields] : [],
      rowNotes: row.rowNotes ?? "",
      nsCombo: Boolean(row.nsCombo),
      nsVolume: row.nsVolume ?? "",
      circledValues: {
        medication: row.circledValues?.medication ?? null,
        dose: row.circledValues?.dose ?? null,
        route: row.circledValues?.route ?? null
      }
    }));

    if (!page.isIvInfusionForm) {
      page.status = "skipped";
      page.includeInWord = false;
      page.expanded = false;
    } else {
      page.status = "done";
      page.includeInWord = true;
      // Auto-fill common Date of Service from first successful page that has a date
      const pageDos = page.header.dateOfService.trim();
      if (pageDos && !state.infusion.commonDateEditedManually && !state.infusion.commonDateOfService.trim()) {
        state.infusion.commonDateOfService = pageDos;
      }
    }
  }

  async function processSingleInfusionPage(page, useRescanModel = false) {
    const rendered = await renderInfusionPageImage(page.pageNumber);
    if (rendered.thumbnailDataUrl) {
      page.thumbnailDataUrl = rendered.thumbnailDataUrl;
    }

    const response = await sendMessage({
      type: "EXTRACT_IV_INFUSION_PAGE",
      pageImageBase64: rendered.imageBase64,
      pageNumber: page.pageNumber,
      useRescanModel
    });

    if (!response?.ok || !response.data) {
      if (response?.code === "MISSING_API_KEY") {
        state.hasApiKey = false;
      }
      return {
        ok: false,
        code: response?.code || "EXTRACTION_ERROR",
        error: response?.error || `Page ${page.pageNumber} extraction failed.`
      };
    }

    applyInfusionExtractionToPage(page, response.data);
    return { ok: true };
  }

  async function runInfusionBatchExtraction(resumeOnly = false) {
    const inf = state.infusion;
    if (!inf.selectedFile || inf.running || inf.loadingFile) return;

    if (!state.phiConsentAccepted) {
      inf.statusKind = "error";
      inf.statusMessage = "Acknowledge the PHI cloud processing notice before extracting.";
      render();
      return;
    }

    if (!state.hasApiKey) {
      inf.statusKind = "error";
      inf.statusMessage = "No Gemini API key configured. Open Extension Options to add your key.";
      render();
      return;
    }

    const targets = inf.pages.filter((p) =>
      resumeOnly ? p.status === "pending" : p.status === "pending" || p.status === "failed"
    );

    if (targets.length === 0) {
      inf.statusKind = "idle";
      inf.statusMessage = "All pages have already been processed.";
      render();
      return;
    }

    inf.running = true;
    inf.cancelRequested = false;
    inf.dailyLimitReached = false;
    inf.statusKind = "idle";
    render();
    clampPanelIntoViewport();

    const maxThisRun = Math.max(1, state.maxPagesPerRun || 40);
    let processedInRun = 0;
    let stoppedForLimit = false;
    let stoppedForMaxPages = false;

    for (let i = 0; i < targets.length; i++) {
      if (inf.cancelRequested) {
        break;
      }

      if (processedInRun >= maxThisRun) {
        stoppedForMaxPages = true;
        break;
      }

      if (processedInRun > 0) {
        inf.statusMessage = `Waiting ${state.pageDelaySeconds}s before page ${targets[i].pageNumber} (free-tier pacing)...`;
        render();
        await interruptibleDelay(state.pageDelaySeconds);
        if (inf.cancelRequested) {
          break;
        }
      }

      const page = targets[i];
      inf.currentPageNumber = page.pageNumber;
      page.status = "running";
      page.errorMessage = "";
      inf.statusKind = "idle";
      inf.statusMessage = `Extracting page ${page.pageNumber} of ${inf.pages.length}...`;
      render();

      let result;
      try {
        result = await processSingleInfusionPage(page, false);
      } catch (err) {
        result = {
          ok: false,
          code: "RENDER_ERROR",
          error: err instanceof Error ? err.message : "Could not process page."
        };
      }

      processedInRun++;

      if (!result.ok) {
        if (result.code === "DAILY_QUOTA_EXCEEDED") {
          page.status = "pending";
          page.errorMessage = "";
          inf.dailyLimitReached = true;
          stoppedForLimit = true;
          break;
        }
        if (result.code === "MISSING_API_KEY") {
          page.status = "pending";
          inf.statusKind = "error";
          inf.statusMessage = result.error;
          break;
        }
        page.status = "failed";
        page.includeInWord = false;
        page.errorMessage = result.error;
      }

      render();
    }

    inf.running = false;
    inf.currentPageNumber = 0;

    // Expand first valid done page automatically if none are expanded
    if (!inf.pages.some((p) => p.expanded)) {
      const firstDone = inf.pages.find((p) => p.status === "done");
      if (firstDone) firstDone.expanded = true;
    }

    const pendingCount = inf.pages.filter((p) => p.status === "pending").length;
    const failedCount = inf.pages.filter((p) => p.status === "failed").length;
    const doneCount = inf.pages.filter((p) => p.status === "done").length;

    if (stoppedForLimit) {
      inf.statusKind = "error";
      inf.statusMessage = "Daily free limit reached. Download what is done or resume later";
    } else if (inf.cancelRequested) {
      inf.statusKind = "idle";
      inf.statusMessage = `Cancelled. ${doneCount} page(s) done, ${pendingCount} remaining. Download what is done or resume remaining pages.`;
    } else if (stoppedForMaxPages && pendingCount > 0) {
      inf.statusKind = "idle";
      inf.statusMessage = `Reached max pages per run (${maxThisRun}). ${doneCount} page(s) done, ${pendingCount} pending — click Resume remaining pages to continue.`;
    } else if (failedCount > 0) {
      inf.statusKind = "error";
      inf.statusMessage = `Finished batch: ${doneCount} infusion form(s) extracted, ${failedCount} page(s) failed (use Retry this page).`;
    } else if (doneCount === 0) {
      inf.statusKind = "error";
      inf.statusMessage = "No valid infusion forms detected in this file.";
    } else {
      inf.statusKind = "success";
      inf.statusMessage = `Extracted ${doneCount} infusion ${doneCount === 1 ? "form" : "forms"}. Review every patient before downloading.`;
    }

    inf.cancelRequested = false;
    render();
    clampPanelIntoViewport();
  }

  async function retryOrRescanInfusionPage(pageNumber, useRescanModel) {
    const inf = state.infusion;
    if (inf.running) return;
    const page = inf.pages.find((p) => p.pageNumber === pageNumber);
    if (!page || page.rescanning) return;

    if (!state.phiConsentAccepted || !state.hasApiKey) {
      inf.statusKind = "error";
      inf.statusMessage = !state.phiConsentAccepted
        ? "Acknowledge the PHI cloud processing notice before extracting."
        : "No Gemini API key configured. Open Extension Options to add your key.";
      render();
      return;
    }

    page.rescanning = true;
    if (!useRescanModel) {
      page.status = "running";
    }
    inf.statusKind = "idle";
    inf.statusMessage = useRescanModel
      ? `Re-scanning page ${pageNumber} with stronger model...`
      : `Retrying page ${pageNumber}...`;
    render();

    try {
      const result = await processSingleInfusionPage(page, useRescanModel);
      page.rescanning = false;

      if (!result.ok) {
        if (result.code === "DAILY_QUOTA_EXCEEDED") {
          inf.dailyLimitReached = true;
          inf.statusKind = "error";
          inf.statusMessage = "Daily free limit reached. Download what is done or resume later";
        } else {
          if (!useRescanModel) {
            page.status = "failed";
            page.includeInWord = false;
            page.errorMessage = result.error;
          }
          inf.statusKind = "error";
          inf.statusMessage = result.error;
        }
      } else {
        page.expanded = true;
        inf.statusKind = "success";
        inf.statusMessage = useRescanModel
          ? `Page ${pageNumber} re-scanned with stronger model. Review updated values.`
          : `Page ${pageNumber} extracted successfully.`;
      }
    } catch (err) {
      page.rescanning = false;
      if (!useRescanModel) {
        page.status = "failed";
        page.errorMessage = err instanceof Error ? err.message : "Could not process page.";
      }
      inf.statusKind = "error";
      inf.statusMessage = err instanceof Error ? err.message : "Could not process page.";
    }

    render();
  }

  function addInfusionRow(pageNumber) {
    const page = state.infusion.pages.find((p) => p.pageNumber === pageNumber);
    if (!page) return;
    page.rows.push({
      id: nextInfRowId++,
      rowNumber: page.rows.length + 1,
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
      rowNotes: "",
      nsCombo: false,
      nsVolume: "",
      circledValues: { medication: null, dose: null, route: null }
    });
    render();
  }

  function deleteInfusionRow(pageNumber, rowId) {
    const page = state.infusion.pages.find((p) => p.pageNumber === pageNumber);
    if (!page) return;
    page.rows = page.rows.filter((r) => r.id !== rowId);
    render();
  }

  function keepUncertainInfusionRow(pageNumber, rowId) {
    const page = state.infusion.pages.find((p) => p.pageNumber === pageNumber);
    if (!page) return;
    const row = page.rows.find((r) => r.id === rowId);
    if (!row) return;
    // Mark clinician-confirmed while preserving circleCertainty: "uncertain"
    // so Word export still shades this kept row orange with "(check circle)".
    row.keptConfirmed = true;
    render();
  }

  function toggleInfusionRowVerified(pageNumber, rowId) {
    const page = state.infusion.pages.find((p) => p.pageNumber === pageNumber);
    if (!page) return;
    const row = page.rows.find((r) => r.id === rowId);
    if (!row) return;
    row.verified = !row.verified;
    render();
  }

  function toggleInfusionPageVerified(pageNumber) {
    const page = state.infusion.pages.find((p) => p.pageNumber === pageNumber);
    if (!page) return;
    page.verified = !page.verified;
    render();
  }

  function getIncludedInfusionPages() {
    return state.infusion.pages.filter(
      (p) => p.includeInWord && p.status === "done" && p.isIvInfusionForm
    );
  }

  function formatInfusionFallbackFilename(dateOfService, patientCount) {
    const rawDate = typeof dateOfService === "string" ? dateOfService.trim() : "";
    let safeDate = rawDate
      .replace(/\//g, "-")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
    if (!safeDate) {
      const now = new Date();
      safeDate = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    }
    return `Infusion_Records_${safeDate}_${patientCount}patients.docx`;
  }

  async function runDownloadInfusionDocx() {
    const inf = state.infusion;
    const includedPages = getIncludedInfusionPages();
    if (includedPages.length === 0 || inf.downloading) return;

    inf.downloading = true;
    inf.statusKind = "idle";
    inf.statusMessage = "Building multi-patient Word document...";
    render();

    const commonDate = inf.commonDateOfService.trim();
    const docData = {
      dateOfService: commonDate,
      patients: includedPages.map((p) => ({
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
          rowNotes: r.rowNotes,
          nsCombo: r.nsCombo || false,
          nsVolume: r.nsVolume || ""
        }))
      }))
    };

    const filename = formatInfusionFallbackFilename(commonDate, includedPages.length);

    try {
      const docxMod = await import(chrome.runtime.getURL("docx-builder.js"));
      const resolvedFilename = docxMod.formatIvInfusionDocxFilename
        ? docxMod.formatIvInfusionDocxFilename(commonDate, includedPages.length)
        : filename;
      const blob = docxMod.buildIvInfusionDocx(docData);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = resolvedFilename;
      shadow.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1200);

      inf.downloading = false;
      inf.statusKind = "success";
      inf.statusMessage = `Downloaded ${resolvedFilename} (${includedPages.length} ${includedPages.length === 1 ? "patient" : "patients"}).`;
      render();
      return;
    } catch {
      // Fallback when host CSP blocks dynamic import of docx-builder.js
    }

    const fallbackRes = await sendMessage({
      type: "DOWNLOAD_IV_INFUSION_DOCX",
      docData,
      filename
    });

    inf.downloading = false;
    if (fallbackRes?.ok) {
      inf.statusKind = "success";
      inf.statusMessage = `Downloaded ${filename} (${includedPages.length} ${includedPages.length === 1 ? "patient" : "patients"}).`;
    } else {
      inf.statusKind = "error";
      inf.statusMessage = fallbackRes?.error || "Could not download Word document.";
    }
    render();
  }

  async function clearInfusionMemory() {
    state.infusion.cancelRequested = true;
    await closeInfusionPdfSession();
    state.infusion = createEmptyInfusionState();
    state.infusion.statusMessage = "Cleared infusion forms from memory.";
    render();
  }

  // Wipe all in-memory PHI across all three tabs when navigating away or closing tab
  const wipeOnUnload = () => {
    const sessionId = state.infusion.selectedFile?.pdfSessionId;
    if (sessionId) {
      try {
        chrome.runtime.sendMessage({ type: "PDF_CLOSE_DOCUMENT", sessionId });
      } catch {
        // Ignore unload messaging errors
      }
    }
    state.intake = createEmptyIntakeState();
    state.medication = createEmptyMedicationState();
    state.infusion = createEmptyInfusionState();
  };
  window.addEventListener("pagehide", wipeOnUnload);
  window.addEventListener("beforeunload", wipeOnUnload);

  // --- Mount Isolated Shadow DOM Panel ---

  const host = document.createElement("div");
  host.id = HOST_ID;
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });

  const styleLink = document.createElement("link");
  styleLink.rel = "stylesheet";
  styleLink.href = chrome.runtime.getURL("panel.css");
  shadow.appendChild(styleLink);

  const panel = document.createElement("section");
  panel.className = "pia-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Patient Intake AutoFill");
  shadow.appendChild(panel);

  const header = document.createElement("header");
  header.className = "pia-header";
  header.innerHTML = `
    <div class="pia-title-group">
      <span class="pia-logo" aria-hidden="true">Rx</span>
      <h2 class="pia-title">Patient Intake AutoFill</h2>
    </div>
    <div class="pia-header-actions">
      <button type="button" class="pia-icon-btn" data-action="options" title="Extension Options" aria-label="Open Extension Options">&#9881;</button>
      <button type="button" class="pia-icon-btn" data-action="collapse" title="Collapse panel" aria-label="Collapse panel" aria-expanded="true">&#8722;</button>
    </div>
  `;
  panel.appendChild(header);

  const body = document.createElement("div");
  body.className = "pia-body";
  panel.appendChild(body);

  function clampPanelIntoViewport() {
    if (!panel.style.left || panel.style.left === "auto") return;
    const currentLeft = parseFloat(panel.style.left) || 8;
    const currentTop = parseFloat(panel.style.top) || 8;
    const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
    panel.style.left = `${Math.min(Math.max(8, currentLeft), maxLeft)}px`;
    panel.style.top = `${Math.min(Math.max(8, currentTop), maxTop)}px`;
  }

  let dragState = null;

  header.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const rect = panel.getBoundingClientRect();
    dragState = {
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top
    };
    header.setPointerCapture(e.pointerId);
  });

  header.addEventListener("pointermove", (e) => {
    if (!dragState) return;
    const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
    const left = Math.min(Math.max(8, e.clientX - dragState.offsetX), maxLeft);
    const top = Math.min(Math.max(8, e.clientY - dragState.offsetY), maxTop);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.right = "auto";
    panel.style.bottom = "auto";
  });

  header.addEventListener("pointerup", () => {
    dragState = null;
  });

  header.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "collapse") {
      state.collapsed = !state.collapsed;
      panel.classList.toggle("is-collapsed", state.collapsed);
      btn.setAttribute("aria-expanded", String(!state.collapsed));
      btn.innerHTML = state.collapsed ? "+" : "&#8722;";
      btn.setAttribute("aria-label", state.collapsed ? "Expand panel" : "Collapse panel");
    } else if (action === "options") {
      sendMessage({ type: "OPEN_OPTIONS_PAGE" });
    }
  });

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderIntakeTab() {
    const intake = state.intake;
    const parts = [];

    parts.push(`
      <div class="pia-dropzone" data-role="intake-dropzone">
        <span class="pia-dropzone-label">Drop intake form or browse</span>
        <span class="pia-dropzone-hint">PDF, PNG, or JPG (max 10 MB)</span>
        <input class="pia-file-input" data-role="intake-file" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" aria-label="Upload patient intake form" />
      </div>
    `);

    if (intake.selectedFile) {
      parts.push(`
        <div class="pia-file-row">
          <span class="pia-file-name" title="${escapeHtml(intake.selectedFile.name)}">${escapeHtml(intake.selectedFile.name)}</span>
          <span class="pia-file-meta">${escapeHtml(formatBytes(intake.selectedFile.size))}</span>
        </div>
      `);
    }

    const extractDisabled = !intake.selectedFile || !state.hasApiKey || intake.extracting;
    parts.push(`
      <div class="pia-actions">
        <button type="button" class="pia-btn pia-btn-primary" data-action="intake-extract" ${extractDisabled ? "disabled" : ""}>
          ${intake.extracting ? '<span class="pia-spinner" aria-hidden="true"></span>Extracting...' : "Extract"}
        </button>
        <button type="button" class="pia-btn pia-btn-secondary" data-action="intake-clear">Clear</button>
      </div>
    `);

    const hasAnyValue =
      Boolean(intake.extracted) ||
      Object.values(intake.editedValues).some((v) => v.trim().length > 0);

    if (hasAnyValue) {
      const dobRaw = intake.editedValues.dateOfBirth;
      const dobAmbiguous = isAmbiguousDate(dobRaw);

      const fieldHtml = FIELD_CONFIG.map((field) => {
        const conf = intake.extracted?.confidence?.[field.key] || "";
        const isLow = conf === "low";
        const val = intake.editedValues[field.key] || "";
        const inputId = `pia-field-${field.key}`;
        const confidenceLabel = conf
          ? (isLow ? "Low confidence — verify" : `${conf.charAt(0).toUpperCase()}${conf.slice(1)} confidence`)
          : "";

        const control = field.multiline
          ? `<textarea id="${inputId}" class="pia-textarea" data-intake-field="${field.key}" placeholder="${escapeHtml(field.placeholder)}">${escapeHtml(val)}</textarea>`
          : `<input id="${inputId}" class="pia-input" type="text" data-intake-field="${field.key}" value="${escapeHtml(val)}" placeholder="${escapeHtml(field.placeholder)}" />`;

        const dobWarning = field.key === "dateOfBirth" && dobAmbiguous
          ? `<div class="pia-field-warning" role="note">Ambiguous date (month and day are both &le; 12). Output format is set to <strong>${escapeHtml(state.dateFormat)}</strong> — verify before filling.</div>`
          : "";

        return `
          <div class="pia-field ${isLow ? "is-low-confidence" : ""}">
            <div class="pia-field-head">
              <label class="pia-label" for="${inputId}">${escapeHtml(field.label)}</label>
              ${confidenceLabel ? `<span class="pia-confidence">${escapeHtml(confidenceLabel)}</span>` : ""}
            </div>
            ${control}
            ${dobWarning}
          </div>
        `;
      }).join("");

      parts.push(`<div class="pia-fields">${fieldHtml}</div>`);

      if (intake.extracted?.notes) {
        parts.push(`<div class="pia-notes"><strong>Model notes:</strong> ${escapeHtml(intake.extracted.notes)}</div>`);
      }

      const retryHtml = intake.missingKeys.length > 0
        ? `<button type="button" class="pia-btn pia-btn-retry" data-action="intake-retry-fill" ${intake.filling ? "disabled" : ""}>Retry Missing (${intake.missingKeys.length})</button>`
        : "";

      parts.push(`
        <div class="pia-actions">
          <button type="button" class="pia-btn pia-btn-primary" data-action="intake-fill" ${intake.filling ? "disabled" : ""}>
            ${intake.filling ? '<span class="pia-spinner" aria-hidden="true"></span>Filling...' : "Fill it"}
          </button>
          ${retryHtml}
        </div>
      `);
    }

    if (intake.statusMessage) {
      const statusClass = intake.statusKind === "error"
        ? "is-error"
        : intake.statusKind === "success"
          ? "is-success"
          : "";
      parts.push(`<div class="pia-status ${statusClass}" role="status" aria-live="polite">${escapeHtml(intake.statusMessage)}</div>`);
    }

    if (intake.fillReport.length > 0) {
      const items = intake.fillReport.map((item) => {
        if (item.status === "filled") {
          return `<li class="pia-report-item is-filled">&#10003; ${escapeHtml(item.label)} filled</li>`;
        }
        if (item.status === "missing") {
          return `<li class="pia-report-item is-missing">&#10007; ${escapeHtml(item.label)}: ${escapeHtml(item.reason)}</li>`;
        }
        return `<li class="pia-report-item is-skipped">&ndash; ${escapeHtml(item.label)}: ${escapeHtml(item.reason)}</li>`;
      }).join("");

      parts.push(`
        <div class="pia-report">
          <div class="pia-report-title">Fill report</div>
          <ul class="pia-report-list">${items}</ul>
        </div>
      `);
    }

    parts.push(`<div class="pia-safety-foot">Human review required — this extension never clicks Save or Submit.</div>`);
    return parts.join("");
  }

  function renderMedicationTab() {
    const med = state.medication;
    const parts = [];

    parts.push(`
      <div class="pia-dropzone" data-role="med-dropzone">
        <span class="pia-dropzone-label">Drop handwritten medication list or browse</span>
        <span class="pia-dropzone-hint">PDF, PNG, or JPG (max 10 MB — images auto-enhanced for handwriting)</span>
        <input class="pia-file-input" data-role="med-file" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" aria-label="Upload medication list" />
      </div>
    `);

    if (med.selectedFile) {
      parts.push(`
        <div class="pia-file-row">
          <span class="pia-file-name" title="${escapeHtml(med.selectedFile.name)}">${escapeHtml(med.selectedFile.name)}</span>
          <span class="pia-file-meta">${escapeHtml(formatBytes(med.selectedFile.size))}</span>
        </div>
      `);
    }

    const extractDisabled = !med.selectedFile || !state.hasApiKey || med.extracting;
    parts.push(`
      <div class="pia-actions">
        <button type="button" class="pia-btn pia-btn-primary" data-action="med-extract" ${extractDisabled ? "disabled" : ""}>
          ${med.extracting ? '<span class="pia-spinner" aria-hidden="true"></span>Extracting...' : "Extract medications"}
        </button>
        <button type="button" class="pia-btn pia-btn-secondary" data-action="med-clear">Clear</button>
      </div>
    `);

    if (med.statusMessage) {
      const statusClass = med.statusKind === "error"
        ? "is-error"
        : med.statusKind === "success"
          ? "is-success"
          : "";
      parts.push(`<div class="pia-status ${statusClass}" role="status" aria-live="polite">${escapeHtml(med.statusMessage)}</div>`);
    }

    if (med.hasExtracted || med.medications.length > 0) {
      const nameUnclear = med.patientName.status === "unclear";
      const dateUnclear = med.listDate.status === "unclear";

      parts.push(`
        <div class="pia-meta-grid">
          <div class="pia-field ${nameUnclear ? "is-low-confidence" : ""}">
            <div class="pia-field-head">
              <label class="pia-label" for="pia-med-patient-name">Patient name (as written)</label>
              <span class="pia-confidence">${nameUnclear ? "Unclear: please verify" : "Clear"}</span>
            </div>
            <input id="pia-med-patient-name" class="pia-input" type="text" data-med-meta="patientName" value="${escapeHtml(med.patientName.text)}" placeholder="As written on list" />
          </div>
          <div class="pia-field ${dateUnclear ? "is-low-confidence" : ""}">
            <div class="pia-field-head">
              <label class="pia-label" for="pia-med-list-date">Date on list (as written)</label>
              <span class="pia-confidence">${dateUnclear ? "Unclear: please verify" : "Clear"}</span>
            </div>
            <input id="pia-med-list-date" class="pia-input" type="text" data-med-meta="listDate" value="${escapeHtml(med.listDate.text)}" placeholder="Date written on list" />
          </div>
        </div>
      `);

      const verifiedMedCount = med.medications.filter((r) => r.verified).length;
      const rowsHtml = med.medications.map((row, idx) => {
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

        return `
          <tr class="${rowClass}">
            <td class="pia-row-num">${idx + 1}</td>
            <td><input class="pia-cell-input" type="text" data-row-id="${row.id}" data-col="medication" value="${escapeHtml(row.medication)}" aria-label="Row ${idx + 1} medication" /></td>
            <td><input class="pia-cell-input" type="text" data-row-id="${row.id}" data-col="strength" value="${escapeHtml(row.strength)}" aria-label="Row ${idx + 1} strength" /></td>
            <td><input class="pia-cell-input" type="text" data-row-id="${row.id}" data-col="instructions" value="${escapeHtml(row.instructions)}" aria-label="Row ${idx + 1} instructions" /></td>
            <td><input class="pia-cell-input" type="text" data-row-id="${row.id}" data-col="frequencyInterpreted" value="${escapeHtml(row.frequencyInterpreted)}" aria-label="Row ${idx + 1} frequency" /></td>
            <td><input class="pia-cell-input" type="text" data-row-id="${row.id}" data-col="notes" value="${escapeHtml(row.notes)}" aria-label="Row ${idx + 1} notes" /></td>
            <td><span class="pia-conf-badge ${badgeClass}">${escapeHtml(badgeText)}</span></td>
            <td>
              <div class="pia-row-actions">
                <button type="button" class="pia-row-check ${isVerified ? "is-verified" : ""}" data-action="med-verify-row" data-row-id="${row.id}" aria-pressed="${isVerified ? "true" : "false"}" title="${isVerified ? "Checked & corrected (click to unmark)" : "Mark row as checked & corrected"}" aria-label="${isVerified ? `Unmark row ${idx + 1} as checked` : `Mark row ${idx + 1} as checked`}">&#10003;</button>
                <button type="button" class="pia-row-del" data-action="med-delete-row" data-row-id="${row.id}" title="Delete row" aria-label="Delete row ${idx + 1}">&times;</button>
              </div>
            </td>
          </tr>
        `;
      }).join("");

      parts.push(`
        <div class="pia-table-bar">
          <span class="pia-table-title">Medications (${med.medications.length} ${med.medications.length === 1 ? "row" : "rows"}${verifiedMedCount > 0 ? ` &middot; ${verifiedMedCount} checked` : ""})</span>
          <button type="button" class="pia-btn pia-btn-secondary pia-btn-sm" data-action="med-add-row">+ Add row</button>
        </div>
      `);

      if (med.medications.length > 0) {
        parts.push(`
          <div class="pia-table-wrap">
            <table class="pia-med-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Medication</th>
                  <th>Strength</th>
                  <th>Instructions (as written)</th>
                  <th>Frequency (interpreted)</th>
                  <th>Notes</th>
                  <th>Confidence</th>
                  <th aria-label="Row actions"></th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `);
      }

      if (med.overallNotes) {
        parts.push(`<div class="pia-notes"><strong>Model remarks:</strong> ${escapeHtml(med.overallNotes)}</div>`);
      }

      const downloadDisabled = med.medications.length === 0 || med.downloading;
      parts.push(`
        <div class="pia-actions">
          <button type="button" class="pia-btn pia-btn-primary" data-action="med-download" ${downloadDisabled ? "disabled" : ""}>
            ${med.downloading ? '<span class="pia-spinner" aria-hidden="true"></span>Building .docx...' : "Download Word (.docx)"}
          </button>
        </div>
        <div class="pia-safety-foot">Review every row against the original before downloading.</div>
      `);
    }

    return parts.join("");
  }

  function renderInfusionTab() {
    const inf = state.infusion;
    const parts = [];

    parts.push(`
      <div class="pia-dropzone" data-role="inf-dropzone">
        <span class="pia-dropzone-label">Drop infusion forms PDF or image or browse</span>
        <span class="pia-dropzone-hint">Multi-page PDF (up to 50 MB, 1 page = 1 patient) or single PNG/JPG — kept in color for faint pencil circles</span>
        <input class="pia-file-input" data-role="inf-file" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" aria-label="Upload infusion forms" />
      </div>
    `);

    if (inf.selectedFile) {
      const pageLabel = `${inf.selectedFile.pageCount} ${inf.selectedFile.pageCount === 1 ? "page" : "pages"}`;
      parts.push(`
        <div class="pia-file-row">
          <span class="pia-file-name" title="${escapeHtml(inf.selectedFile.name)}">${escapeHtml(inf.selectedFile.name)}</span>
          <span class="pia-file-meta">${escapeHtml(pageLabel)} &middot; ${escapeHtml(formatBytes(inf.selectedFile.size))}</span>
        </div>
      `);
    }

    const pendingPages = inf.pages.filter((p) => p.status === "pending");
    const completedPages = inf.pages.filter(
      (p) => p.status === "done" || p.status === "failed" || p.status === "skipped"
    );
    const hasPendingToResume = !inf.running && pendingPages.length > 0 && completedPages.length > 0;
    const extractAllDisabled =
      !inf.selectedFile ||
      !state.hasApiKey ||
      inf.loadingFile ||
      inf.running ||
      inf.pages.every((p) => p.status === "done" || p.status === "skipped");

    parts.push(`
      <div class="pia-actions">
        <button type="button" class="pia-btn pia-btn-primary" data-action="inf-extract-all" ${extractAllDisabled ? "disabled" : ""}>
          ${inf.running ? '<span class="pia-spinner" aria-hidden="true"></span>Extracting...' : "Extract all pages"}
        </button>
        ${inf.running ? `<button type="button" class="pia-btn pia-btn-danger" data-action="inf-cancel">Cancel</button>` : ""}
        ${hasPendingToResume ? `<button type="button" class="pia-btn pia-btn-retry" data-action="inf-resume">Resume remaining pages (${pendingPages.length})</button>` : ""}
        <button type="button" class="pia-btn pia-btn-secondary" data-action="inf-clear">Clear</button>
      </div>
    `);

    if (inf.statusMessage) {
      const statusClass = inf.statusKind === "error"
        ? "is-error"
        : inf.statusKind === "success"
          ? "is-success"
          : "";
      parts.push(`<div class="pia-status ${statusClass}" role="status" aria-live="polite">${escapeHtml(inf.statusMessage)}</div>`);
    }

    if (inf.pages.length > 0) {
      const totalPages = inf.pages.length;
      const finishedCount = completedPages.length;
      const pct = Math.round((finishedCount / Math.max(1, totalPages)) * 100);
      const progressText = inf.running && inf.currentPageNumber > 0
        ? `Page ${inf.currentPageNumber} of ${totalPages}`
        : `${finishedCount} of ${totalPages} processed`;

      const chipsHtml = inf.pages.map((p) => {
        const cls =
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
                  : "";
        return `<span class="pia-page-chip ${cls}">P${p.pageNumber}: ${escapeHtml(p.status)}${p.verified ? " &#10003;" : ""}</span>`;
      }).join("");

      parts.push(`
        <div class="pia-progress-box">
          <div class="pia-progress-head">
            <span>${escapeHtml(progressText)}</span>
            <span>${pct}%</span>
          </div>
          <div class="pia-progress-track">
            <div class="pia-progress-fill" style="width:${pct}%"></div>
          </div>
          <div class="pia-page-strip">${chipsHtml}</div>
        </div>
      `);

      const anyProcessed = completedPages.length > 0;
      if (anyProcessed) {
        parts.push(`
          <div class="pia-field">
            <div class="pia-field-head">
              <label class="pia-label" for="pia-inf-common-dos">Date of Service (applies to all patients)</label>
              <span class="pia-confidence">Used on every exported Word page</span>
            </div>
            <input id="pia-inf-common-dos" class="pia-input" type="text" data-inf-common-dos value="${escapeHtml(inf.commonDateOfService)}" placeholder="MM/DD/YYYY" />
          </div>
        `);

        const includedPages = getIncludedInfusionPages();
        const totalGivenRows = includedPages.reduce((acc, p) => acc + p.rows.length, 0);
        const flaggedCircleRows = includedPages.reduce(
          (acc, p) => acc + p.rows.filter((r) => r.circleCertainty === "uncertain").length,
          0
        );
        const nsComboRows = includedPages.reduce(
          (acc, p) => acc + p.rows.filter((r) => r.nsCombo).length,
          0
        );
        const verifiedRows = includedPages.reduce(
          (acc, p) => acc + p.rows.filter((r) => r.verified).length,
          0
        );

        parts.push(`
          <div class="pia-summary-bar">
            ${includedPages.length} ${includedPages.length === 1 ? "patient" : "patients"}, ${totalGivenRows} given medication ${totalGivenRows === 1 ? "row" : "rows"}, ${flaggedCircleRows} ${flaggedCircleRows === 1 ? "row" : "rows"} flagged for circle check${nsComboRows > 0 ? `, ${nsComboRows} ${nsComboRows === 1 ? "row" : "rows"} with NS combo` : ""}${verifiedRows > 0 ? `, ${verifiedRows}/${totalGivenRows} checked` : ""}.
          </div>
        `);

        const commonDosTrimmed = inf.commonDateOfService.trim();

        const cardsHtml = inf.pages
          .filter((p) => p.status !== "pending")
          .map((p) => {
            const pageTitle = p.formTitle.trim() || (p.status === "done" ? "[?] INFUSION RECORD" : "Infusion form");
            const patientLabel = p.header.patientName.trim() || "Unnamed patient";
            const headerSummary =
              p.status === "skipped"
                ? `Page ${p.pageNumber}: Skipped (not an infusion form)`
                : p.status === "failed"
                  ? `Page ${p.pageNumber}: Failed to extract`
                  : `Page ${p.pageNumber}: ${pageTitle} - ${patientLabel}`;

            const statusBadgeClass =
              p.status === "done"
                ? "is-high"
                : p.status === "failed"
                  ? "is-error"
                  : p.status === "skipped"
                    ? "is-medium"
                    : "is-medium";

            const pageDosTrimmed = (p.header.dateOfService || "").trim();
            const dateDiffers =
              p.status === "done" &&
              Boolean(commonDosTrimmed) &&
              Boolean(pageDosTrimmed) &&
              pageDosTrimmed !== commonDosTrimmed;

            const cardClass = [
              "pia-patient-card",
              p.expanded ? "" : "is-collapsed",
              p.status === "failed" ? "is-failed" : "",
              p.status === "skipped" ? "is-skipped" : "",
              p.verified ? "is-verified" : ""
            ]
              .filter(Boolean)
              .join(" ");

            const unclearSet = new Set(p.unclearFields || []);
            const titleUnclear = !p.formTitle.trim() || unclearSet.has("formTitle");

            const headerFieldsHtml = INFUSION_HEADER_FIELDS.map((f) => {
              const isUnclear = unclearSet.has(f.key);
              const val = p.header[f.key] || "";
              return `
                <div class="pia-field ${isUnclear ? "is-low-confidence" : ""}">
                  <div class="pia-field-head">
                    <label class="pia-label">${escapeHtml(f.label)}</label>
                    ${isUnclear ? '<span class="pia-confidence">Unclear: please verify</span>' : ""}
                  </div>
                  <input class="pia-input" type="text" data-inf-page="${p.pageNumber}" data-inf-header="${f.key}" value="${escapeHtml(val)}" placeholder="${escapeHtml(f.placeholder)}" />
                </div>
              `;
            }).join("");

            const vitalsFieldsHtml = INFUSION_VITALS_FIELDS.map((f) => {
              const isUnclear = unclearSet.has(f.key);
              const val = p.vitals[f.key] || "";
              return `
                <div class="pia-field ${isUnclear ? "is-low-confidence" : ""}">
                  <div class="pia-field-head">
                    <label class="pia-label">${escapeHtml(f.label)}</label>
                    ${isUnclear ? '<span class="pia-confidence">Verify</span>' : ""}
                  </div>
                  <input class="pia-input" type="text" data-inf-page="${p.pageNumber}" data-inf-vital="${f.key}" value="${escapeHtml(val)}" placeholder="${escapeHtml(f.placeholder)}" />
                </div>
              `;
            }).join("");

            const verifiedInPage = p.rows.filter((r) => r.verified).length;
            const medRowsHtml = p.rows.map((row, rIdx) => {
              const isUncertain = row.circleCertainty === "uncertain";
              const isVerified = Boolean(row.verified);
              const isHandwritten =
                row.rowSource === "handwritten_added" ||
                row.rowSource === "circled_and_handwritten";
              const rowUnclearSet = new Set(row.unclearFields || []);

              const cellsHtml = INFUSION_ROW_COLS.map((col) => {
                const cellUnclear = rowUnclearSet.has(col.key);
                const val = row[col.key] || "";
                // Show circled value indicator for medication, dose, route if available
                const circledVal = row.circledValues && row.circledValues[col.key];
                const circledHint = circledVal ? ` title="Circled: ${escapeHtml(circledVal)}${cellUnclear ? ' (unclear — please verify)' : ''}"` : (cellUnclear ? ' title="Unclear: please verify"' : '');
                return `
                  <td class="${cellUnclear ? "is-cell-unclear" : ""}${row.nsCombo && col.key === "medication" ? " is-ns-combo" : ""}">
                    <input class="pia-cell-input" type="text" data-inf-page="${p.pageNumber}" data-inf-row="${row.id}" data-inf-col="${col.key}" value="${escapeHtml(val)}" placeholder="${escapeHtml(col.placeholder)}"${circledHint} aria-label="Page ${p.pageNumber} row ${rIdx + 1} ${col.label}" />
                    ${row.nsCombo && col.key === "dose" && row.nsVolume ? `<span class="pia-ns-volume-hint">NS: ${escapeHtml(row.nsVolume)}</span>` : ""}
                  </td>
                `;
              }).join("");

              const flagItems = [];
              if (isVerified) {
                flagItems.push(`<span class="pia-conf-badge is-verified">&#10003; Checked</span>`);
              }
              if (row.nsCombo) {
                flagItems.push(`<span class="pia-conf-badge is-ns-combo">+ NS</span>`);
              }
              if (isUncertain) {
                flagItems.push(
                  `<span class="pia-conf-badge is-unclear">${row.keptConfirmed ? "Check circle (kept)" : "Check circle"}</span>`
                );
                if (!row.keptConfirmed) {
                  flagItems.push(
                    `<button type="button" class="pia-mini-btn is-keep" data-action="inf-row-keep" data-page="${p.pageNumber}" data-row-id="${row.id}">Keep</button>`
                  );
                }
                flagItems.push(
                  `<button type="button" class="pia-mini-btn is-remove" data-action="inf-row-remove" data-page="${p.pageNumber}" data-row-id="${row.id}">Remove</button>`
                );
              }
              if (isHandwritten) {
                flagItems.push(`<span class="pia-conf-badge is-handwritten">Handwritten</span>`);
              }
              if (rowUnclearSet.size > 0 && !isVerified) {
                flagItems.push(`<span class="pia-conf-badge is-unclear">Unclear: please verify</span>`);
              }

              const rowClass = [
                isUncertain ? "is-uncertain" : "",
                isVerified ? "is-verified" : ""
              ]
                .filter(Boolean)
                .join(" ");

              return `
                <tr class="${rowClass}">
                  ${cellsHtml}
                  <td>
                    <div class="pia-row-flags">${flagItems.join("") || '<span class="pia-conf-badge is-high">Clear</span>'}</div>
                  </td>
                  <td>
                    <div class="pia-row-actions">
                      <button type="button" class="pia-row-check ${isVerified ? "is-verified" : ""}" data-action="inf-verify-row" data-page="${p.pageNumber}" data-row-id="${row.id}" aria-pressed="${isVerified ? "true" : "false"}" title="${isVerified ? "Checked & corrected (click to unmark)" : "Mark row as checked & corrected"}" aria-label="${isVerified ? `Unmark row ${rIdx + 1} as checked` : `Mark row ${rIdx + 1} as checked`}">&#10003;</button>
                      <button type="button" class="pia-row-del" data-action="inf-delete-row" data-page="${p.pageNumber}" data-row-id="${row.id}" title="Delete row" aria-label="Delete row ${rIdx + 1}">&times;</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join("");

            const cardBodyContent =
              p.status === "failed"
                ? `
                  <div class="pia-notice is-error">
                    <div class="pia-notice-title">Page ${p.pageNumber} failed</div>
                    <p>${escapeHtml(p.errorMessage || "Extraction failed.")}</p>
                    <button type="button" class="pia-btn pia-btn-retry pia-btn-sm" data-action="inf-retry-page" data-page="${p.pageNumber}" ${inf.running || p.rescanning ? "disabled" : ""}>
                      ${p.rescanning ? "Retrying..." : "Retry this page"}
                    </button>
                  </div>
                `
                : p.status === "skipped"
                  ? `
                    <div class="pia-notes">
                      <strong>Skipped non-infusion page:</strong> ${escapeHtml(p.pageNotes || "This page does not match an infusion record form.")}
                    </div>
                    <div class="pia-card-toolbar">
                      ${p.thumbnailDataUrl ? `<button type="button" class="pia-btn pia-btn-secondary pia-btn-sm" data-action="inf-toggle-thumb" data-page="${p.pageNumber}">${p.showThumbnail ? "Hide page image" : "Show page image"}</button>` : ""}
                      <button type="button" class="pia-btn pia-btn-secondary pia-btn-sm" data-action="inf-rescan-page" data-page="${p.pageNumber}" ${inf.running || p.rescanning ? "disabled" : ""}>
                        ${p.rescanning ? "Re-scanning..." : "Re-scan page with stronger model"}
                      </button>
                    </div>
                    ${p.showThumbnail && p.thumbnailDataUrl ? `<div class="pia-thumb-box"><img class="pia-thumb-img" src="${p.thumbnailDataUrl}" alt="Page ${p.pageNumber} preview" /></div>` : ""}
                  `
                  : `
                    <div class="pia-card-toolbar">
                      <div class="pia-actions">
                        ${p.thumbnailDataUrl ? `<button type="button" class="pia-btn pia-btn-secondary pia-btn-sm" data-action="inf-toggle-thumb" data-page="${p.pageNumber}">${p.showThumbnail ? "Hide page image" : "Show page image"}</button>` : ""}
                        <button type="button" class="pia-btn pia-btn-secondary pia-btn-sm" data-action="inf-rescan-page" data-page="${p.pageNumber}" ${inf.running || p.rescanning ? "disabled" : ""}>
                          ${p.rescanning ? "Re-scanning..." : "Re-scan page with stronger model"}
                        </button>
                      </div>
                      ${dateDiffers ? `<span class="pia-conf-badge is-unclear">Page date differs (${escapeHtml(pageDosTrimmed)}) — Word will use common date</span>` : ""}
                    </div>

                    ${p.showThumbnail && p.thumbnailDataUrl ? `<div class="pia-thumb-box"><img class="pia-thumb-img" src="${p.thumbnailDataUrl}" alt="Page ${p.pageNumber} preview" /></div>` : ""}

                    <div class="pia-field ${titleUnclear ? "is-low-confidence" : ""}">
                      <div class="pia-field-head">
                        <label class="pia-label">Form title</label>
                        ${titleUnclear ? '<span class="pia-confidence">Unclear: please verify</span>' : ""}
                      </div>
                      <input class="pia-input" type="text" data-inf-page="${p.pageNumber}" data-inf-title value="${escapeHtml(p.formTitle)}" placeholder="e.g. IV INFUSION" />
                    </div>

                    <div class="pia-grid-4">${headerFieldsHtml}</div>
                    <div class="pia-grid-vitals">${vitalsFieldsHtml}</div>

                    <div class="pia-table-bar">
                      <span class="pia-table-title">Given medications (${p.rows.length} ${p.rows.length === 1 ? "row" : "rows"}${verifiedInPage > 0 ? ` &middot; ${verifiedInPage} checked` : ""})</span>
                      <button type="button" class="pia-btn pia-btn-secondary pia-btn-sm" data-action="inf-add-row" data-page="${p.pageNumber}">+ Add row</button>
                    </div>

                    ${
                      p.rows.length === 0
                        ? `<div class="pia-notes">No medications marked as given on this page. Use <strong>+ Add row</strong> if a circled or handwritten entry was missed.</div>`
                        : `
                          <div class="pia-table-wrap">
                            <table class="pia-inf-table">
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
                                  <th aria-label="Row actions"></th>
                                </tr>
                              </thead>
                              <tbody>${medRowsHtml}</tbody>
                            </table>
                          </div>
                        `
                    }

                    <div class="pia-meta-grid">
                      <div class="pia-field">
                        <label class="pia-label">Notes</label>
                        <textarea class="pia-textarea" data-inf-page="${p.pageNumber}" data-inf-notes="notes" placeholder="Notes area at bottom of form">${escapeHtml(p.notes)}</textarea>
                      </div>
                      <div class="pia-field">
                        <label class="pia-label">Handwritten margin notes</label>
                        <textarea class="pia-textarea" data-inf-page="${p.pageNumber}" data-inf-notes="marginNotes" placeholder="Top or side margin notes">${escapeHtml(p.marginNotes)}</textarea>
                      </div>
                    </div>

                    ${p.pageNotes ? `<div class="pia-notes"><strong>Model remarks:</strong> ${escapeHtml(p.pageNotes)}</div>` : ""}
                  `;

            return `
              <div class="${cardClass}">
                <div class="pia-card-header">
                  <button type="button" class="pia-card-toggle" data-action="inf-toggle-card" data-page="${p.pageNumber}" aria-expanded="${p.expanded}">
                    <span>${p.expanded ? "&#9662;" : "&#9656;"}</span>
                    <span class="pia-card-title-text" title="${escapeHtml(headerSummary)}">${escapeHtml(headerSummary)}</span>
                  </button>
                  <div class="pia-card-meta-right">
                    ${dateDiffers ? '<span class="pia-conf-badge is-unclear">Page date differs</span>' : ""}
                    <span class="pia-conf-badge ${statusBadgeClass}">${escapeHtml(p.status)}</span>
                    ${
                      p.status === "done"
                        ? `<button type="button" class="pia-card-check ${p.verified ? "is-verified" : ""}" data-action="inf-verify-page" data-page="${p.pageNumber}" aria-pressed="${p.verified ? "true" : "false"}" title="${p.verified ? "Page checked & corrected (click to unmark)" : "Mark patient page as checked & corrected"}" aria-label="${p.verified ? `Unmark page ${p.pageNumber} as checked` : `Mark page ${p.pageNumber} as checked`}">&#10003;</button><label class="pia-include-label"><input type="checkbox" data-inf-include="${p.pageNumber}" ${p.includeInWord ? "checked" : ""} /> Include in Word</label>`
                        : ""
                    }
                  </div>
                </div>
                <div class="pia-card-body">${cardBodyContent}</div>
              </div>
            `;
          })
          .join("");

        parts.push(`<div class="pia-card-list">${cardsHtml}</div>`);

        const downloadDisabled = includedPages.length === 0 || inf.downloading;
        parts.push(`
          <div class="pia-actions">
            <button type="button" class="pia-btn pia-btn-primary" data-action="inf-download" ${downloadDisabled ? "disabled" : ""}>
              ${inf.downloading ? '<span class="pia-spinner" aria-hidden="true"></span>Building .docx...' : "Download Word (.docx)"}
            </button>
          </div>
          <div class="pia-safety-foot">Review every patient against the original forms before downloading.</div>
        `);
      }
    }

    return parts.join("");
  }

  let lastRenderedTab = state.activeTab;

  function render() {
    const prevScrollTop = lastRenderedTab === state.activeTab ? body.scrollTop : 0;
    const prevTableScrolls =
      lastRenderedTab === state.activeTab
        ? Array.from(body.querySelectorAll(".pia-table-wrap")).map((wrap) => wrap.scrollLeft)
        : [];
    lastRenderedTab = state.activeTab;

    panel.style.display = state.visible ? "flex" : "none";
    panel.classList.toggle("is-collapsed", state.collapsed);

    const shouldBeWide =
      !state.collapsed &&
      state.activeTab === "medication" &&
      (state.medication.hasExtracted || state.medication.medications.length > 0);
    const shouldBeExtraWide =
      !state.collapsed &&
      state.activeTab === "infusion" &&
      state.infusion.pages.length > 0;

    panel.classList.toggle("is-wide", shouldBeWide);
    panel.classList.toggle("is-extra-wide", shouldBeExtraWide);

    const parts = [];

    // 3-tab switcher at top of panel body
    parts.push(`
      <div class="pia-tabs" role="tablist" aria-label="Extension modes">
        <button type="button" role="tab" class="pia-tab ${state.activeTab === "intake" ? "is-active" : ""}" aria-selected="${state.activeTab === "intake"}" data-action="tab-intake">Patient intake</button>
        <button type="button" role="tab" class="pia-tab ${state.activeTab === "medication" ? "is-active" : ""}" aria-selected="${state.activeTab === "medication"}" data-action="tab-medication">Medication list</button>
        <button type="button" role="tab" class="pia-tab ${state.activeTab === "infusion" ? "is-active" : ""}" aria-selected="${state.activeTab === "infusion"}" data-action="tab-infusion">Infusion forms (bulk)</button>
      </div>
    `);

    if (!state.phiConsentAccepted) {
      parts.push(`
        <div class="pia-notice is-warning" role="region" aria-label="Patient data privacy notice">
          <div class="pia-notice-title">Patient Data (PHI) Cloud Processing Notice</div>
          <p>Uploaded forms, medication lists, and infusion forms are transmitted to Google's Gemini API for text extraction. Extracted values stay in browser memory only and are never saved persistently or auto-submitted.</p>
          <button type="button" class="pia-btn pia-btn-primary" data-action="accept-consent">I Understand &amp; Continue</button>
        </div>
      `);
    }

    if (!state.hasApiKey) {
      parts.push(`
        <div class="pia-notice is-error" role="alert">
          <div class="pia-notice-title">Gemini API key required</div>
          <p>Add your Gemini API key on the extension options page before extracting forms.</p>
          <button type="button" class="pia-link-btn" data-action="open-options">Open Extension Options</button>
        </div>
      `);
    }

    if (state.phiConsentAccepted) {
      if (state.activeTab === "intake") {
        parts.push(renderIntakeTab());
      } else if (state.activeTab === "medication") {
        parts.push(renderMedicationTab());
      } else {
        parts.push(renderInfusionTab());
      }
    } else {
      parts.push(`<div class="pia-safety-foot">Human review required — this extension never clicks Save or Submit.</div>`);
    }

    body.innerHTML = parts.join("");
    bindBodyEvents();
    if (prevScrollTop > 0) {
      body.scrollTop = prevScrollTop;
    }
    if (prevTableScrolls.length > 0) {
      body.querySelectorAll(".pia-table-wrap").forEach((wrap, idx) => {
        if (prevTableScrolls[idx]) {
          wrap.scrollLeft = prevTableScrolls[idx];
        }
      });
    }
  }

  function bindBodyEvents() {
    // Intake dropzone
    const intakeDropzone = body.querySelector('[data-role="intake-dropzone"]');
    const intakeFile = body.querySelector('[data-role="intake-file"]');
    if (intakeDropzone && intakeFile) {
      intakeFile.addEventListener("change", () => {
        handleIntakeFileSelection(intakeFile.files?.[0]);
      });
      intakeDropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        intakeDropzone.classList.add("is-dragover");
      });
      intakeDropzone.addEventListener("dragleave", () => {
        intakeDropzone.classList.remove("is-dragover");
      });
      intakeDropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        intakeDropzone.classList.remove("is-dragover");
        handleIntakeFileSelection(e.dataTransfer?.files?.[0]);
      });
    }

    // Medication dropzone
    const medDropzone = body.querySelector('[data-role="med-dropzone"]');
    const medFile = body.querySelector('[data-role="med-file"]');
    if (medDropzone && medFile) {
      medFile.addEventListener("change", () => {
        handleMedicationFileSelection(medFile.files?.[0]);
      });
      medDropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        medDropzone.classList.add("is-dragover");
      });
      medDropzone.addEventListener("dragleave", () => {
        medDropzone.classList.remove("is-dragover");
      });
      medDropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        medDropzone.classList.remove("is-dragover");
        handleMedicationFileSelection(e.dataTransfer?.files?.[0]);
      });
    }

    // Infusion forms dropzone
    const infDropzone = body.querySelector('[data-role="inf-dropzone"]');
    const infFile = body.querySelector('[data-role="inf-file"]');
    if (infDropzone && infFile) {
      infFile.addEventListener("change", () => {
        handleInfusionFileSelection(infFile.files?.[0]);
      });
      infDropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        infDropzone.classList.add("is-dragover");
      });
      infDropzone.addEventListener("dragleave", () => {
        infDropzone.classList.remove("is-dragover");
      });
      infDropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        infDropzone.classList.remove("is-dragover");
        handleInfusionFileSelection(e.dataTransfer?.files?.[0]);
      });
    }

    // Patient intake editable inputs
    body.querySelectorAll("[data-intake-field]").forEach((el) => {
      el.addEventListener("input", () => {
        const key = el.dataset.intakeField;
        state.intake.editedValues[key] = el.value;
        if (key === "dateOfBirth") {
          state.intake.dobEditedManually = true;
        }
      });
    });

    // Medication header metadata edits
    body.querySelectorAll("[data-med-meta]").forEach((el) => {
      el.addEventListener("input", () => {
        const field = el.dataset.medMeta;
        if (field === "patientName") {
          state.medication.patientName.text = el.value;
        } else if (field === "listDate") {
          state.medication.listDate.text = el.value;
        }
      });
    });

    // Medication table cell edits (in-place to preserve focus/caret)
    body.querySelectorAll("[data-row-id][data-col]").forEach((el) => {
      el.addEventListener("input", () => {
        const rowId = Number(el.dataset.rowId);
        const col = el.dataset.col;
        const row = state.medication.medications.find((r) => r.id === rowId);
        if (row && col) {
          row[col] = el.value;
        }
      });
    });

    // Infusion common Date of Service input
    const commonDosEl = body.querySelector("[data-inf-common-dos]");
    if (commonDosEl) {
      commonDosEl.addEventListener("input", () => {
        state.infusion.commonDateOfService = commonDosEl.value;
        state.infusion.commonDateEditedManually = true;
      });
      commonDosEl.addEventListener("change", () => {
        render();
      });
    }

    // Infusion Include in Word checkboxes
    body.querySelectorAll("[data-inf-include]").forEach((el) => {
      el.addEventListener("change", () => {
        const pageNum = Number(el.dataset.infInclude);
        const page = state.infusion.pages.find((p) => p.pageNumber === pageNum);
        if (page) {
          page.includeInWord = Boolean(el.checked);
          render();
        }
      });
    });

    // Infusion per-page Form title edits
    body.querySelectorAll("[data-inf-page][data-inf-title]").forEach((el) => {
      el.addEventListener("input", () => {
        const pageNum = Number(el.dataset.infPage);
        const page = state.infusion.pages.find((p) => p.pageNumber === pageNum);
        if (page) {
          page.formTitle = el.value;
          const cardTitleEl = el
            .closest(".pia-patient-card")
            ?.querySelector(".pia-card-title-text");
          if (cardTitleEl) {
            const titleDisplay = page.formTitle.trim() || "[?] INFUSION RECORD";
            const nameDisplay = page.header.patientName.trim() || "Unnamed patient";
            cardTitleEl.textContent = `Page ${page.pageNumber}: ${titleDisplay} - ${nameDisplay}`;
          }
        }
      });
    });

    // Infusion per-page Header field edits
    body.querySelectorAll("[data-inf-page][data-inf-header]").forEach((el) => {
      el.addEventListener("input", () => {
        const pageNum = Number(el.dataset.infPage);
        const key = el.dataset.infHeader;
        const page = state.infusion.pages.find((p) => p.pageNumber === pageNum);
        if (page && key) {
          page.header[key] = el.value;
          if (key === "patientName") {
            const cardTitleEl = el
              .closest(".pia-patient-card")
              ?.querySelector(".pia-card-title-text");
            if (cardTitleEl) {
              const titleDisplay = page.formTitle.trim() || "[?] INFUSION RECORD";
              const nameDisplay = page.header.patientName.trim() || "Unnamed patient";
              cardTitleEl.textContent = `Page ${page.pageNumber}: ${titleDisplay} - ${nameDisplay}`;
            }
          }
        }
      });
    });

    // Infusion per-page Vitals edits
    body.querySelectorAll("[data-inf-page][data-inf-vital]").forEach((el) => {
      el.addEventListener("input", () => {
        const pageNum = Number(el.dataset.infPage);
        const key = el.dataset.infVital;
        const page = state.infusion.pages.find((p) => p.pageNumber === pageNum);
        if (page && key) {
          page.vitals[key] = el.value;
        }
      });
    });

    // Infusion per-page Medication row edits
    body.querySelectorAll("[data-inf-page][data-inf-row][data-inf-col]").forEach((el) => {
      el.addEventListener("input", () => {
        const pageNum = Number(el.dataset.infPage);
        const rowId = Number(el.dataset.infRow);
        const col = el.dataset.infCol;
        const page = state.infusion.pages.find((p) => p.pageNumber === pageNum);
        const row = page?.rows.find((r) => r.id === rowId);
        if (row && col) {
          row[col] = el.value;
        }
      });
    });

    // Infusion per-page Notes & Margin notes edits
    body.querySelectorAll("[data-inf-page][data-inf-notes]").forEach((el) => {
      el.addEventListener("input", () => {
        const pageNum = Number(el.dataset.infPage);
        const key = el.dataset.infNotes;
        const page = state.infusion.pages.find((p) => p.pageNumber === pageNum);
        if (page && (key === "notes" || key === "marginNotes")) {
          page[key] = el.value;
        }
      });
    });

    // Action buttons
    body.querySelectorAll("button[data-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.dataset.action;
        if (action === "tab-intake") {
          state.activeTab = "intake";
          render();
          clampPanelIntoViewport();
        } else if (action === "tab-medication") {
          state.activeTab = "medication";
          render();
          clampPanelIntoViewport();
        } else if (action === "tab-infusion") {
          state.activeTab = "infusion";
          render();
          clampPanelIntoViewport();
        } else if (action === "accept-consent") {
          await sendMessage({ type: "SET_PHI_CONSENT" });
          state.phiConsentAccepted = true;
          render();
        } else if (action === "open-options") {
          sendMessage({ type: "OPEN_OPTIONS_PAGE" });
        } else if (action === "intake-extract") {
          runIntakeExtraction();
        } else if (action === "intake-fill") {
          runIntakeFill(null);
        } else if (action === "intake-retry-fill") {
          runIntakeFill(state.intake.missingKeys);
        } else if (action === "intake-clear") {
          clearIntakeMemory();
        } else if (action === "med-extract") {
          runMedicationExtraction();
        } else if (action === "med-clear") {
          clearMedicationMemory();
        } else if (action === "med-add-row") {
          addMedicationRow();
        } else if (action === "med-verify-row") {
          toggleMedicationRowVerified(Number(btn.dataset.rowId));
        } else if (action === "med-delete-row") {
          deleteMedicationRow(Number(btn.dataset.rowId));
        } else if (action === "med-download") {
          runDownloadWordDocx();
        } else if (action === "inf-extract-all") {
          runInfusionBatchExtraction(false);
        } else if (action === "inf-resume") {
          runInfusionBatchExtraction(true);
        } else if (action === "inf-cancel") {
          state.infusion.cancelRequested = true;
          state.infusion.statusMessage = "Cancelling after current step...";
          render();
        } else if (action === "inf-clear") {
          clearInfusionMemory();
        } else if (action === "inf-toggle-card") {
          const pageNum = Number(btn.dataset.page);
          const page = state.infusion.pages.find((p) => p.pageNumber === pageNum);
          if (page) {
            page.expanded = !page.expanded;
            render();
          }
        } else if (action === "inf-toggle-thumb") {
          const pageNum = Number(btn.dataset.page);
          const page = state.infusion.pages.find((p) => p.pageNumber === pageNum);
          if (page) {
            page.showThumbnail = !page.showThumbnail;
            render();
          }
        } else if (action === "inf-retry-page") {
          retryOrRescanInfusionPage(Number(btn.dataset.page), false);
        } else if (action === "inf-rescan-page") {
          retryOrRescanInfusionPage(Number(btn.dataset.page), true);
        } else if (action === "inf-add-row") {
          addInfusionRow(Number(btn.dataset.page));
        } else if (action === "inf-verify-row") {
          toggleInfusionRowVerified(Number(btn.dataset.page), Number(btn.dataset.rowId));
        } else if (action === "inf-verify-page") {
          toggleInfusionPageVerified(Number(btn.dataset.page));
        } else if (action === "inf-delete-row" || action === "inf-row-remove") {
          deleteInfusionRow(Number(btn.dataset.page), Number(btn.dataset.rowId));
        } else if (action === "inf-row-keep") {
          keepUncertainInfusionRow(Number(btn.dataset.page), Number(btn.dataset.rowId));
        } else if (action === "inf-download") {
          runDownloadInfusionDocx();
        }
      });
    });
  }

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes.geminiApiKey) {
        state.hasApiKey = Boolean(changes.geminiApiKey.newValue && String(changes.geminiApiKey.newValue).trim());
      }
      if (changes.dateFormat) {
        state.dateFormat = changes.dateFormat.newValue === "DD/MM/YYYY" ? "DD/MM/YYYY" : "MM/DD/YYYY";
      }
      if (changes.phiConsentAccepted) {
        state.phiConsentAccepted = Boolean(changes.phiConsentAccepted.newValue);
      }
      if (changes.pageDelaySeconds) {
        state.pageDelaySeconds = clampNumber(changes.pageDelaySeconds.newValue, 3, 60, 7);
      }
      if (changes.maxPagesPerRun) {
        state.maxPagesPerRun = clampNumber(changes.maxPagesPerRun.newValue, 1, 200, 40);
      }
      render();
    });
  }

  if (chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === "TOGGLE_PANEL") {
        state.visible = !state.visible;
        render();
      }
    });
  }

  await refreshSettings();
})();
