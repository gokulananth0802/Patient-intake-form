import React, { useState } from "react";
import { Check, Copy, FileCode2 } from "lucide-react";
import { EXTENSION_FILES } from "../utils/extensionBundle";

export function ExtensionSourceView() {
  const [activeFileName, setActiveFileName] = useState<string>(EXTENSION_FILES[0].name);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  const activeFile =
    EXTENSION_FILES.find((f) => f.name === activeFileName) || EXTENSION_FILES[0];
  const lineCount = activeFile.content.split("\n").length;
  const byteSize = new TextEncoder().encode(activeFile.content).length;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedFile(activeFile.name);
      setTimeout(() => setCopiedFile(null), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            Manifest V3 Chrome Extension Source
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            All {EXTENSION_FILES.length} plain ES module files are ready to load unpacked in{" "}
            <code className="font-mono text-slate-700">chrome://extensions</code> directly from the{" "}
            <code className="font-mono text-slate-700">extension/</code> directory.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums shrink-0">
          <span>{EXTENSION_FILES.length} files</span>
          <span aria-hidden="true">·</span>
          <span>Zero build step</span>
          <span aria-hidden="true">·</span>
          <span>Manifest V3</span>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-5 items-start">
        <nav
          aria-label="Extension source files"
          className="bg-white border border-slate-200 rounded-xl p-2 space-y-1"
        >
          {EXTENSION_FILES.map((file) => {
            const selected = file.name === activeFile.name;
            return (
              <button
                key={file.name}
                type="button"
                onClick={() => setActiveFileName(file.name)}
                aria-current={selected ? "page" : undefined}
                className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                  selected
                    ? "bg-teal-50 text-teal-900"
                    : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center gap-2">
                  <FileCode2
                    className={`w-3.5 h-3.5 shrink-0 ${
                      selected ? "text-teal-700" : "text-slate-400"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="font-mono text-xs font-medium truncate">
                    {file.name}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 pl-5.5 line-clamp-2">
                  {file.role}
                </p>
              </button>
            );
          })}
        </nav>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-mono text-xs font-semibold text-slate-900">
                extension/{activeFile.name}
              </h2>
              <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5 tabular-nums">
                <span>{activeFile.role}</span>
                <span aria-hidden="true">·</span>
                <span>{lineCount} lines</span>
                <span aria-hidden="true">·</span>
                <span>{(byteSize / 1024).toFixed(1)} KB</span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedFile === activeFile.name ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Copy File
                </>
              )}
            </button>
          </div>
          <pre className="p-4 text-xs leading-relaxed font-mono text-slate-800 bg-slate-50/40 whitespace-pre-wrap break-words max-h-[620px] overflow-y-auto">
            <code>{activeFile.content}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
