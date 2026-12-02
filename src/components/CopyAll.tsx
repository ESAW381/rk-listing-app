"use client";

import { useState } from "react";

/** Copies every non-empty field as "Label: value" blocks, for pasting into a notes app or chat with the VA. */
export function CopyAll({ fields, platform }: { fields: { label: string; value: string }[]; platform: string }) {
  const [done, setDone] = useState(false);
  const text = fields
    .filter((f) => f.value.trim())
    .map((f) => (f.value.includes("\n") ? `${f.label}:\n${f.value}` : `${f.label}: ${f.value}`))
    .join("\n\n");

  return (
    <button
      type="button"
      className="btn-secondary-sm min-w-[8.5rem]"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
      aria-live="polite"
    >
      {done ? <span className="text-emerald-700">✓ Copied {platform} pack</span> : "Copy all fields"}
    </button>
  );
}
