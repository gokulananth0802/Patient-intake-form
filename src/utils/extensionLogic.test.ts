import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_BULK_MODEL,
  DEFAULT_FALLBACK_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_MAX_PAGES_PER_RUN,
  DEFAULT_MEDICATION_MODEL,
  DEFAULT_PAGE_DELAY_SECONDS,
  DEFAULT_RESCAN_MODEL,
  IV_INFUSION_RESPONSE_SCHEMA,
  MEDICATION_RESPONSE_SCHEMA,
  buildGeminiEndpoint,
  buildGeminiPayload,
  buildIvInfusionPayload,
  buildMedicationPayload,
  extractIvInfusionPage,
  extractMedicationList,
  extractPatientData,
  isDailyQuotaError,
  mapGeminiHttpError,
  parseExtractionJson,
  parseIvInfusionJson,
  parseMedicationJson
} from "../../extension/background.js";
import {
  buildIvInfusionDocxBytes,
  buildIvInfusionDocumentXml,
  buildMedicationDocxBytes,
  buildMedicationDocumentXml,
  escapeXml,
  formatIvInfusionDocxFilename
} from "../../extension/docx-builder.js";
import { FIELD_SELECTORS } from "../../extension/selectors.js";
import {
  formatMedicationDocxFilename,
  isAmbiguousDate,
  matchSelectOptionValue,
  resolveDateForField,
  validateInfusionFile,
  validateIntakeFile
} from "./extensionLogic";
import { buildZipArchive } from "./zipBuilder";

test("manifest.json grants Gemini host_permissions, offscreen & downloads permissions, wasm CSP, and local pdf.js resources", () => {
  const manifestPath = path.resolve(process.cwd(), "extension/manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.deepEqual(manifest.host_permissions, [
    "https://generativelanguage.googleapis.com/*"
  ]);
  assert.equal(JSON.stringify(manifest).includes("api.anthropic.com"), false);
  assert.ok(manifest.permissions.includes("storage"));
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.ok(manifest.permissions.includes("scripting"));
  assert.ok(manifest.permissions.includes("offscreen"));
  assert.ok(manifest.permissions.includes("downloads"));
  assert.ok(
    manifest.content_security_policy?.extension_pages?.includes("wasm-unsafe-eval")
  );

  const warResources: string[] = manifest.web_accessible_resources?.[0]?.resources || [];
  assert.ok(warResources.includes("panel.css"));
  assert.ok(warResources.includes("selectors.js"));
  assert.ok(warResources.includes("docx-builder.js"));
  assert.ok(warResources.includes("lib/pdf.min.mjs"));
  assert.ok(warResources.includes("lib/pdf.worker.min.mjs"));
});

test("selectors.js exposes all 5 hospital field fallback arrays", () => {
  assert.deepEqual(Object.keys(FIELD_SELECTORS).sort(), [
    "allergies",
    "currentMedications",
    "dateOfBirth",
    "name",
    "reasonForVisit"
  ]);
  assert.equal(FIELD_SELECTORS.name[0], "#patient-name");
  assert.equal(FIELD_SELECTORS.dateOfBirth[0], "#patient-dob");
  assert.equal(FIELD_SELECTORS.allergies[0], "#patient-allergies");
  assert.equal(FIELD_SELECTORS.currentMedications[0], "#patient-medications");
  assert.equal(FIELD_SELECTORS.reasonForVisit[0], "#patient-reason");
});

test("default Gemini models & bulk pacing defaults match specification", () => {
  assert.equal(DEFAULT_GEMINI_MODEL, "gemini-3.5-flash-lite");
  assert.equal(DEFAULT_MEDICATION_MODEL, "gemini-3.5-flash-lite");
  assert.equal(DEFAULT_FALLBACK_MODEL, "gemini-3.6-flash");
  assert.equal(DEFAULT_BULK_MODEL, "gemini-3.5-flash-lite");
  assert.equal(DEFAULT_RESCAN_MODEL, "gemini-3.6-flash");
  assert.equal(DEFAULT_PAGE_DELAY_SECONDS, 7);
  assert.equal(DEFAULT_MAX_PAGES_PER_RUN, 40);
  assert.equal(
    buildGeminiEndpoint(""),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
  );
  assert.equal(
    buildGeminiEndpoint("gemini-3.6-flash"),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent"
  );
});

test("buildGeminiPayload creates inline_data + prompt with JSON generationConfig and strips data: prefix", () => {
  const pdfPayload = buildGeminiPayload({
    mediaType: "application/pdf",
    base64Data: "data:application/pdf;base64,JVBERi0xLjQK"
  });

  const parts = pdfPayload.contents[0].parts;
  assert.equal(parts.length, 2);
  const inlinePart = parts[0];
  assert.ok("inline_data" in inlinePart && inlinePart.inline_data);
  assert.equal(inlinePart.inline_data.mime_type, "application/pdf");
  assert.equal(inlinePart.inline_data.data, "JVBERi0xLjQK");
  assert.equal(pdfPayload.generationConfig.responseMimeType, "application/json");
  assert.equal(pdfPayload.generationConfig.temperature, 0);

  const jpgPayload = buildGeminiPayload({
    mediaType: "image/jpg",
    base64Data: "iVBORw0KGgo="
  });
  const jpgInline = jpgPayload.contents[0].parts[0];
  assert.ok("inline_data" in jpgInline && jpgInline.inline_data);
  assert.equal(jpgInline.inline_data.mime_type, "image/jpeg");

  assert.throws(
    () => buildGeminiPayload({ mediaType: "text/plain", base64Data: "abc" }),
    /Unsupported file format/i
  );
});

test("buildMedicationPayload attaches responseSchema, responseMimeType JSON, and temperature 0", () => {
  const payload = buildMedicationPayload({
    mediaType: "image/jpeg",
    base64Data: "data:image/jpeg;base64,/9j/4AAQSkZJRg=="
  });

  const parts = payload.contents[0].parts;
  assert.equal(parts.length, 2);
  const inlinePart = parts[0];
  assert.ok("inline_data" in inlinePart && inlinePart.inline_data);
  assert.equal(inlinePart.inline_data.mime_type, "image/jpeg");
  assert.equal(inlinePart.inline_data.data, "/9j/4AAQSkZJRg==");

  assert.equal(payload.generationConfig.temperature, 0);
  assert.equal(payload.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(payload.generationConfig.responseSchema, MEDICATION_RESPONSE_SCHEMA);
});

test("buildIvInfusionPayload attaches IV_INFUSION_RESPONSE_SCHEMA with formTitle and temperature 0", () => {
  const payload = buildIvInfusionPayload("data:image/jpeg;base64,/9j/4AAQSkZJRg==", "image/jpeg");
  const parts = payload.contents[0].parts;
  assert.equal(parts.length, 2);
  const inlinePart = parts[0];
  assert.ok("inline_data" in inlinePart && inlinePart.inline_data);
  assert.equal(inlinePart.inline_data.mime_type, "image/jpeg");
  assert.equal(inlinePart.inline_data.data, "/9j/4AAQSkZJRg==");
  assert.equal(payload.generationConfig.temperature, 0);
  assert.equal(payload.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(payload.generationConfig.responseSchema, IV_INFUSION_RESPONSE_SCHEMA);
  assert.ok("formTitle" in IV_INFUSION_RESPONSE_SCHEMA.properties);
});

test("mapGeminiHttpError returns clear messages for 400, 403, 404, 429, and 5xx", () => {
  assert.match(mapGeminiHttpError(400, "gemini-3.5-flash-lite"), /400/);
  assert.match(mapGeminiHttpError(403, "gemini-3.5-flash-lite"), /Invalid Gemini API key|403/i);
  assert.match(mapGeminiHttpError(404, "gemini-typo-model"), /gemini-typo-model.*404/);
  assert.match(mapGeminiHttpError(429, "gemini-3.5-flash-lite"), /rate limit.*429/i);
  assert.match(mapGeminiHttpError(503, "gemini-3.5-flash-lite"), /HTTP 503/);
});

test("isDailyQuotaError detects PerDay messages and >120s retryDelay only on HTTP 429", () => {
  assert.equal(isDailyQuotaError(429, "GenerateRequestsPerDayPerProjectPerModel-FreeTier", 30), true);
  assert.equal(isDailyQuotaError(429, "Rate limit exceeded", 180), true);
  assert.equal(isDailyQuotaError(429, "Requests per minute exceeded", 45), false);
  assert.equal(isDailyQuotaError(503, "PerDay", 300), false);
});

test("parseExtractionJson strips markdown fences and normalizes null/confidence fields", () => {
  const fenced = [
    "```json",
    JSON.stringify({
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
      notes: "Ambiguous DOB"
    }),
    "```"
  ].join("\n");

  const result = parseExtractionJson(fenced);
  assert.equal(result.name, "Daniel Hughes");
  assert.equal(result.dateOfBirth, "04/12/1985");
  assert.equal(result.dateOfBirthISO, null);
  assert.equal(result.allergies, "penicillin");
  assert.equal(result.currentMedications, "Lisinopril 10mg daily");
  assert.equal(result.reasonForVisit, "persistent cough 2 weeks");
  assert.equal(result.confidence.dateOfBirth, "medium");
  assert.equal(result.notes, "Ambiguous DOB");
});

test("parseExtractionJson rejects malformed JSON cleanly", () => {
  assert.throws(() => parseExtractionJson("not json at all"), /valid JSON/i);
  assert.throws(() => parseExtractionJson("{bad: json}"), /parse structured JSON/i);
});

test("parseMedicationJson preserves exact numbers, normalizes unclear/low rows, and handles empty list", () => {
  const raw = JSON.stringify({
    patientName: { text: "Margaret O'Connor", status: "clear" },
    listDate: { text: "10/08/26", status: "unclear" },
    medications: [
      {
        lineNumber: 1,
        rawText: "Metoprolol 25mg 1/2 tab twice a day",
        medication: "Metoprolol",
        strength: "25 mg",
        instructions: "1/2 tab twice a day",
        frequencyInterpreted: "twice daily",
        notes: "Arrow next to dose",
        confidence: "medium",
        status: "clear"
      },
      {
        lineNumber: 2,
        rawText: "Furosemid ??? 2 twice a day",
        medication: "Furosemide",
        strength: null,
        instructions: "2 twice a day",
        frequencyInterpreted: "twice daily",
        notes: "Strength smudged",
        confidence: "invalid-value",
        status: "invalid-status"
      }
    ],
    overallNotes: "Ruled paper, slanted photo"
  });

  const parsed = parseMedicationJson(raw);
  assert.equal(parsed.patientName.text, "Margaret O'Connor");
  assert.equal(parsed.patientName.status, "clear");
  assert.equal(parsed.listDate.status, "unclear");
  assert.equal(parsed.medications.length, 2);
  assert.equal(parsed.medications[0].instructions, "1/2 tab twice a day");
  assert.equal(parsed.medications[1].confidence, "low");
  assert.equal(parsed.medications[1].status, "unclear");
  assert.equal(parsed.medications[1].strength, null);

  const empty = parseMedicationJson(
    JSON.stringify({
      patientName: { text: null, status: "unclear" },
      listDate: { text: null, status: "unclear" },
      medications: [],
      overallNotes: null
    })
  );
  assert.equal(empty.medications.length, 0);
});

test("parseIvInfusionJson preserves formTitle, defaults missing circleCertainty to uncertain, and supports non-form pages", () => {
  const parsed = parseIvInfusionJson(
    JSON.stringify({
      isIvInfusionForm: true,
      formTitle: "MVI INFUSION",
      header: {
        approved: "Yes",
        accountNumber: "ACC-200",
        patientName: "Sandra Kim",
        dob: "02/03/1978",
        dateOfService: "04/14/2026"
      },
      vitals: {
        bp: "118/72",
        pulse: "70",
        temp: "98.2",
        spo2: "99%",
        respirations: "14",
        weight: "136 lb",
        pain: "0"
      },
      unclearFields: ["temp"],
      marginNotes: "Top note",
      notes: "Tolerated well",
      pageNotes: null,
      rows: [
        {
          rowNumber: 1,
          startTime: "10:00",
          medication: "Saline",
          dose: "10mL",
          route: "IVP",
          waste: null,
          comments: null,
          stopTime: "10:02",
          rowSource: "circled",
          // circleCertainty intentionally omitted -> must default to "uncertain"
          unclearFields: ["stopTime"],
          rowNotes: "Faint circle"
        }
      ]
    })
  );

  assert.equal(parsed.isIvInfusionForm, true);
  assert.equal(parsed.formTitle, "MVI INFUSION");
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].circleCertainty, "uncertain");
  assert.deepEqual(parsed.rows[0].unclearFields, ["stopTime"]);

  const nonForm = parseIvInfusionJson(
    JSON.stringify({
      isIvInfusionForm: false,
      formTitle: null,
      header: {},
      vitals: {},
      rows: [],
      pageNotes: "Cover sheet"
    })
  );
  assert.equal(nonForm.isIvInfusionForm, false);
  assert.equal(nonForm.formTitle, null);
  assert.equal(nonForm.rows.length, 0);
});

test("extractIvInfusionPage handles 429 retry, 503 retry, rescanModel selection, and immediate PerDay daily quota stop", async () => {
  const originalFetch = globalThis.fetch;
  const originalChrome = (globalThis as Record<string, unknown>).chrome;
  const calledUrls: string[] = [];

  (globalThis as Record<string, unknown>).chrome = {
    storage: {
      local: {
        get: async () => ({
          geminiApiKey: "AIza-test-key",
          bulkModel: "gemini-3.5-flash-lite",
          rescanModel: "gemini-3.6-flash",
          phiConsentAccepted: true
        })
      }
    }
  };

  const validPageJson = JSON.stringify({
    isIvInfusionForm: true,
    formTitle: "IV INFUSION",
    header: {
      approved: "Yes",
      accountNumber: "A1",
      patientName: "Robert Alvarez",
      dob: "09/18/1961",
      dateOfService: "04/14/2026"
    },
    vitals: { bp: "120/80" },
    unclearFields: [],
    rows: []
  });

  try {
    // 1. Per-minute 429 retries ONCE with bulkModel
    calledUrls.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      calledUrls.push(String(input));
      if (calledUrls.length === 1) {
        return new Response(JSON.stringify({ error: { message: "Requests per minute exceeded" } }), {
          status: 429,
          headers: { "Content-Type": "application/json" }
        });
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: validPageJson }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const okResult = await extractIvInfusionPage("base64img", 1, {
      retry429Ms: 0,
      retry503Ms: 0
    });
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].includes("gemini-3.5-flash-lite:generateContent"));
    assert.equal(okResult.formTitle, "IV INFUSION");

    // 2. Daily quota 429 (PerDay) stops immediately WITHOUT retry and throws DAILY_QUOTA_EXCEEDED
    calledUrls.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      calledUrls.push(String(input));
      return new Response(
        JSON.stringify({
          error: { message: "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel" }
        }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    await assert.rejects(
      () => extractIvInfusionPage("base64img", 2, { retry429Ms: 0, retry503Ms: 0 }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal((err as { code?: string }).code, "DAILY_QUOTA_EXCEEDED");
        assert.match(err.message, /Daily free limit reached/);
        return true;
      }
    );
    assert.equal(calledUrls.length, 1);

    // 3. useRescanModel uses rescanModel (gemini-3.6-flash) and retries 503 once
    calledUrls.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      calledUrls.push(String(input));
      if (calledUrls.length === 1) {
        return new Response(JSON.stringify({ error: { message: "Service unavailable" } }), {
          status: 503,
          headers: { "Content-Type": "application/json" }
        });
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: validPageJson }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const rescanRes = await extractIvInfusionPage("base64img", 3, {
      useRescanModel: true,
      retry429Ms: 0,
      retry503Ms: 0
    });
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].includes("gemini-3.6-flash:generateContent"));
    assert.equal(rescanRes.pageNumber, 3);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalChrome === undefined) {
      delete (globalThis as Record<string, unknown>).chrome;
    } else {
      (globalThis as Record<string, unknown>).chrome = originalChrome;
    }
  }
});

test("extractMedicationList retries ONCE with fallbackModel (gemini-3.6-flash) on HTTP 429/503 and never retries 400", async () => {
  const originalFetch = globalThis.fetch;
  const originalChrome = (globalThis as Record<string, unknown>).chrome;

  const calledUrls: string[] = [];

  (globalThis as Record<string, unknown>).chrome = {
    storage: {
      local: {
        get: async () => ({
          geminiApiKey: "AIza-test-key",
          geminiModel: "gemini-3.5-flash-lite",
          medicationModel: "gemini-3.5-flash-lite",
          fallbackModel: "gemini-3.6-flash"
        })
      }
    }
  };

  try {
    calledUrls.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calledUrls.push(url);
      if (calledUrls.length === 1) {
        return new Response(JSON.stringify({ error: { message: "quota" } }), {
          status: 429,
          headers: { "Content-Type": "application/json" }
        });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      patientName: { text: "Jane Doe", status: "clear" },
                      listDate: { text: "04/10/2026", status: "clear" },
                      medications: [
                        {
                          lineNumber: 1,
                          rawText: "Lisinopril 10mg daily",
                          medication: "Lisinopril",
                          strength: "10 mg",
                          instructions: "daily",
                          frequencyInterpreted: "once daily",
                          notes: null,
                          confidence: "high",
                          status: "clear"
                        }
                      ],
                      overallNotes: null
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const medResult = await extractMedicationList({
      mediaType: "image/jpeg",
      base64Data: "iVBORw0KGgo="
    });
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].includes("gemini-3.5-flash-lite:generateContent"));
    assert.ok(calledUrls[1].includes("gemini-3.6-flash:generateContent"));
    assert.equal(medResult.medications[0].medication, "Lisinopril");

    calledUrls.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      calledUrls.push(String(input));
      return new Response(JSON.stringify({ error: { message: "busy" } }), {
        status: 503,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;

    await assert.rejects(
      () => extractMedicationList({ mediaType: "image/png", base64Data: "iVBORw0KGgo=" }),
      /503/
    );
    assert.equal(calledUrls.length, 2);

    calledUrls.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      calledUrls.push(String(input));
      return new Response(JSON.stringify({ error: { message: "bad image" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;

    await assert.rejects(
      () => extractPatientData({ mediaType: "application/pdf", base64Data: "JVBERi0xLjQK" }),
      /400/
    );
    assert.equal(calledUrls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalChrome === undefined) {
      delete (globalThis as Record<string, unknown>).chrome;
    } else {
      (globalThis as Record<string, unknown>).chrome = originalChrome;
    }
  }
});

test("docx-builder generates valid landscape Medication List .docx ZIP with unclear highlighting", () => {
  assert.equal(
    escapeXml(`A & B <1/2> "quoted" 'single'`),
    "A &amp; B &lt;1/2&gt; &quot;quoted&quot; &apos;single&apos;"
  );

  const docData = {
    patientName: { text: "Margaret O'Connor & Son", status: "clear" },
    listDate: { text: "10/08/26", status: "unclear" },
    generatedOn: "2026-04-12 09:30",
    sourceFileName: "handwritten-med-list.jpg",
    medications: [
      {
        lineNumber: 1,
        medication: "Lisinopril",
        strength: "10 mg",
        instructions: "1/2 tab daily",
        frequencyInterpreted: "once daily",
        notes: "Check <BP>",
        confidence: "high",
        status: "clear"
      },
      {
        lineNumber: 2,
        medication: "Furosemide",
        strength: "",
        instructions: "prn",
        frequencyInterpreted: "as needed",
        notes: "Smudged strength",
        confidence: "low",
        status: "unclear"
      }
    ],
    overallNotes: "Verify blurred dose"
  };

  const docXml = buildMedicationDocumentXml(docData);
  assert.ok(docXml.includes('w:orient="landscape"'));
  assert.ok(docXml.includes('w:w="15840" w:h="12240"'));
  assert.ok(docXml.includes("Current Medication List"));
  assert.ok(docXml.includes("Margaret O&apos;Connor &amp; Son"));
  assert.ok(docXml.includes("Check &lt;BP&gt;"));
  assert.ok(docXml.includes('w:fill="FEF3C7"'));
  assert.ok(docXml.includes("[UNCLEAR] Furosemide"));
  assert.ok(
    docXml.includes(
      "Prepared with AI assistance from a handwritten list. Verify against the original before clinical use."
    )
  );
  assert.ok(docXml.includes("Reviewed by: ____________  Date: ________"));

  const bytes = buildMedicationDocxBytes(docData);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const decoded = new TextDecoder().decode(bytes);
  assert.ok(decoded.includes("[Content_Types].xml"));
  assert.ok(decoded.includes("_rels/.rels"));
  assert.ok(decoded.includes("word/document.xml"));
  assert.ok(decoded.includes("word/_rels/document.xml.rels"));
  assert.ok(decoded.includes("word/styles.xml"));
});

test("docx-builder generates portrait bulk Infusion .docx with 1 patient/page, per-page formTitle, adaptive font sizes, and markers", () => {
  const manyRows = Array.from({ length: 19 }, (_, idx) => ({
    rowNumber: idx + 1,
    startTime: "09:00",
    medication: `Med ${idx + 1}`,
    dose: "10mg",
    route: "IVP",
    waste: "0",
    comments: "",
    stopTime: "09:05",
    rowSource: "circled",
    circleCertainty: "clear",
    unclearFields: []
  }));

  const docData = {
    dateOfService: "04/14/2026",
    patients: [
      {
        formTitle: "IV INFUSION",
        header: {
          approved: "Yes",
          accountNumber: "ACC-101",
          patientName: "Robert Alvarez",
          dob: "09/18/1961",
          dateOfService: "04/14/2026"
        },
        vitals: { bp: "120/78", pulse: "72", temp: "98.4", spo2: "99%", respirations: "16", weight: "180", pain: "0" },
        unclearFields: [],
        notes: "Tolerated well",
        marginNotes: "Right AC PIV",
        rows: [
          {
            rowNumber: 1,
            startTime: "09:10",
            medication: "Saline",
            dose: "10mL",
            route: "IVP",
            waste: "",
            comments: "Flush",
            stopTime: "09:12",
            rowSource: "circled",
            circleCertainty: "uncertain",
            unclearFields: ["stopTime"]
          }
        ]
      },
      {
        formTitle: "MVI INFUSION",
        header: {
          approved: "Yes",
          accountNumber: "ACC-102",
          patientName: "Sandra Kim",
          dob: "02/03/1978",
          dateOfService: "04/13/2026"
        },
        vitals: { bp: "116/72", pulse: "68", temp: "98.1", spo2: "99%", respirations: "14", weight: "136", pain: "0" },
        unclearFields: ["temp"],
        notes: "",
        marginNotes: "",
        rows: []
      },
      {
        formTitle: null,
        header: {
          approved: "Yes",
          accountNumber: "ACC-103",
          patientName: "Heavy Chart",
          dob: "01/01/1970",
          dateOfService: "04/14/2026"
        },
        vitals: {},
        unclearFields: [],
        notes: "",
        marginNotes: "",
        rows: manyRows
      }
    ]
  };

  const xml = buildIvInfusionDocumentXml(docData);
  // US Letter portrait
  assert.ok(xml.includes('w:w="12240" w:h="15840" w:orient="portrait"'));
  // Exactly N - 1 = 2 page breaks for 3 patients
  const pageBreakCount = (xml.match(/<w:br w:type="page"\/>/g) || []).length;
  assert.equal(pageBreakCount, 2);
  // Per-patient headings & fallback title
  assert.ok(xml.includes(">IV INFUSION<"));
  assert.ok(xml.includes(">MVI INFUSION<"));
  assert.ok(xml.includes(">[?] INFUSION RECORD<"));
  // Uncertain circle row shading FFEDD5 + (check circle) in Start time
  assert.ok(xml.includes('w:fill="FFEDD5"'));
  assert.ok(xml.includes("09:10 (check circle)"));
  // Unclear cell yellow shading FEF3C7 + [?] prefix
  assert.ok(xml.includes('w:fill="FEF3C7"'));
  assert.ok(xml.includes("[?] 09:12"));
  assert.ok(xml.includes("[?] 98.1"));
  // 0-row patient message
  assert.ok(xml.includes("No medications marked as given"));
  // Adaptive 8pt (sz w:val="16") for >18 rows
  assert.ok(xml.includes('w:sz w:val="16"'));
  // Margin notes, legend, and clinical disclaimer footer
  assert.ok(xml.includes("Handwritten margin notes"));
  assert.ok(xml.includes("[?] unclear handwriting; orange row = circle not clearly visible, verify"));
  assert.ok(
    xml.includes(
      "Prepared with AI assistance from handwritten forms. Verify against the original before clinical use."
    )
  );

  const bytes = buildIvInfusionDocxBytes(docData);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
});

test("formatIvInfusionDocxFilename uses DateOfService without patient names", () => {
  assert.equal(
    formatIvInfusionDocxFilename("04/14/2026", 12),
    "Infusion_Records_04-14-2026_12patients.docx"
  );
  const fallback = formatIvInfusionDocxFilename("", 3);
  assert.match(fallback, /^Infusion_Records_\d{4}-\d{2}-\d{2}_3patients\.docx$/);
});

test("formatMedicationDocxFilename uses Medication_List_YYYY-MM-DD_HHMM.docx without patient name", () => {
  const filename = formatMedicationDocxFilename(new Date(2026, 3, 12, 9, 5));
  assert.equal(filename, "Medication_List_2026-04-12_0905.docx");
  assert.match(filename, /^Medication_List_\d{4}-\d{2}-\d{2}_\d{4}\.docx$/);
});

test("isAmbiguousDate detects day and month both <= 12 when unequal", () => {
  assert.equal(isAmbiguousDate("04/12/1985"), true);
  assert.equal(isAmbiguousDate("12/04/1985"), true);
  assert.equal(isAmbiguousDate("04/25/1985"), false);
  assert.equal(isAmbiguousDate("25/04/1985"), false);
  assert.equal(isAmbiguousDate("05/05/1990"), false);
  assert.equal(isAmbiguousDate("1985-04-12"), false);
});

test("resolveDateForField respects date input ISO and text input MM/DD/YYYY vs DD/MM/YYYY", () => {
  assert.equal(resolveDateForField("04/12/1985", null, "MM/DD/YYYY", true), "1985-04-12");
  assert.equal(resolveDateForField("04/12/1985", null, "DD/MM/YYYY", true), "1985-12-04");
  assert.equal(resolveDateForField("08/24/1972", "1972-08-24", "DD/MM/YYYY", true), "1972-08-24");
  assert.equal(resolveDateForField("08/24/1972", "1972-08-24", "MM/DD/YYYY", false), "08/24/1972");
  assert.equal(resolveDateForField("08/24/1972", "1972-08-24", "DD/MM/YYYY", false), "24/08/1972");
  assert.equal(resolveDateForField("04/12/1985", null, "MM/DD/YYYY", false), "04/12/1985");
});

test("validateIntakeFile enforces 10 MB limit and validateInfusionFile enforces 50 MB limit", () => {
  assert.equal(validateIntakeFile({ name: "form.pdf", type: "application/pdf", size: 5000 }).ok, true);
  assert.equal(validateIntakeFile({ name: "scan.JPG", type: "image/jpeg", size: 5000 }).ok, true);
  assert.equal(validateIntakeFile({ name: "notes.txt", type: "text/plain", size: 120 }).ok, false);
  assert.equal(validateIntakeFile({ name: "huge.pdf", type: "application/pdf", size: 15 * 1024 * 1024 }).ok, false);

  assert.equal(validateInfusionFile({ name: "batch.pdf", type: "application/pdf", size: 35 * 1024 * 1024 }).ok, true);
  assert.equal(validateInfusionFile({ name: "too-big.pdf", type: "application/pdf", size: 55 * 1024 * 1024 }).ok, false);
});

test("matchSelectOptionValue matches case-insensitively by value or text", () => {
  const opts = [
    { value: "", text: "Select allergy" },
    { value: "nkda", text: "No Known Drug Allergies" },
    { value: "pcn", text: "Penicillin" },
    { value: "sulfa", text: "Sulfonamides" }
  ];
  assert.equal(matchSelectOptionValue(opts, "penicillin"), "pcn");
  assert.equal(matchSelectOptionValue(opts, "PCN"), "pcn");
  assert.equal(matchSelectOptionValue(opts, "latex"), null);
});

test("buildZipArchive produces valid PK header and contains filenames", () => {
  const zip = buildZipArchive([
    { path: "patient-intake-autofill/manifest.json", content: '{"manifest_version":3}' },
    { path: "patient-intake-autofill/offscreen.js", content: "console.log('ok')" }
  ]);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
  const text = new TextDecoder().decode(zip);
  assert.ok(text.includes("patient-intake-autofill/manifest.json"));
  assert.ok(text.includes("patient-intake-autofill/offscreen.js"));
});
