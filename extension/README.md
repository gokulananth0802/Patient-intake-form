# Patient Intake AutoFill (Chrome Extension — Manifest V3)

**Patient Intake AutoFill** is a zero-build-step Manifest V3 Chrome Extension with three clinical workflows inside an isolated Shadow DOM floating panel, powered by the **Google Gemini REST API**:

1. **Patient intake** — Extracts patient demographics, allergies, medications, and reason for visit from PDF/image intake forms and autofills matching hospital EHR web form fields after clinician review.
2. **Medication list** — Transcribes photos or scans of handwritten patient medication lists into an editable review table (flagging uncertain handwriting in amber) and exports a landscape Microsoft Word (`.docx`) document using a zero-dependency OOXML generator.
3. **Infusion forms (bulk)** — Renders multi-page hospital infusion record PDFs (1 page = 1 patient, up to 50 MB) locally in **color** via bundled `pdf.js` (or accepts a single PNG/JPG), extracts the per-page form title (`IV INFUSION`, `MVI INFUSION`, etc.), header, vitals, and **only GIVEN medication rows** (hand-drawn pencil circle/oval or handwritten added row), provides collapsible per-patient human review cards with thumbnail verification and stronger-model re-scan, and downloads **one portrait Word (`.docx`) document with exactly one patient per page**.

> **Clinical safety & privacy:**
> - **Handwriting and pencil-circle recognition are not guaranteed.** Faint pencil marks, smudges, and poor handwriting can cause misreadings or missed rows. Every patient and every row must be verified against the original forms before clinical use.
> - This extension **never** clicks Save or Submit, **never** writes patient data (PHI) to `chrome.storage`, and **never** logs patient data or API keys to the console.
> - All extracted data and rendered page images live strictly in memory and are wiped on **Clear** or page unload (`pagehide`/`beforeunload`).
> - Neither the **Medication list** tab nor the **Infusion forms (bulk)** tab ever reads `selectors.js` or touches any fields on the host web page.

---

## Project Structure

```text
extension/
├── manifest.json       # Manifest V3 config, permissions (offscreen, downloads), CSP, Gemini host_permissions
├── background.js       # Service worker: intake, medication, and bulk infusion extraction + offscreen PDF bridge
├── content.js          # Shadow DOM 3-tab panel, EHR autofill, med table, bulk infusion review & export
├── panel.css           # Isolated Shadow DOM stylesheet
├── selectors.js        # Single selector config object for mapping Patient intake fields to your hospital EHR
├── docx-builder.js     # Zero-dependency OOXML (.docx) generator (landscape med list + portrait bulk infusion)
├── offscreen.html      # MV3 Offscreen document hosting local pdf.js canvas renderer
├── offscreen.js        # Local pdf.js color page renderer (~2200px JPEG 0.92 + 600px review thumbnail)
├── options.html        # Settings UI (Gemini API key, models, bulk delay, max pages per run, date format)
├── options.js          # Options persistence via chrome.storage.local
├── lib/                # Local pdf.js files (copy pdf.min.mjs and pdf.worker.min.mjs here — see Step 1)
│   ├── pdf.min.mjs
│   └── pdf.worker.min.mjs
└── README.md           # Installation, pdf.js bundling, customization, and manual QA checklist
```

### Permissions Note (`offscreen` & `downloads`)

- **`offscreen`** — Required by Manifest V3 so the extension can render multi-page PDF files to `<canvas>` locally using bundled `pdf.js` (`offscreen.html` + `offscreen.js`), since MV3 service workers do not have DOM `<canvas>` APIs.
- **`downloads`** — Used strictly as a fallback when a strict hospital page Content-Security-Policy (CSP) blocks `import(chrome.runtime.getURL("docx-builder.js"))` inside the content script; `background.js` then builds the `.docx` and delivers it via `chrome.downloads.download`.

---

## 1. Bundle Local `pdf.js` (Required for Multi-Page PDFs in Infusion Forms)

Manifest V3 prohibits loading remote scripts. To render multi-page infusion PDFs locally without any external network requests:

1. Download the official **`pdfjs-dist`** release (e.g. `pdfjs-dist` v4.x ES module build from Mozilla's official `pdf.js` GitHub Releases or npm package).
2. Create an `extension/lib/` folder inside the unpacked extension directory.
3. Copy these two files from `pdfjs-dist/build/` into `extension/lib/`:
   - `extension/lib/pdf.min.mjs`
   - `extension/lib/pdf.worker.min.mjs`
4. Reload the extension in `chrome://extensions`.

> `manifest.json` already declares `lib/pdf.min.mjs` and `lib/pdf.worker.min.mjs` in `web_accessible_resources` and includes `"script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"` in `content_security_policy.extension_pages`.

---

## 2. Load Unpacked in Chrome

1. Open Chrome and navigate to `chrome://extensions`.
2. Toggle **Developer mode** on in the top-right corner.
3. Click **Load unpacked** and select the `extension/` folder.
4. Pin **Patient Intake AutoFill** in the Chrome toolbar to toggle the floating panel on/off at any time.

### Production Hardening (Restrict Content Script Domain)

By default, `manifest.json` uses `"matches": ["<all_urls>"]` in `content_scripts` and `web_accessible_resources` for easy testing. Before deploying on a clinical workstation, restrict both `matches` arrays to your hospital EHR origin:

```json
"matches": ["https://ehr.yourhospital.org/*"]
```

---

## 3. Configure API Key, Models & Bulk Pacing

1. Right-click the extension icon and choose **Options** (or click **Open Extension Options** in the floating panel).
2. Enter your **Gemini API Key** (from Google AI Studio). It is stored in `chrome.storage.local` and sent only from `background.js` via `x-goog-api-key`.
3. Configure model names (all editable without touching code):
   - **Gemini model name** (Patient intake): default `gemini-3.5-flash-lite`
   - **Medication model** (Medication list): default `gemini-3.5-flash-lite`
   - **Fallback model** (Intake & Medication 429/503 single retry): default `gemini-3.6-flash`
   - **Bulk model** (Infusion forms bulk): default `gemini-3.5-flash-lite`
   - **Re-scan model** (Infusion forms single-page stronger re-scan): default `gemini-3.6-flash`
4. Configure **Bulk Infusion Free-Tier Pacing**:
   - **Delay between pages (seconds)**: default `7` (range `3–60`) to stay comfortably under free-tier per-minute request limits.
   - **Max pages per run**: default `40` (range `1–200`); if a PDF has more pages, the run pauses cleanly and displays **Resume remaining pages**.
5. Select **Text Field Date Output Format** (`MM/DD/YYYY` default or `DD/MM/YYYY`).
6. Click **Save Settings**.

---

## 4. How Infusion Forms (Bulk) Works

1. Open the **Infusion forms (bulk)** tab inside the floating panel.
2. Drop or select a multi-page PDF (up to **50 MB**, 1 page = 1 patient) or a single PNG/JPG image.
   - Pages are rendered on demand in **color** at ~2200px longest side (JPEG `0.92`) with no grayscale conversion, binarization, or contrast boost so faint pencil circles remain visible.
   - A 600px color thumbnail is kept in memory per page for side-by-side clinician verification.
3. Click **Extract all pages**:
   - Pages are processed sequentially with your configured delay between pages.
   - Each page's printed form title (e.g., `IV INFUSION`, `MVI INFUSION`, `IRON INFUSION`) is extracted into `formTitle` and preserved per patient; pages that do not structurally match an infusion form (`isIvInfusionForm: false`) are marked `skipped` and excluded from Word by default.
   - **Only GIVEN rows** (rows with a hand-drawn pencil circle/oval or handwritten added medication) are extracted; untouched printed option rows are omitted.
   - **Retry & quota rules**: HTTP `429` waits 60s and retries once; HTTP `503` waits 10s and retries once; if a daily quota limit (`PerDay` or retry delay > 120s) is detected, the batch stops immediately, preserves completed pages, and shows `"Daily free limit reached. Download what is done or resume later"` alongside **Resume remaining pages**.
4. Review the editable common **Date of Service (applies to all patients)** (auto-filled from the first valid page; any page whose printed date differs shows a **Page date differs** badge) and inspect each collapsible patient card:
   - Card header shows `Page N: <formTitle> - <patientName>` plus an **Include in Word** checkbox.
   - Edit **Form title**, header fields, vitals, GIVEN medication rows, **Notes**, and **Handwritten margin notes** directly.
   - Uncertain pencil-circle rows are highlighted amber with a **Check circle** badge and **Keep** / **Remove** buttons; handwritten added rows display a **Handwritten** badge; unclear fields/cells are highlighted amber with **Unclear: please verify**.
   - Click **Show page image** to inspect the 600px color scan or **Re-scan page with stronger model** to re-run that single page with your configured Re-scan model (`gemini-3.6-flash`).
5. Click **Download Word (.docx)** to download `Infusion_Records_<DateOfService>_<N>patients.docx` (no patient names in the filename).
   - Portrait US Letter with narrow margins and **exactly one patient per page**.
   - Each page displays that patient's own `formTitle` (or `[?] INFUSION RECORD` highlighted yellow if missing/unclear), compact header and vitals tables, adaptive-font GIVEN medication table (`<=12` rows: 10pt, `13–18`: 9pt, `>18`: 8pt), Notes + Handwritten margin notes, yellow `[?]` unclear cells, light-orange `(check circle)` rows for kept uncertain rows, legend, and clinical disclaimer footer.

---

## 5. Customize EHR Selectors (Patient Intake Tab)

Open `selectors.js` and edit `FIELD_SELECTORS`. Each key holds an ordered fallback array of CSS selectors:

```js
export const FIELD_SELECTORS = {
  name: ["#patient-name", "input[data-ehr='full-name']"],
  dateOfBirth: ["#patient-dob", "input[name='dob']"],
  allergies: ["#patient-allergies", "textarea[aria-label='Allergies']"],
  currentMedications: ["#patient-medications"],
  reasonForVisit: ["#patient-reason"]
};
```

- Handles `input[type="text"]`, `input[type="date"]`, `textarea`, and `select` (case-insensitive match by option value or text).
- Uses native prototype value setters + bubbling `input`, `change`, `blur`, and `focusout` events for React/Vue/Angular apps.
- Waits up to 3 seconds via `MutationObserver` for late-rendering SPA fields, highlights filled inputs in green (~1.5s), and supports **Retry Missing**.

---

## 6. Manual Test Checklist

### Infusion Forms (Bulk)
1. [ ] Upload a 1-page infusion image or PDF and confirm only circled or handwritten rows appear, with uncircled printed rows omitted.
2. [ ] Upload a multi-page PDF (5–10 pages) containing mixed titles (e.g., `IV INFUSION` and `MVI INFUSION`) and confirm the progress counter advances smoothly with the configured delay and each card header displays `Page N: <formTitle> - <patientName>`.
3. [ ] Confirm pages with a handwritten added medication row include it and display the **Handwritten** badge.
4. [ ] Confirm a faint pencil circle is flagged **Check circle** with **Keep** and **Remove** buttons, and verify kept uncertain rows appear light-orange with `(check circle)` in Start time in Word.
5. [ ] Click **Show page image** on a patient card and verify the 600px color scan renders clearly enough to check faint pencil circles.
6. [ ] Click **Re-scan page with stronger model** on one page and verify only that page is updated.
7. [ ] Test **Cancel** mid-run and **Resume remaining pages** (and confirm daily quota 429 stops immediately without losing finished pages).
8. [ ] Download the Word (`.docx`) file, verify the filename is `Infusion_Records_<DateOfService>_<N>patients.docx` (no patient names), open it in Microsoft Word / Google Docs / LibreOffice, and confirm **exactly one patient per page**, per-patient `formTitle` heading (or `[?] INFUSION RECORD`), common Date of Service, vitals, medication table, Notes, Handwritten margin notes, legend, and AI disclaimer footer.
9. [ ] Confirm the **Patient intake** and **Medication list** tabs still work unchanged and that **Infusion forms (bulk)** never touches host EHR form fields.

### Medication List to Word
- [ ] Upload clear typed and poor cursive medication lists, verify amber `Unclear: please verify` highlights, edit/add/delete rows, and confirm landscape `Medication_List_YYYY-MM-DD_HHMM.docx` downloads and opens cleanly.
- [ ] Upload a non-medication image and confirm `"No medications detected. Try a clearer photo"` with **Download Word (.docx)** disabled.

### Patient Intake AutoFill
- [ ] One-time PHI consent notice blocks upload until **I Understand & Continue** is clicked.
- [ ] Missing Gemini API key shows an error notice with **Open Extension Options**.
- [ ] Sample intake (`Daniel Hughes`, `04/12/1985`, `penicillin`, `Lisinopril 10mg daily`, `persistent cough 2 weeks`) populates all 5 controlled inputs with green outline + per-field fill report, supports **Retry Missing**, never auto-submits, and clears memory on **Clear** or page unload.
