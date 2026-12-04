"use client";

import { useState } from "react";

const DOCX_LINE = "        return json_(docx_(p.id, p.offset, p.len));";

function CopyBtn({ get, label }: { get: () => Promise<string>; label: string }) {
  const [s, setS] = useState<"idle" | "ok" | "err">("idle");
  return (
    <button
      type="button"
      className="btn-secondary-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(await get());
          setS("ok");
        } catch {
          setS("err");
        }
        setTimeout(() => setS("idle"), 1600);
      }}
    >
      {s === "ok" ? "✓ Copied" : s === "err" ? "Copy failed" : label}
    </button>
  );
}

/** Google refuses to export docs over 10 MB through the API call the old bridge used; the new docx_ function doesn't. */
export function BridgeUpdateHelp() {
  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 motion-safe:animate-[fade-in_180ms_ease-out]">
      <p className="font-medium">This doc is over Google&apos;s 10 MB export limit for the way your Drive bridge reads docs. A newer bridge reads it another way, with no such limit. Update two spots in the script (your TOKEN and ROOTS stay as they are):</p>
      <ol className="mt-2 list-decimal space-y-2 pl-5">
        <li>
          Open <a className="underline" href="https://script.google.com/home" target="_blank" rel="noreferrer">script.google.com</a> → your Drive bridge project. Find <code className="rounded bg-white/70 px-1">function docx_(id)</code> and select the whole function, from its comment line down to its closing <code className="rounded bg-white/70 px-1">{"}"}</code> (and <code className="rounded bg-white/70 px-1">function dropTemp_</code> right after it, if you have one). Paste the new code over it:{" "}
          <CopyBtn label="Copy new docx_ function" get={async () => { const r = await fetch("/api/bridge-script?part=docx"); if (!r.ok) throw new Error(); return r.text(); }} />
        </li>
        <li>
          Near the top, in <code className="rounded bg-white/70 px-1">case &apos;docx&apos;:</code>, replace the line <code className="rounded bg-white/70 px-1">return json_(docx_(p.id));</code> with:{" "}
          <CopyBtn label="Copy line" get={async () => DOCX_LINE.trim()} />
        </li>
        <li>Save (Ctrl+S), then <strong className="font-medium">Deploy → Manage deployments → ✎ Edit → Version: New version → Deploy</strong>. The URL stays the same.</li>
        <li>Import again. Big docs now come over in pieces, so it can take a minute.</li>
      </ol>
      <p className="mt-2 text-xs text-amber-800">Need it right now? In the doc, <strong className="font-medium">File → Download → Microsoft Word (.docx)</strong> and drop the file in the box above.</p>
    </div>
  );
}
