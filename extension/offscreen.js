/**
 * Patient Intake AutoFill — Offscreen PDF Page Renderer (Manifest V3, ES Module)
 *
 * Uses locally bundled pdf.js (lib/pdf.min.mjs + lib/pdf.worker.min.mjs) to
 * render PDF pages on demand in COLOR (longest side ~2200px, JPEG 0.92) plus
 * a 600px-wide review thumbnail so faint pencil circles survive intact.
 *
 * Privacy guarantee:
 * - Holds PDF documents strictly in memory; clears on close or unload.
 * - Never writes patient data to storage and never logs patient data.
 */

const TARGET_LONGEST_SIDE = 2200;
const FULL_JPEG_QUALITY = 0.92;
const THUMB_TARGET_WIDTH = 600;
const THUMB_JPEG_QUALITY = 0.84;

let pdfjsLibPromise = null;
const loadedDocuments = new Map();
let nextSessionSeq = 1;

async function loadPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import(chrome.runtime.getURL("lib/pdf.min.mjs"))
      .then((mod) => {
        const lib = mod?.getDocument ? mod : mod?.default;
        if (!lib || typeof lib.getDocument !== "function") {
          throw new Error(
            "lib/pdf.min.mjs did not export getDocument. Place official pdf.js ES module build files in extension/lib/."
          );
        }
        if (lib.GlobalWorkerOptions) {
          lib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdf.worker.min.mjs");
        }
        return lib;
      })
      .catch((err) => {
        pdfjsLibPromise = null;
        const detail = err instanceof Error ? err.message : "";
        throw new Error(
          detail && detail.includes("getDocument")
            ? detail
            : "Could not load local pdf.js (lib/pdf.min.mjs). Copy pdf.min.mjs and pdf.worker.min.mjs into the extension's lib/ folder and reload the extension."
        );
      });
  }
  return pdfjsLibPromise;
}

function base64ToUint8Array(base64Str) {
  const clean = String(base64Str || "").replace(/^data:[^;]+;base64,/i, "").trim();
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function destroySession(sessionId) {
  const doc = loadedDocuments.get(sessionId);
  if (!doc) return;
  loadedDocuments.delete(sessionId);
  try {
    await doc.destroy();
  } catch {
    // Ignore cleanup errors
  }
}

async function destroyAllSessions() {
  const ids = Array.from(loadedDocuments.keys());
  for (const id of ids) {
    await destroySession(id);
  }
}

async function handleLoadPdf(pdfBase64) {
  const pdfjsLib = await loadPdfJs();
  const bytes = base64ToUint8Array(pdfBase64);
  if (bytes.length === 0) {
    throw new Error("The uploaded PDF file appears to be empty.");
  }

  // Release any previous sessions to keep memory bounded
  await destroyAllSessions();

  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
    isEvalSupported: false
  });
  const pdfDoc = await loadingTask.promise;
  const sessionId = `pdf-${Date.now()}-${nextSessionSeq++}`;
  loadedDocuments.set(sessionId, pdfDoc);

  return {
    sessionId,
    pageCount: pdfDoc.numPages
  };
}

async function handleRenderPage(sessionId, pageNumber) {
  const pdfDoc = loadedDocuments.get(sessionId);
  if (!pdfDoc) {
    throw new Error("PDF session is no longer in memory. Please re-select the PDF file.");
  }

  const pageNum = Number(pageNumber);
  if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > pdfDoc.numPages) {
    throw new Error(`Requested page ${pageNumber} is out of range (1-${pdfDoc.numPages}).`);
  }

  const page = await pdfDoc.getPage(pageNum);
  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const longestBase = Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = TARGET_LONGEST_SIDE / longestBase;
    const viewport = page.getViewport({ scale });

    // Full-resolution COLOR canvas (do NOT binarize or heavily boost contrast)
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      throw new Error("Could not acquire 2D canvas context for PDF rendering.");
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
      background: "#ffffff"
    }).promise;

    const fullDataUrl = canvas.toDataURL("image/jpeg", FULL_JPEG_QUALITY);
    const commaIdx = fullDataUrl.indexOf(",");
    const imageBase64 = commaIdx >= 0 ? fullDataUrl.slice(commaIdx + 1) : fullDataUrl;

    // 600px-wide thumbnail for human review
    const thumbScale = Math.min(1, THUMB_TARGET_WIDTH / Math.max(canvas.width, 1));
    const thumbW = Math.max(1, Math.round(canvas.width * thumbScale));
    const thumbH = Math.max(1, Math.round(canvas.height * thumbScale));
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = thumbW;
    thumbCanvas.height = thumbH;
    const thumbCtx = thumbCanvas.getContext("2d", { alpha: false });

    let thumbnailDataUrl = fullDataUrl;
    if (thumbCtx) {
      thumbCtx.fillStyle = "#ffffff";
      thumbCtx.fillRect(0, 0, thumbW, thumbH);
      thumbCtx.drawImage(canvas, 0, 0, thumbW, thumbH);
      thumbnailDataUrl = thumbCanvas.toDataURL("image/jpeg", THUMB_JPEG_QUALITY);
    }

    // Release canvas backing memory immediately
    canvas.width = 0;
    canvas.height = 0;
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;

    return {
      pageNumber: pageNum,
      imageBase64,
      mediaType: "image/jpeg",
      thumbnailDataUrl,
      width: Math.round(viewport.width),
      height: Math.round(viewport.height)
    };
  } finally {
    try {
      page.cleanup();
    } catch {
      // Ignore cleanup errors
    }
  }
}

window.addEventListener("pagehide", () => {
  destroyAllSessions();
});
window.addEventListener("beforeunload", () => {
  destroyAllSessions();
});

if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.target !== "offscreen") {
      return false;
    }

    if (message.type === "OFFSCREEN_LOAD_PDF") {
      handleLoadPdf(message.pdfBase64)
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Could not read PDF file."
          })
        );
      return true;
    }

    if (message.type === "OFFSCREEN_RENDER_PAGE") {
      handleRenderPage(message.sessionId, message.pageNumber)
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Could not render PDF page."
          })
        );
      return true;
    }

    if (message.type === "OFFSCREEN_CLOSE_PDF") {
      const cleanup = message.sessionId
        ? destroySession(message.sessionId)
        : destroyAllSessions();
      cleanup
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: true }));
      return true;
    }

    return false;
  });
}
