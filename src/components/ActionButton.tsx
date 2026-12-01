"use client";

import { useState, useTransition } from "react";
import type { ActionResult } from "@/app/actions";

/** One-click action (no form fields) that reports what happened. */
export function ActionButton({
  run,
  label,
  pendingLabel = "Working…",
  className = "btn-secondary",
}: {
  run: () => Promise<ActionResult>;
  label: string;
  pendingLabel?: string;
  className?: string;
}) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<ActionResult | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={pending} className={className} onClick={() => start(async () => setRes(await run()))}>
        {pending ? pendingLabel : label}
      </button>
      {res && (
        <p role="status" className={`text-sm ${res.ok ? "text-emerald-700" : "text-red-700"}`}>
          {res.message}
        </p>
      )}
    </div>
  );
}
