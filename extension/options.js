/**
 * Patient Intake AutoFill — Options Page Script (ES Module)
 *
 * Persists only configuration (Gemini API key, model names, bulk pacing
 * settings, and date output format) in chrome.storage.local. Never logs the API key.
 */

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_MEDICATION_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_FALLBACK_MODEL = "gemini-3.6-flash";
const DEFAULT_BULK_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_RESCAN_MODEL = "gemini-3.6-flash";
const DEFAULT_PAGE_DELAY_SECONDS = 7;
const DEFAULT_MAX_PAGES_PER_RUN = 40;
const MODEL_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

const form = document.getElementById("options-form");
const apiKeyInput = document.getElementById("api-key");
const modelInput = document.getElementById("gemini-model");
const medicationModelInput = document.getElementById("medication-model");
const fallbackModelInput = document.getElementById("fallback-model");
const bulkModelInput = document.getElementById("bulk-model");
const rescanModelInput = document.getElementById("rescan-model");
const pageDelayInput = document.getElementById("page-delay-seconds");
const maxPagesInput = document.getElementById("max-pages-per-run");
const dateFormatSelect = document.getElementById("date-format");
const toggleKeyBtn = document.getElementById("toggle-key");
const clearKeyBtn = document.getElementById("clear-key");
const statusEl = document.getElementById("status");

function setStatus(message, kind = "idle") {
  statusEl.textContent = message;
  statusEl.className = "status";
  if (kind === "success") statusEl.classList.add("is-success");
  if (kind === "error") statusEl.classList.add("is-error");
}

function clampInt(raw, min, max, fallback) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

async function loadSettings() {
  try {
    const stored = await chrome.storage.local.get([
      "geminiApiKey",
      "geminiModel",
      "medicationModel",
      "fallbackModel",
      "bulkModel",
      "rescanModel",
      "pageDelaySeconds",
      "maxPagesPerRun",
      "dateFormat"
    ]);
    if (typeof stored.geminiApiKey === "string") {
      apiKeyInput.value = stored.geminiApiKey;
    }
    modelInput.value =
      typeof stored.geminiModel === "string" && stored.geminiModel.trim()
        ? stored.geminiModel.trim()
        : DEFAULT_GEMINI_MODEL;
    medicationModelInput.value =
      typeof stored.medicationModel === "string" && stored.medicationModel.trim()
        ? stored.medicationModel.trim()
        : DEFAULT_MEDICATION_MODEL;
    fallbackModelInput.value =
      typeof stored.fallbackModel === "string" && stored.fallbackModel.trim()
        ? stored.fallbackModel.trim()
        : DEFAULT_FALLBACK_MODEL;
    bulkModelInput.value =
      typeof stored.bulkModel === "string" && stored.bulkModel.trim()
        ? stored.bulkModel.trim()
        : DEFAULT_BULK_MODEL;
    rescanModelInput.value =
      typeof stored.rescanModel === "string" && stored.rescanModel.trim()
        ? stored.rescanModel.trim()
        : DEFAULT_RESCAN_MODEL;
    pageDelayInput.value = String(
      clampInt(stored.pageDelaySeconds, 3, 60, DEFAULT_PAGE_DELAY_SECONDS)
    );
    maxPagesInput.value = String(
      clampInt(stored.maxPagesPerRun, 1, 200, DEFAULT_MAX_PAGES_PER_RUN)
    );
    dateFormatSelect.value =
      stored.dateFormat === "DD/MM/YYYY" ? "DD/MM/YYYY" : "MM/DD/YYYY";
  } catch {
    setStatus("Could not load saved settings.", "error");
  }
}

toggleKeyBtn.addEventListener("click", () => {
  const showing = apiKeyInput.type === "text";
  apiKeyInput.type = showing ? "password" : "text";
  toggleKeyBtn.textContent = showing ? "Show" : "Hide";
  toggleKeyBtn.setAttribute("aria-label", showing ? "Show API key" : "Hide API key");
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const apiKey = apiKeyInput.value.trim();
  const geminiModel = modelInput.value.trim() || DEFAULT_GEMINI_MODEL;
  const medicationModel = medicationModelInput.value.trim() || DEFAULT_MEDICATION_MODEL;
  const fallbackModel = fallbackModelInput.value.trim() || DEFAULT_FALLBACK_MODEL;
  const bulkModel = bulkModelInput.value.trim() || DEFAULT_BULK_MODEL;
  const rescanModel = rescanModelInput.value.trim() || DEFAULT_RESCAN_MODEL;
  const rawDelay = Number(pageDelayInput.value);
  const rawMaxPages = Number(maxPagesInput.value);
  const dateFormat =
    dateFormatSelect.value === "DD/MM/YYYY" ? "DD/MM/YYYY" : "MM/DD/YYYY";

  const modelChecks = [
    ["Gemini model name", geminiModel, DEFAULT_GEMINI_MODEL],
    ["Medication model", medicationModel, DEFAULT_MEDICATION_MODEL],
    ["Fallback model", fallbackModel, DEFAULT_FALLBACK_MODEL],
    ["Bulk model", bulkModel, DEFAULT_BULK_MODEL],
    ["Re-scan model", rescanModel, DEFAULT_RESCAN_MODEL]
  ];

  for (const [label, value, example] of modelChecks) {
    if (!MODEL_NAME_PATTERN.test(value)) {
      setStatus(`${label} contains invalid characters. Example: ${example}.`, "error");
      return;
    }
  }

  if (!Number.isFinite(rawDelay) || rawDelay < 3 || rawDelay > 60) {
    setStatus("Delay between pages must be between 3 and 60 seconds.", "error");
    return;
  }

  if (!Number.isFinite(rawMaxPages) || rawMaxPages < 1 || rawMaxPages > 200) {
    setStatus("Max pages per run must be between 1 and 200.", "error");
    return;
  }

  const pageDelaySeconds = Math.round(rawDelay);
  const maxPagesPerRun = Math.round(rawMaxPages);

  modelInput.value = geminiModel;
  medicationModelInput.value = medicationModel;
  fallbackModelInput.value = fallbackModel;
  bulkModelInput.value = bulkModel;
  rescanModelInput.value = rescanModel;
  pageDelayInput.value = String(pageDelaySeconds);
  maxPagesInput.value = String(maxPagesPerRun);

  try {
    await chrome.storage.local.set({
      geminiApiKey: apiKey,
      geminiModel,
      medicationModel,
      fallbackModel,
      bulkModel,
      rescanModel,
      pageDelaySeconds,
      maxPagesPerRun,
      dateFormat
    });
    setStatus(
      apiKey
        ? `Settings saved (bulk: ${bulkModel}, re-scan: ${rescanModel}, delay: ${pageDelaySeconds}s, max pages: ${maxPagesPerRun}).`
        : `Models and bulk settings saved. No Gemini API key is currently stored.`,
      "success"
    );
  } catch {
    setStatus("Failed to save settings to chrome.storage.local.", "error");
  }
});

clearKeyBtn.addEventListener("click", async () => {
  try {
    await chrome.storage.local.remove(["geminiApiKey"]);
    apiKeyInput.value = "";
    setStatus("Gemini API key removed from local storage.", "success");
  } catch {
    setStatus("Could not remove API key.", "error");
  }
});

loadSettings();
