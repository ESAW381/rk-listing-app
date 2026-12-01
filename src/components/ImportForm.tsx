"use client";

import { useActionState, useState } from "react";
import { importDocAction } from "@/app/actions";

const MAX_MB = 95; // server limit is 100 MB (see next.config.ts)

export function ImportForm() {
  const [state, action, pending] = useActionState(importDocAction, null);
  const [tooBig, setTooBig] = useState<string | null>(null);
  return (
    <form action={action} className="mt-4 space-y-3">
      <label className="block text-sm">
        <span className="text-zinc-700">Drive link to the batch doc</span>
        <input name="link" type="url" placeholder="https://docs.google.com/document/d/…" className="input mt-1 w-full" />
      </label>
      <div className="text-xs text-zinc-500">or upload the .docx</div>
      <input
        name="doc"
        type="file"
        accept=".docx"
        onChange={(e) => {
          const f = e.target.files?.[0];
          setTooBig(f && f.size > MAX_MB * 1024 * 1024 ? `This file is ${(f.size / 1048576).toFixed(0)} MB, over the ${MAX_MB} MB limit. Use the Drive link instead.` : null);
        }}
        className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-zinc-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-zinc-200"
      />
      {tooBig && <p role="alert" className="text-sm text-red-700">{tooBig}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending || !!tooBig} className="btn-primary">{pending ? "Importing… (large docs take a moment)" : "Import doc"}</button>
        {state && <p role="status" className={`text-sm ${state.ok ? "text-emerald-700" : "text-red-700"}`}>{state.message}</p>}
      </div>
    </form>
  );
}
