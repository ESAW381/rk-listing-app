import Link from "next/link";
import { requireMember } from "@/lib/session";
import { uploadStats, DOC_PLATFORM_LABELS, UPLOAD_TZ } from "@/lib/doc-uploads";
import { CheckDocsButton } from "@/components/CheckDocsButton";

export const dynamic = "force-dynamic";

const RANGES = [7, 30, 90] as const;
const label = (p: string) => DOC_PLATFORM_LABELS[p] ?? p;
const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: UPLOAD_TZ });

export default async function Uploads({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireMember();
  const sp = await searchParams;
  const days = RANGES.includes(Number(sp.days) as (typeof RANGES)[number]) ? Number(sp.days) : 30;
  const s = await uploadStats(days);
  const rangeTotals = Object.fromEntries(s.platforms.map((p) => [p, s.days.reduce((a, d) => a + (d.counts[p] ?? 0), 0)]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-[1.7rem] font-semibold">Uploads</h1>
          <p className="text-sm text-zinc-600">
            Counted from the batch docs: the line under each SKU, like <span className="whitespace-nowrap font-medium text-zinc-800">Chairish (S), Website (S), 1stDibs (S)</span>, means that SKU is live there.
            Dates are when the app first saw the mark in the doc (US Eastern time).
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {s.docs.lastChecked ? `Docs last checked ${when(s.docs.lastChecked)} ET. ` : ""}Checked automatically every day after the shift (5:30 pm ET), and whenever someone imports or refreshes a batch.
          </p>
        </div>
        <CheckDocsButton linked={s.docs.linked} />
      </div>

      {s.docs.unlinkedBatches > 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {s.docs.unlinkedBatches} batch{s.docs.unlinkedBatches === 1 ? " was" : "es were"} imported from an uploaded file, so the app can&apos;t re-read {s.docs.unlinkedBatches === 1 ? "its doc" : "their docs"}.
          Open the batch, press <strong className="font-medium">Refresh data</strong> and paste the doc&apos;s Drive link once.
        </p>
      )}

      <section aria-label="Uploaded SKUs by platform" className="grid gap-3 sm:grid-cols-3">
        {s.platforms.length === 0 && <div className="card p-6 text-sm text-zinc-600 sm:col-span-3">No upload marks in the batch docs yet.</div>}
        {s.platforms.map((p) => (
          <div key={p} className="card p-4">
            <div className="text-sm text-zinc-600">{label(p)}</div>
            <div className="mt-1 text-3xl font-semibold tabular-nums">{s.totals[p] ?? 0}</div>
            <div className="mt-1 text-xs text-zinc-500">
              SKUs uploaded · <span className={s.recent[p] ? "font-medium text-emerald-700" : ""}>+{s.recent[p] ?? 0} in the last 7 days</span>
            </div>
          </div>
        ))}
      </section>

      <section className="card overflow-hidden" aria-labelledby="by-day">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
          <h2 id="by-day" className="font-semibold">New uploads by day</h2>
          <nav className="inline-flex rounded-md bg-zinc-100 p-0.5 text-sm" aria-label="Range">
            {RANGES.map((r) => (
              <Link key={r} href={`/uploads?days=${r}`} aria-current={r === days ? "page" : undefined}
                className={`rounded px-3 py-1 transition-colors duration-150 ${r === days ? "bg-white font-medium text-zinc-900 shadow-sm" : "text-zinc-600 hover:text-zinc-900"}`}>
                {r} days
              </Link>
            ))}
          </nav>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Date (ET)</th>
                {s.platforms.map((p) => <th key={p} className="px-4 py-2 text-right font-medium">{label(p)}</th>)}
                <th className="px-4 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {s.days.length === 0 && (
                <tr><td colSpan={s.platforms.length + 2} className="px-4 py-6 text-center text-zinc-500">No new upload marks in the last {days} days.</td></tr>
              )}
              {s.days.map((d) => (
                <tr key={d.day}>
                  <td className="px-4 py-2">{dayLabel(d.day)}</td>
                  {s.platforms.map((p) => <td key={p} className="px-4 py-2 text-right tabular-nums">{d.counts[p] ?? <span className="text-zinc-300">0</span>}</td>)}
                  <td className="px-4 py-2 text-right font-medium tabular-nums">{d.total}</td>
                </tr>
              ))}
              {Object.values(s.before).some(Boolean) && (
                <tr className="text-zinc-500">
                  <td className="px-4 py-2">Before tracking began{s.trackingSince ? ` (${new Date(s.trackingSince).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: UPLOAD_TZ })})` : ""}</td>
                  {s.platforms.map((p) => <td key={p} className="px-4 py-2 text-right tabular-nums">{s.before[p] ?? 0}</td>)}
                  <td className="px-4 py-2 text-right tabular-nums">{Object.values(s.before).reduce((a, b) => a + b, 0)}</td>
                </tr>
              )}
            </tbody>
            {s.days.length > 0 && (
              <tfoot className="border-t border-zinc-200 bg-zinc-50 font-medium">
                <tr>
                  <td className="px-4 py-2">Last {days} days</td>
                  {s.platforms.map((p) => <td key={p} className="px-4 py-2 text-right tabular-nums">{rangeTotals[p]}</td>)}
                  <td className="px-4 py-2 text-right tabular-nums">{Object.values(rangeTotals).reduce((a, b) => a + b, 0)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
