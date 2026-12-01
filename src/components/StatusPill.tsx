import type { GateResult } from "@/lib/listing/gate";

export const STATUS_META: Record<GateResult["status"], { label: string; short: string; cls: string; dot: string }> = {
  uploaded: { label: "Uploaded", short: "Uploaded", cls: "bg-indigo-50 text-indigo-800 ring-indigo-200", dot: "bg-indigo-500" },
  ready: { label: "Ready", short: "Ready", cls: "bg-emerald-50 text-emerald-800 ring-emerald-200", dot: "bg-emerald-500" },
  price_pending: { label: "Price: ask Josh", short: "Josh", cls: "bg-amber-50 text-amber-900 ring-amber-200", dot: "bg-amber-500" },
  waiting_photos: { label: "Waiting for photos", short: "No photos", cls: "bg-zinc-100 text-zinc-700 ring-zinc-200", dot: "bg-zinc-400" },
  blocked: { label: "Needs review", short: "Review", cls: "bg-red-50 text-red-800 ring-red-200", dot: "bg-red-500" },
};

export function StatusPill({ g, compact = false }: { g: GateResult; compact?: boolean }) {
  const m = STATUS_META[g.status];
  return (
    <span
      title={g.reasons.join("\n") || m.label}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${m.cls}`}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
      {compact ? <>{m.short}<span className="sr-only"> ({m.label})</span></> : m.label}
    </span>
  );
}

export function StatusLegend() {
  return (
    <div className="flex flex-wrap gap-2 text-xs text-zinc-600">
      {Object.entries(STATUS_META).map(([k, m]) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={`h-2 w-2 rounded-full ${m.dot}`} />
          {m.label}
        </span>
      ))}
    </div>
  );
}
