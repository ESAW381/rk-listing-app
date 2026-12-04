"use client";

import { useState } from "react";

/** Folder ID from a Drive folder link (or a bare ID). */
export function folderIdFrom(s: string): string | null {
  const t = s.trim();
  const m = t.match(/\/folders\/([\w-]{10,})/) || t.match(/[?&]id=([\w-]{10,})/) || t.match(/^([\w-]{15,})$/);
  return m ? m[1] : null;
}

/**
 * Shown when the Drive bridge refuses a batch doc: it only reads the folders listed in ROOTS in the bridge script.
 * Builds the exact line to add, so the fix is one paste and one redeploy. `hint` is the bridge's own message,
 * which (from bridge v2) names the doc's folder.
 */
export function DocFolderHelp({ hint }: { hint?: string }) {
  const fromBridge = hint?.match(/folder ID ([\w-]{10,})/)?.[1] ?? null;
  const folderName = hint?.match(/it is in "([^"]+)"/)?.[1] ?? null;
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const id = fromBridge ?? folderIdFrom(link);
  const line = id ? `  '${id}', // ${folderName ? folderName.replace(/[\r\n]/g, " ").slice(0, 60) : "batch docs"}` : "";

  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 motion-safe:animate-[fade-in_180ms_ease-out]">
      <p className="font-medium">The Drive bridge only reads folders you&apos;ve allowed, and this doc&apos;s folder isn&apos;t one of them yet.</p>
      <ol className="mt-2 list-decimal space-y-2 pl-5">
        {!fromBridge && (
          <li>
            In Google Drive, right-click the doc → <strong className="font-medium">File information → Show file location</strong> (or open the folder that holds your batch docs) and copy the folder&apos;s link from the address bar:
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/…"
              aria-label="Link to the folder that holds the batch docs"
              className="mt-1.5 block w-full rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900"
            />
            {link && !id && <span className="mt-1 block text-xs text-red-700">That isn&apos;t a folder link. It should contain /folders/.</span>}
          </li>
        )}
        <li>
          Open <a className="underline" href="https://script.google.com/home" target="_blank" rel="noreferrer">script.google.com</a> → your Drive bridge project. In the <code className="rounded bg-white/70 px-1">ROOTS</code> list, add this line under the photo folder&apos;s line:
          {id ? (
            <div className="mt-1.5 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1 font-mono text-xs text-zinc-900">{line}</code>
              <button type="button" className="btn-secondary-sm" onClick={async () => { await navigator.clipboard.writeText(line); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                {copied ? "✓ Copied" : "Copy"}
              </button>
            </div>
          ) : (
            <span className="mt-1 block text-xs text-amber-800">(paste the folder link above to get the line)</span>
          )}
        </li>
        <li>
          Save (Ctrl+S), then <strong className="font-medium">Deploy → Manage deployments → ✎ Edit → Version: New version → Deploy</strong>. The URL stays the same, so nothing changes in the app.
        </li>
        <li>Import again. Every doc in that folder (and its subfolders) works from now on, including Refresh data.</li>
      </ol>
      <p className="mt-2 text-xs text-amber-800">
        Need it right now? In the doc, <strong className="font-medium">File → Download → Microsoft Word (.docx)</strong> and drop the file in the box above. (Refresh data needs the Drive link, though.)
      </p>
    </div>
  );
}
