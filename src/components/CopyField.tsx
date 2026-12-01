"use client";

import { useState, useTransition } from "react";
import type { PackField } from "@/lib/listing/builders";
import type { Platform } from "@/config/business";
import { saveFieldAction } from "@/app/actions";

/** One listing field: copy in one click, or edit and save an override for this SKU+platform. */
export function CopyField({ field, sku, platform, edited }: { field: PackField; sku: string; platform: Platform; edited: boolean }) {
  const [value, setValue] = useState(field.value);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const empty = !field.value.trim();

  async function copy() {
    await navigator.clipboard.writeText(field.value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div className="grid grid-cols-1 gap-1 border-b border-zinc-100 py-3 last:border-0 sm:grid-cols-[180px_1fr_auto] sm:gap-4">
      <div className="text-sm text-zinc-600">
        {field.label}
        {edited && <span className="ml-1.5 rounded bg-indigo-50 px-1 text-[11px] text-indigo-700">edited</span>}
        {field.hint && <p className="mt-0.5 text-xs text-zinc-400">{field.hint}</p>}
      </div>
      <div className="min-w-0">
        {editing ? (
          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            rows={field.multiline ? 12 : 2}
            className="w-full rounded-md border border-zinc-300 bg-white p-2 text-sm"
            aria-label={`Edit ${field.label}`}
          />
        ) : (
          <div className={`text-sm ${field.multiline ? "max-h-64 overflow-y-auto whitespace-pre-wrap" : "break-words"} ${empty ? "italic text-zinc-400" : ""}`}>
            {empty ? "empty" : field.value}
          </div>
        )}
        {msg && <p role="status" className="mt-1 text-xs text-emerald-700">{msg}</p>}
      </div>
      <div className="flex items-start gap-1.5">
        {editing ? (
          <>
            <button
              className="btn-primary-sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await saveFieldAction(sku, platform, field.key, value);
                  setMsg(r.message);
                  setEditing(false);
                })
              }
            >
              Save
            </button>
            <button className="btn-ghost-sm" onClick={() => { setValue(field.value); setEditing(false); }}>Cancel</button>
          </>
        ) : (
          <>
            <button className="btn-secondary-sm w-16" onClick={copy} disabled={empty} aria-label={`Copy ${field.label}`}>
              {copied ? "Copied" : "Copy"}
            </button>
            <button className="btn-ghost-sm" onClick={() => setEditing(true)}>Edit</button>
            {edited && (
              <button
                className="btn-ghost-sm"
                disabled={pending}
                onClick={() => start(async () => setMsg((await saveFieldAction(sku, platform, field.key, null)).message))}
              >
                Reset
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
