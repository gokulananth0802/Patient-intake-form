import manifestRaw from "../../extension/manifest.json?raw";
import backgroundRaw from "../../extension/background.js?raw";
import contentRaw from "../../extension/content.js?raw";
import panelCssRaw from "../../extension/panel.css?raw";
import selectorsRaw from "../../extension/selectors.js?raw";
import docxBuilderRaw from "../../extension/docx-builder.js?raw";
import offscreenHtmlRaw from "../../extension/offscreen.html?raw";
import offscreenJsRaw from "../../extension/offscreen.js?raw";
import optionsHtmlRaw from "../../extension/options.html?raw";
import optionsJsRaw from "../../extension/options.js?raw";
import readmeRaw from "../../extension/README.md?raw";
import { buildZipArchive } from "./zipBuilder";

export interface ExtensionSourceFile {
  name: string;
  role: string;
  language: string;
  content: string;
}

export const EXTENSION_PANEL_CSS: string = panelCssRaw;

export const EXTENSION_FILES: ReadonlyArray<ExtensionSourceFile> = [
  {
    name: "manifest.json",
    role: "Manifest V3 permissions (offscreen, downloads), wasm CSP, Gemini host match & service worker",
    language: "json",
    content: manifestRaw
  },
  {
    name: "background.js",
    role: "Service worker: intake, medication & bulk infusion extraction, 429/503 retries & offscreen bridge",
    language: "javascript",
    content: backgroundRaw
  },
  {
    name: "content.js",
    role: "Shadow DOM 3-tab panel (Patient intake, Medication list, Infusion forms bulk) & EHR autofill",
    language: "javascript",
    content: contentRaw
  },
  {
    name: "panel.css",
    role: "Isolated Shadow DOM panel styles (3-tab layout, editable tables & collapsible infusion cards)",
    language: "css",
    content: panelCssRaw
  },
  {
    name: "selectors.js",
    role: "Hospital EHR field selector map (used exclusively by Patient intake tab)",
    language: "javascript",
    content: selectorsRaw
  },
  {
    name: "docx-builder.js",
    role: "Zero-dependency OOXML Word (.docx) generator (landscape med list + portrait bulk infusion)",
    language: "javascript",
    content: docxBuilderRaw
  },
  {
    name: "offscreen.html",
    role: "MV3 offscreen document hosting local pdf.js canvas rendering",
    language: "html",
    content: offscreenHtmlRaw
  },
  {
    name: "offscreen.js",
    role: "Local pdf.js color page renderer (~2200px JPEG 0.92 + 600px review thumbnail)",
    language: "javascript",
    content: offscreenJsRaw
  },
  {
    name: "options.html",
    role: "Extension settings page markup (API key, models, bulk pacing & date format)",
    language: "html",
    content: optionsHtmlRaw
  },
  {
    name: "options.js",
    role: "chrome.storage.local handler for Gemini key, models, bulk pacing & date format",
    language: "javascript",
    content: optionsJsRaw
  },
  {
    name: "README.md",
    role: "Load unpacked guide, local pdf.js bundling, bulk infusion workflow & manual QA checklist",
    language: "markdown",
    content: readmeRaw
  }
];

export function downloadExtensionZip(): void {
  const entries = EXTENSION_FILES.map((file) => ({
    path: `patient-intake-autofill/${file.name}`,
    content: file.content
  }));
  const bytes = buildZipArchive(entries);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "patient-intake-autofill-extension.zip";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
