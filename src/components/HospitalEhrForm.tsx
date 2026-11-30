import React, { useEffect, useState } from "react";
import { RotateCcw, CheckCircle2, Clock } from "lucide-react";

export type DobFieldMode = "text" | "date";
export type AllergiesFieldMode = "text" | "select" | "omitted" | "delayed";

export interface EhrFormValues {
  name: string;
  dateOfBirth: string;
  allergies: string;
  currentMedications: string;
  reasonForVisit: string;
}

interface HospitalEhrFormProps {
  dobMode: DobFieldMode;
  allergiesMode: AllergiesFieldMode;
  onChangeDobMode: (mode: DobFieldMode) => void;
  onChangeAllergiesMode: (mode: AllergiesFieldMode) => void;
  onLoadSampleInPanel: (presetId: string) => void;
  onLoadMedicationSampleInPanel: (presetId: string) => void;
  onLoadInfusionSampleInPanel: (presetId: string) => void;
}

const EMPTY_FORM: EhrFormValues = {
  name: "",
  dateOfBirth: "",
  allergies: "",
  currentMedications: "",
  reasonForVisit: ""
};

export function HospitalEhrForm({
  dobMode,
  allergiesMode,
  onChangeDobMode,
  onChangeAllergiesMode,
  onLoadSampleInPanel,
  onLoadMedicationSampleInPanel,
  onLoadInfusionSampleInPanel
}: HospitalEhrFormProps) {
  const [values, setValues] = useState<EhrFormValues>(EMPTY_FORM);
  const [savedRecord, setSavedRecord] = useState<{
    savedAt: string;
    snapshot: EhrFormValues;
  } | null>(null);
  const [delayedMounted, setDelayedMounted] = useState(true);
  const [blurCounts, setBlurCounts] = useState<Record<keyof EhrFormValues, number>>({
    name: 0,
    dateOfBirth: 0,
    allergies: 0,
    currentMedications: 0,
    reasonForVisit: 0
  });

  useEffect(() => {
    if (allergiesMode === "delayed") {
      setDelayedMounted(false);
      const timer = setTimeout(() => {
        setDelayedMounted(true);
      }, 1200);
      return () => clearTimeout(timer);
    }
    setDelayedMounted(allergiesMode !== "omitted");
  }, [allergiesMode]);

  const handleFieldChange = (key: keyof EhrFormValues, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (savedRecord) {
      setSavedRecord(null);
    }
  };

  const handleFieldBlur = (key: keyof EhrFormValues) => {
    setBlurCounts((prev) => ({ ...prev, [key]: prev[key] + 1 }));
  };

  const handleReset = () => {
    setValues(EMPTY_FORM);
    setSavedRecord(null);
    setBlurCounts({
      name: 0,
      dateOfBirth: 0,
      allergies: 0,
      currentMedications: 0,
      reasonForVisit: 0
    });
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    setSavedRecord({
      savedAt: now,
      snapshot: { ...values }
    });
  };

  const filledCount = Object.values(values).filter((v) => v.trim().length > 0).length;
  const totalBlurs = Object.values(blurCounts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      {/* Testbed Scenario Controls */}
      <section
        aria-label="EHR testbed scenario controls"
        className="bg-white border border-slate-200 rounded-xl p-5"
      >
        <div className="space-y-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              EHR Form Simulation Controls
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Load sample Patient Intake forms, handwritten Medication Lists, or bulk Infusion Forms into the floating Shadow DOM panel.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onLoadSampleInPanel("daniel-hughes")}
              className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Intake: Daniel Hughes
            </button>
            <button
              type="button"
              onClick={() => onLoadSampleInPanel("handwritten-partial")}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Intake: Handwritten Scan
            </button>
            <span className="h-4 w-px bg-slate-200 mx-0.5 hidden sm:inline-block" aria-hidden="true" />
            <button
              type="button"
              onClick={() => onLoadMedicationSampleInPanel("handwritten-med-list")}
              className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Med List: Handwritten Cursive
            </button>
            <button
              type="button"
              onClick={() => onLoadMedicationSampleInPanel("typed-med-list")}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Med List: Typed PDF
            </button>
            <button
              type="button"
              onClick={() => onLoadMedicationSampleInPanel("non-medication-image")}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Med List: Empty Photo
            </button>
            <span className="h-4 w-px bg-slate-200 mx-0.5 hidden sm:inline-block" aria-hidden="true" />
            <button
              type="button"
              onClick={() => onLoadInfusionSampleInPanel("infusion-batch-mixed")}
              className="px-3 py-1.5 text-xs font-medium text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Infusion: 3-Page Mixed PDF
            </button>
            <button
              type="button"
              onClick={() => onLoadInfusionSampleInPanel("infusion-single-image")}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Infusion: 1-Page Image
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-start gap-x-8 gap-y-4 pt-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600">
              Date of Birth Input (#patient-dob)
            </span>
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              <button
                type="button"
                onClick={() => onChangeDobMode("text")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  dobMode === "text"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Text Input
              </button>
              <button
                type="button"
                onClick={() => onChangeDobMode("date")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  dobMode === "date"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Native Date Input
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600">
              Allergies Field (#patient-allergies)
            </span>
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              {(
                [
                  ["text", "Text"],
                  ["select", "Select"],
                  ["omitted", "Omitted (Retry)"],
                  ["delayed", "Late SPA (1.2s)"]
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeAllergiesMode(mode)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    allergiesMode === mode
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Mock Hospital EHR Patient Record Form */}
      <section
        aria-label="Hospital EHR patient record form"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              Meridian Clinical EHR — New Patient Intake Record
            </h1>
            <div className="flex items-center gap-2 text-xs text-slate-500 mt-1 tabular-nums">
              <span>Encounter #MRN-48219</span>
              <span aria-hidden="true">·</span>
              <span>React Controlled Inputs</span>
              <span aria-hidden="true">·</span>
              <span>{filledCount} / 5 populated</span>
              {totalBlurs > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{totalBlurs} blur events synced</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset EHR Form
          </button>
        </div>

        <form onSubmit={handleManualSubmit} className="p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <div className="flex items-baseline justify-between mb-1.5">
                <label htmlFor="patient-name" className="text-sm font-medium text-slate-800">
                  Patient Full Name
                </label>
                <span className="font-mono text-[11px] text-slate-400">#patient-name</span>
              </div>
              <input
                id="patient-name"
                name="patientName"
                type="text"
                value={values.name}
                onChange={(e) => handleFieldChange("name", e.target.value)}
                onBlur={() => handleFieldBlur("name")}
                placeholder="e.g. Daniel Hughes"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between mb-1.5">
                <label htmlFor="patient-dob" className="text-sm font-medium text-slate-800">
                  Date of Birth
                </label>
                <span className="font-mono text-[11px] text-slate-400">
                  #patient-dob ({dobMode === "date" ? 'type="date"' : 'type="text"'})
                </span>
              </div>
              <input
                id="patient-dob"
                name="dateOfBirth"
                type={dobMode}
                value={values.dateOfBirth}
                onChange={(e) => handleFieldChange("dateOfBirth", e.target.value)}
                onBlur={() => handleFieldBlur("dateOfBirth")}
                placeholder="MM/DD/YYYY"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
              />
            </div>
          </div>

          <div>
            <div className="flex items-baseline justify-between mb-1.5">
              <label htmlFor="patient-allergies" className="text-sm font-medium text-slate-800">
                Known Allergies
              </label>
              <span className="font-mono text-[11px] text-slate-400">#patient-allergies</span>
            </div>

            {allergiesMode === "omitted" ? (
              <div className="px-3.5 py-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg">
                Field intentionally omitted from the DOM to simulate a missing or collapsed EHR tab. Click <strong>Fill it</strong> in the extension panel to test the partial fill report, then switch back to Text Input and click <strong>Retry Missing</strong>.
              </div>
            ) : !delayedMounted ? (
              <div className="px-3.5 py-3 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                Waiting for late-rendering SPA component to mount #patient-allergies...
              </div>
            ) : allergiesMode === "select" ? (
              <select
                id="patient-allergies"
                name="allergies"
                value={values.allergies}
                onChange={(e) => handleFieldChange("allergies", e.target.value)}
                onBlur={() => handleFieldBlur("allergies")}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
              >
                <option value="">Select documented allergy...</option>
                <option value="nkda">No Known Drug Allergies</option>
                <option value="pcn">Penicillin</option>
                <option value="sulfa">Sulfonamides</option>
                <option value="latex">Latex</option>
                <option value="aspirin">Aspirin / NSAIDs</option>
              </select>
            ) : (
              <input
                id="patient-allergies"
                name="allergies"
                type="text"
                value={values.allergies}
                onChange={(e) => handleFieldChange("allergies", e.target.value)}
                onBlur={() => handleFieldBlur("allergies")}
                placeholder="Documented drug or environmental allergies"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
              />
            )}
          </div>

          <div>
            <div className="flex items-baseline justify-between mb-1.5">
              <label htmlFor="patient-medications" className="text-sm font-medium text-slate-800">
                Current Medications
              </label>
              <span className="font-mono text-[11px] text-slate-400">#patient-medications</span>
            </div>
            <textarea
              id="patient-medications"
              name="currentMedications"
              rows={3}
              value={values.currentMedications}
              onChange={(e) => handleFieldChange("currentMedications", e.target.value)}
              onBlur={() => handleFieldBlur("currentMedications")}
              placeholder="Active prescriptions, dosage, and frequency"
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
            />
          </div>

          <div>
            <div className="flex items-baseline justify-between mb-1.5">
              <label htmlFor="patient-reason" className="text-sm font-medium text-slate-800">
                Reason for Visit / Chief Complaint
              </label>
              <span className="font-mono text-[11px] text-slate-400">#patient-reason</span>
            </div>
            <textarea
              id="patient-reason"
              name="reasonForVisit"
              rows={3}
              value={values.reasonForVisit}
              onChange={(e) => handleFieldChange("reasonForVisit", e.target.value)}
              onBlur={() => handleFieldBlur("reasonForVisit")}
              placeholder="Presenting symptoms and duration"
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15"
            />
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-slate-500">
              Clinician sign-off required. The extension only fills inputs and never submits this form.
            </p>
            <button
              type="submit"
              className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Save Patient Record
            </button>
          </div>

          {savedRecord && (
            <div
              role="status"
              className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  Patient record manually saved by clinician at {savedRecord.savedAt}
                </p>
                <p className="mt-0.5 text-emerald-800">
                  Recorded Name: {savedRecord.snapshot.name || "(blank)"} · DOB:{" "}
                  {savedRecord.snapshot.dateOfBirth || "(blank)"} · Allergies:{" "}
                  {savedRecord.snapshot.allergies || "(blank)"}
                </p>
              </div>
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
