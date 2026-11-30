import React, { useState } from "react";
import { ClipboardList, Settings, FolderCode, Download, ShieldCheck } from "lucide-react";
import {
  HospitalEhrForm,
  DobFieldMode,
  AllergiesFieldMode
} from "./components/HospitalEhrForm";
import { LiveShadowPanel } from "./components/LiveShadowPanel";
import { ExtensionOptionsView } from "./components/ExtensionOptionsView";
import { ExtensionSourceView } from "./components/ExtensionSourceView";
import { DateFormatOption } from "./utils/extensionLogic";
import { downloadExtensionZip } from "./utils/extensionBundle";

type WorkspaceTab = "ehr" | "options" | "source";

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("ehr");

  // Sandbox extension settings (starts with no API key & pending PHI consent so first-run flows are testable)
  const [apiKey, setApiKey] = useState<string>("");
  const [geminiModel, setGeminiModel] = useState<string>("gemini-3.5-flash-lite");
  const [medicationModel, setMedicationModel] = useState<string>("gemini-3.5-flash-lite");
  const [fallbackModel, setFallbackModel] = useState<string>("gemini-3.6-flash");
  const [bulkModel, setBulkModel] = useState<string>("gemini-3.5-flash-lite");
  const [rescanModel, setRescanModel] = useState<string>("gemini-3.6-flash");
  const [pageDelaySeconds, setPageDelaySeconds] = useState<number>(7);
  const [maxPagesPerRun, setMaxPagesPerRun] = useState<number>(40);
  const [dateFormat, setDateFormat] = useState<DateFormatOption>("MM/DD/YYYY");
  const [phiConsentAccepted, setPhiConsentAccepted] = useState<boolean>(false);

  // EHR form simulation state
  const [dobMode, setDobMode] = useState<DobFieldMode>("text");
  const [allergiesMode, setAllergiesMode] = useState<AllergiesFieldMode>("text");
  const [pendingPresetRequest, setPendingPresetRequest] = useState<{
    id: string;
    nonce: number;
  } | null>(null);
  const [pendingMedicationPresetRequest, setPendingMedicationPresetRequest] = useState<{
    id: string;
    nonce: number;
  } | null>(null);
  const [pendingInfusionPresetRequest, setPendingInfusionPresetRequest] = useState<{
    id: string;
    nonce: number;
  } | null>(null);

  const handleLoadSampleInPanel = (presetId: string) => {
    setPendingPresetRequest({ id: presetId, nonce: Date.now() });
  };

  const handleLoadMedicationSampleInPanel = (presetId: string) => {
    setPendingMedicationPresetRequest({ id: presetId, nonce: Date.now() });
  };

  const handleLoadInfusionSampleInPanel = (presetId: string) => {
    setPendingInfusionPresetRequest({ id: presetId, nonce: Date.now() });
  };

  const tabMeta: Record<WorkspaceTab, { breadcrumb: string; label: string }> = {
    ehr: { breadcrumb: "Hospital EHR Testbed", label: "Hospital EHR Testbed" },
    options: { breadcrumb: "Extension Options (options.html)", label: "Extension Options" },
    source: { breadcrumb: "Extension Source (Manifest V3)", label: "Extension Source" }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col lg:flex-row">
      {/* Left Sidebar Navigation */}
      <aside className="w-full lg:w-64 lg:h-screen lg:sticky lg:top-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0">
        <div className="h-15 px-5 flex items-center border-b border-slate-200">
          <span className="font-display text-[15px] font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Patient Intake AutoFill
          </span>
        </div>

        <nav aria-label="Workspace navigation" className="p-3 space-y-1 flex-1">
          <button
            type="button"
            onClick={() => setActiveTab("ehr")}
            aria-current={activeTab === "ehr" ? "page" : undefined}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === "ehr"
                ? "bg-teal-50 text-teal-900"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <ClipboardList
              className={`w-4 h-4 shrink-0 ${
                activeTab === "ehr" ? "text-teal-700" : "text-slate-400"
              }`}
              aria-hidden="true"
            />
            Hospital EHR Testbed
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("options")}
            aria-current={activeTab === "options" ? "page" : undefined}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === "options"
                ? "bg-teal-50 text-teal-900"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <Settings
              className={`w-4 h-4 shrink-0 ${
                activeTab === "options" ? "text-teal-700" : "text-slate-400"
              }`}
              aria-hidden="true"
            />
            Extension Options
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("source")}
            aria-current={activeTab === "source" ? "page" : undefined}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === "source"
                ? "bg-teal-50 text-teal-900"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <FolderCode
              className={`w-4 h-4 shrink-0 ${
                activeTab === "source" ? "text-teal-700" : "text-slate-400"
              }`}
              aria-hidden="true"
            />
            Extension Source
          </button>
        </nav>

        <div className="p-4 border-t border-slate-100 text-xs text-slate-500 space-y-2">
          <div className="flex items-center gap-1.5 font-medium text-slate-700">
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
            <span>PHI Safety Guardrails</span>
          </div>
          <p className="leading-relaxed">
            Manifest V3 · Memory-only PHI · Never auto-submits forms · Shadow DOM isolated.
          </p>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-15 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-2 text-sm text-slate-500 min-w-0">
            <span className="whitespace-nowrap">Extension Workbench</span>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-slate-900 truncate">
              {tabMeta[activeTab].breadcrumb}
            </span>
          </div>

          <button
            type="button"
            onClick={downloadExtensionZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download Extension (.zip)
          </button>
        </header>

        <main className="flex-1 p-6 lg:p-8">
          <div
            className={
              activeTab === "ehr"
                ? "max-w-[740px]"
                : activeTab === "options"
                  ? "max-w-2xl"
                  : "max-w-5xl"
            }
          >
            {activeTab === "ehr" && (
              <HospitalEhrForm
                dobMode={dobMode}
                allergiesMode={allergiesMode}
                onChangeDobMode={setDobMode}
                onChangeAllergiesMode={setAllergiesMode}
                onLoadSampleInPanel={handleLoadSampleInPanel}
                onLoadMedicationSampleInPanel={handleLoadMedicationSampleInPanel}
                onLoadInfusionSampleInPanel={handleLoadInfusionSampleInPanel}
              />
            )}

            {activeTab === "options" && (
              <ExtensionOptionsView
                apiKey={apiKey}
                geminiModel={geminiModel}
                medicationModel={medicationModel}
                fallbackModel={fallbackModel}
                bulkModel={bulkModel}
                rescanModel={rescanModel}
                pageDelaySeconds={pageDelaySeconds}
                maxPagesPerRun={maxPagesPerRun}
                dateFormat={dateFormat}
                phiConsentAccepted={phiConsentAccepted}
                onSaveSettings={({
                  apiKey: nextKey,
                  geminiModel: nextModel,
                  medicationModel: nextMedModel,
                  fallbackModel: nextFallbackModel,
                  bulkModel: nextBulkModel,
                  rescanModel: nextRescanModel,
                  pageDelaySeconds: nextDelay,
                  maxPagesPerRun: nextMaxPages,
                  dateFormat: nextFmt
                }) => {
                  setApiKey(nextKey);
                  setGeminiModel(nextModel);
                  setMedicationModel(nextMedModel);
                  setFallbackModel(nextFallbackModel);
                  setBulkModel(nextBulkModel);
                  setRescanModel(nextRescanModel);
                  setPageDelaySeconds(nextDelay);
                  setMaxPagesPerRun(nextMaxPages);
                  setDateFormat(nextFmt);
                }}
                onClearApiKey={() => setApiKey("")}
                onResetConsent={() => setPhiConsentAccepted(false)}
                onReturnToEhr={() => setActiveTab("ehr")}
              />
            )}

            {activeTab === "source" && <ExtensionSourceView />}
          </div>
        </main>
      </div>

      {/* Live Isolated Shadow DOM Extension Panel (visible on the Hospital EHR Testbed) */}
      {activeTab === "ehr" && (
        <LiveShadowPanel
          hasApiKey={apiKey.trim().length > 0}
          dateFormat={dateFormat}
          phiConsentAccepted={phiConsentAccepted}
          onAcceptConsent={() => setPhiConsentAccepted(true)}
          onOpenOptions={() => setActiveTab("options")}
          pendingPresetRequest={pendingPresetRequest}
          pendingMedicationPresetRequest={pendingMedicationPresetRequest}
          pendingInfusionPresetRequest={pendingInfusionPresetRequest}
        />
      )}
    </div>
  );
}
