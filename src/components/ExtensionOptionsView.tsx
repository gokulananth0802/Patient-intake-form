import React, { useState } from "react";
import { DateFormatOption } from "../utils/extensionLogic";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_MEDICATION_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_FALLBACK_MODEL = "gemini-3.6-flash";
const DEFAULT_BULK_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_RESCAN_MODEL = "gemini-3.6-flash";
const DEFAULT_PAGE_DELAY_SECONDS = 7;
const DEFAULT_MAX_PAGES_PER_RUN = 40;
const MODEL_NAME_REGEX = /^[a-zA-Z0-9._-]+$/;

interface ExtensionOptionsViewProps {
  apiKey: string;
  geminiModel: string;
  medicationModel: string;
  fallbackModel: string;
  bulkModel: string;
  rescanModel: string;
  pageDelaySeconds: number;
  maxPagesPerRun: number;
  dateFormat: DateFormatOption;
  phiConsentAccepted: boolean;
  onSaveSettings: (next: {
    apiKey: string;
    geminiModel: string;
    medicationModel: string;
    fallbackModel: string;
    bulkModel: string;
    rescanModel: string;
    pageDelaySeconds: number;
    maxPagesPerRun: number;
    dateFormat: DateFormatOption;
  }) => void;
  onClearApiKey: () => void;
  onResetConsent: () => void;
  onReturnToEhr: () => void;
}

export function ExtensionOptionsView({
  apiKey,
  geminiModel,
  medicationModel,
  fallbackModel,
  bulkModel,
  rescanModel,
  pageDelaySeconds,
  maxPagesPerRun,
  dateFormat,
  phiConsentAccepted,
  onSaveSettings,
  onClearApiKey,
  onResetConsent,
  onReturnToEhr
}: ExtensionOptionsViewProps) {
  const [draftKey, setDraftKey] = useState(apiKey);
  const [draftModel, setDraftModel] = useState(geminiModel || DEFAULT_GEMINI_MODEL);
  const [draftMedicationModel, setDraftMedicationModel] = useState(
    medicationModel || DEFAULT_MEDICATION_MODEL
  );
  const [draftFallbackModel, setDraftFallbackModel] = useState(
    fallbackModel || DEFAULT_FALLBACK_MODEL
  );
  const [draftBulkModel, setDraftBulkModel] = useState(bulkModel || DEFAULT_BULK_MODEL);
  const [draftRescanModel, setDraftRescanModel] = useState(rescanModel || DEFAULT_RESCAN_MODEL);
  const [draftPageDelay, setDraftPageDelay] = useState(
    String(pageDelaySeconds || DEFAULT_PAGE_DELAY_SECONDS)
  );
  const [draftMaxPages, setDraftMaxPages] = useState(
    String(maxPagesPerRun || DEFAULT_MAX_PAGES_PER_RUN)
  );
  const [draftFormat, setDraftFormat] = useState<DateFormatOption>(dateFormat);
  const [showKey, setShowKey] = useState(false);
  const [status, setStatus] = useState<{ text: string; kind: "idle" | "success" | "error" }>({
    text: "",
    kind: "idle"
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedKey = draftKey.trim();
    const cleanModel = draftModel.trim() || DEFAULT_GEMINI_MODEL;
    const cleanMedicationModel = draftMedicationModel.trim() || DEFAULT_MEDICATION_MODEL;
    const cleanFallbackModel = draftFallbackModel.trim() || DEFAULT_FALLBACK_MODEL;
    const cleanBulkModel = draftBulkModel.trim() || DEFAULT_BULK_MODEL;
    const cleanRescanModel = draftRescanModel.trim() || DEFAULT_RESCAN_MODEL;

    if (!MODEL_NAME_REGEX.test(cleanModel)) {
      setStatus({
        text: "Gemini model name contains invalid characters. Example: gemini-3.5-flash-lite.",
        kind: "error"
      });
      return;
    }
    if (!MODEL_NAME_REGEX.test(cleanMedicationModel)) {
      setStatus({
        text: "Medication model name contains invalid characters. Example: gemini-3.5-flash-lite.",
        kind: "error"
      });
      return;
    }
    if (!MODEL_NAME_REGEX.test(cleanFallbackModel)) {
      setStatus({
        text: "Fallback model name contains invalid characters. Example: gemini-3.6-flash.",
        kind: "error"
      });
      return;
    }
    if (!MODEL_NAME_REGEX.test(cleanBulkModel)) {
      setStatus({
        text: "Bulk model name contains invalid characters. Example: gemini-3.5-flash-lite.",
        kind: "error"
      });
      return;
    }
    if (!MODEL_NAME_REGEX.test(cleanRescanModel)) {
      setStatus({
        text: "Re-scan model name contains invalid characters. Example: gemini-3.6-flash.",
        kind: "error"
      });
      return;
    }

    const parsedDelay = Number(draftPageDelay);
    if (!Number.isFinite(parsedDelay) || parsedDelay < 3 || parsedDelay > 60) {
      setStatus({
        text: "Delay between pages must be between 3 and 60 seconds.",
        kind: "error"
      });
      return;
    }

    const parsedMaxPages = Number(draftMaxPages);
    if (!Number.isFinite(parsedMaxPages) || parsedMaxPages < 1 || parsedMaxPages > 200) {
      setStatus({
        text: "Max pages per run must be between 1 and 200.",
        kind: "error"
      });
      return;
    }

    const cleanDelay = Math.round(parsedDelay);
    const cleanMaxPages = Math.round(parsedMaxPages);

    setDraftModel(cleanModel);
    setDraftMedicationModel(cleanMedicationModel);
    setDraftFallbackModel(cleanFallbackModel);
    setDraftBulkModel(cleanBulkModel);
    setDraftRescanModel(cleanRescanModel);
    setDraftPageDelay(String(cleanDelay));
    setDraftMaxPages(String(cleanMaxPages));

    onSaveSettings({
      apiKey: trimmedKey,
      geminiModel: cleanModel,
      medicationModel: cleanMedicationModel,
      fallbackModel: cleanFallbackModel,
      bulkModel: cleanBulkModel,
      rescanModel: cleanRescanModel,
      pageDelaySeconds: cleanDelay,
      maxPagesPerRun: cleanMaxPages,
      dateFormat: draftFormat
    });
    setStatus({
      text: trimmedKey
        ? `Settings saved (bulk: ${cleanBulkModel}, re-scan: ${cleanRescanModel}, delay: ${cleanDelay}s, max pages: ${cleanMaxPages}, date: ${draftFormat}).`
        : `Models and pacing saved (bulk: ${cleanBulkModel}, delay: ${cleanDelay}s). No Gemini API key is currently stored.`,
      kind: "success"
    });
  };

  const handleApplyDemoKey = () => {
    const demoKey = "AIza-sandbox-demo-key";
    const cleanModel = draftModel.trim() || DEFAULT_GEMINI_MODEL;
    const cleanMedicationModel = draftMedicationModel.trim() || DEFAULT_MEDICATION_MODEL;
    const cleanFallbackModel = draftFallbackModel.trim() || DEFAULT_FALLBACK_MODEL;
    const cleanBulkModel = draftBulkModel.trim() || DEFAULT_BULK_MODEL;
    const cleanRescanModel = draftRescanModel.trim() || DEFAULT_RESCAN_MODEL;
    const cleanDelay = Math.min(60, Math.max(3, Math.round(Number(draftPageDelay) || DEFAULT_PAGE_DELAY_SECONDS)));
    const cleanMaxPages = Math.min(200, Math.max(1, Math.round(Number(draftMaxPages) || DEFAULT_MAX_PAGES_PER_RUN)));

    setDraftKey(demoKey);
    onSaveSettings({
      apiKey: demoKey,
      geminiModel: cleanModel,
      medicationModel: cleanMedicationModel,
      fallbackModel: cleanFallbackModel,
      bulkModel: cleanBulkModel,
      rescanModel: cleanRescanModel,
      pageDelaySeconds: cleanDelay,
      maxPagesPerRun: cleanMaxPages,
      dateFormat: draftFormat
    });
    setStatus({
      text: `Sandbox test key applied (bulk: ${cleanBulkModel}, re-scan: ${cleanRescanModel}). Return to the EHR Testbed to run extraction.`,
      kind: "success"
    });
  };

  const handleRemoveKey = () => {
    setDraftKey("");
    onClearApiKey();
    setStatus({
      text: "Gemini API key removed from local storage.",
      kind: "success"
    });
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              Patient Intake AutoFill Settings
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Interactive preview of <code className="font-mono text-xs text-slate-700">options.html</code> synced live with the floating Shadow DOM panel.
            </p>
          </div>
          <button
            type="button"
            onClick={onReturnToEhr}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Back to EHR Testbed
          </button>
        </div>

        <form onSubmit={handleSubmit} className="pt-5 space-y-6" noValidate>
          <div className="space-y-2">
            <label htmlFor="sandbox-api-key" className="block text-sm font-semibold text-slate-800">
              Gemini API Key
            </label>
            <div className="flex items-center gap-2">
              <input
                id="sandbox-api-key"
                type={showKey ? "text" : "password"}
                value={draftKey}
                onChange={(e) => setDraftKey(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="AIzaSy..."
                className="flex-1 px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                aria-label={showKey ? "Hide API key" : "Show API key"}
                className="px-3.5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showKey ? "Hide" : "Show"}
              </button>
            </div>
            <p className="text-xs text-slate-500">
              In the installed Chrome Extension, this value is stored in{" "}
              <code className="font-mono">chrome.storage.local</code> and sent only by{" "}
              <code className="font-mono">background.js</code> in the{" "}
              <code className="font-mono">x-goog-api-key</code> header. Never logged.
            </p>
          </div>

          <div className="space-y-4 pt-5 border-t border-slate-100">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="sandbox-gemini-model" className="block text-sm font-semibold text-slate-800">
                  Gemini model name
                </label>
                <input
                  id="sandbox-gemini-model"
                  type="text"
                  value={draftModel}
                  onChange={(e) => setDraftModel(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="gemini-3.5-flash-lite"
                  className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
                <p className="text-xs text-slate-500">
                  Patient intake primary model. Default: <code className="font-mono">gemini-3.5-flash-lite</code>.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sandbox-medication-model" className="block text-sm font-semibold text-slate-800">
                  Medication model
                </label>
                <input
                  id="sandbox-medication-model"
                  type="text"
                  value={draftMedicationModel}
                  onChange={(e) => setDraftMedicationModel(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="gemini-3.5-flash-lite"
                  className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
                <p className="text-xs text-slate-500">
                  Medication list primary model. Default: <code className="font-mono">gemini-3.5-flash-lite</code>.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sandbox-fallback-model" className="block text-sm font-semibold text-slate-800">
                Fallback model
              </label>
              <input
                id="sandbox-fallback-model"
                type="text"
                value={draftFallbackModel}
                onChange={(e) => setDraftFallbackModel(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="gemini-3.6-flash"
                className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
              />
              <p className="text-xs text-slate-500">
                Tried once if Intake or Medication primary model returns HTTP 429 or 503. Default:{" "}
                <code className="font-mono">gemini-3.6-flash</code>.
              </p>
            </div>
          </div>

          <div className="space-y-4 pt-5 border-t border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">
              Infusion Forms (Bulk) Models &amp; Free-Tier Pacing
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="sandbox-bulk-model" className="block text-sm font-semibold text-slate-800">
                  Bulk model
                </label>
                <input
                  id="sandbox-bulk-model"
                  type="text"
                  value={draftBulkModel}
                  onChange={(e) => setDraftBulkModel(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="gemini-3.5-flash-lite"
                  className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
                <p className="text-xs text-slate-500">
                  Used for sequential page extraction. Default: <code className="font-mono">gemini-3.5-flash-lite</code>.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sandbox-rescan-model" className="block text-sm font-semibold text-slate-800">
                  Re-scan model
                </label>
                <input
                  id="sandbox-rescan-model"
                  type="text"
                  value={draftRescanModel}
                  onChange={(e) => setDraftRescanModel(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="gemini-3.6-flash"
                  className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
                <p className="text-xs text-slate-500">
                  Used for &ldquo;Re-scan page with stronger model&rdquo;. Default: <code className="font-mono">gemini-3.6-flash</code>.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sandbox-page-delay" className="block text-sm font-semibold text-slate-800">
                  Delay between pages (seconds)
                </label>
                <input
                  id="sandbox-page-delay"
                  type="number"
                  min={3}
                  max={60}
                  step={1}
                  value={draftPageDelay}
                  onChange={(e) => setDraftPageDelay(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
                <p className="text-xs text-slate-500">
                  Pause between pages (3–60s). Default: <code className="font-mono">7</code>.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sandbox-max-pages" className="block text-sm font-semibold text-slate-800">
                  Max pages per run
                </label>
                <input
                  id="sandbox-max-pages"
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  value={draftMaxPages}
                  onChange={(e) => setDraftMaxPages(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
                />
                <p className="text-xs text-slate-500">
                  Pages per batch before pausing (1–200). Default: <code className="font-mono">40</code>.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-5 border-t border-slate-100">
            <label htmlFor="sandbox-date-format" className="block text-sm font-semibold text-slate-800">
              Text Field Date Output Format
            </label>
            <select
              id="sandbox-date-format"
              value={draftFormat}
              onChange={(e) =>
                setDraftFormat(e.target.value === "DD/MM/YYYY" ? "DD/MM/YYYY" : "MM/DD/YYYY")
              }
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
            >
              <option value="MM/DD/YYYY">MM/DD/YYYY (US default — e.g. 04/12/1985)</option>
              <option value="DD/MM/YYYY">DD/MM/YYYY (International — e.g. 12/04/1985)</option>
            </select>
            <p className="text-xs text-slate-500">
              Used for text-based Date of Birth fields and resolving ambiguous dates (both day and month &le; 12). Native{" "}
              <code className="font-mono">input[type=&quot;date&quot;]</code> inputs receive ISO{" "}
              <code className="font-mono">YYYY-MM-DD</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Save Settings
            </button>
            <button
              type="button"
              onClick={handleApplyDemoKey}
              className="px-4 py-2 text-sm font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Use Demo Sandbox Key
            </button>
            <button
              type="button"
              onClick={handleRemoveKey}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Remove API Key
            </button>
          </div>

          {status.text && (
            <div
              role="status"
              aria-live="polite"
              className={`text-sm font-medium ${
                status.kind === "error"
                  ? "text-red-700"
                  : status.kind === "success"
                    ? "text-emerald-700"
                    : "text-slate-600"
              }`}
            >
              {status.text}
            </div>
          )}
        </form>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            One-Time PHI Cloud Consent Notice
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Current state: {phiConsentAccepted ? "Acknowledged" : "Pending acknowledgment in floating panel"}.
          </p>
        </div>
        <button
          type="button"
          onClick={onResetConsent}
          disabled={!phiConsentAccepted}
          className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Reset PHI Consent Notice
        </button>
      </div>
    </div>
  );
}
