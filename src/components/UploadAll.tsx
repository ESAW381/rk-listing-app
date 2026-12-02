"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

type Job = {
  id: number;
  sku: string;
  platform: string;
  runner: "server" | "extension";
  status: "queued" | "running" | "needs_review" | "done" | "failed" | "cancelled";
  message: string | null;
  url: string | null;
  claimed_by: string | null;
};
type Skipped = { sku: string; platform: string; reason: string };

const LABEL: Record<string, string> = { "1stdibs": "1stDibs", chairish: "Chairish", etsy: "Etsy", amazon: "Amazon", wayfair: "Wayfair" };
const STATUS: Record<Job["status"], { text: string; cls: string }> = {
  queued: { text: "Queued", cls: "bg-zinc-100 text-zinc-700" },
  running: { text: "Uploading", cls: "bg-indigo-50 text-indigo-700" },
  needs_review: { text: "Filled, needs Publish", cls: "bg-amber-50 text-amber-800" },
  done: { text: "Done", cls: "bg-emerald-50 text-emerald-700" },
  failed: { text: "Failed", cls: "bg-red-50 text-red-700" },
  cancelled: { text: "Cancelled", cls: "bg-zinc-100 text-zinc-500" },
};
const ACTIVE = new Set(["queued", "running", "needs_review"]);

/**
 * "Upload all": queues every ready platform for the given SKUs, then shows live progress.
 * Etsy/Amazon jobs run from this page (one at a time, so keep it open); 1stDibs/Chairish jobs
 * are picked up by the Chrome extension in a VA's browser.
 */
export function UploadAll({ skus, scope }: { skus: string[]; scope: "sku" | "batch" }) {
  const router = useRouter();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [queuing, setQueuing] = useState(false);
  const [skipped, setSkipped] = useState<Skipped[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [runningNow, setRunningNow] = useState<string | null>(null);
  const runnerBusy = useRef(false);
  const doneSeen = useRef(new Set<number>());
  const loadedOnce = useRef(false);
  const key = skus.join(",");

  const load = useCallback(async () => {
    const r = await fetch(`/api/jobs?skus=${key}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
    if (!r?.ok) return [] as Job[];
    setJobs(r.jobs);
    // refresh the page's status pills when a job finishes (not on the first load)
    const doneNow = (r.jobs as Job[]).filter((j) => j.status === "done").map((j) => j.id);
    const isNew = doneNow.some((id) => !doneSeen.current.has(id));
    const first = !loadedOnce.current;
    doneNow.forEach((id) => doneSeen.current.add(id));
    loadedOnce.current = true;
    if (isNew && !first) router.refresh();
    return r.jobs as Job[];
  }, [key, router]);

  // run server jobs one after another while this page is open
  const runServerJobs = useCallback(async () => {
    if (runnerBusy.current) return;
    runnerBusy.current = true;
    try {
      for (let i = 0; i < 200; i++) {
        const list = await load();
        const next = list.find((j) => j.runner === "server" && j.status === "queued");
        if (!next) break;
        setRunningNow(`${LABEL[next.platform]} · SKU ${next.sku}`);
        const r = await fetch("/api/jobs/run", { method: "POST" }).then((x) => x.json()).catch(() => null);
        if (!r?.ok || !r.ran) break;
      }
    } finally {
      runnerBusy.current = false;
      setRunningNow(null);
      await load();
      router.refresh();
    }
  }, [load, router]);

  useEffect(() => {
    load();
  }, [load]);

  const active = jobs.some((j) => ACTIVE.has(j.status));
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [active, load]);

  // pick up queued server jobs (also after a reload)
  useEffect(() => {
    if (jobs.some((j) => j.runner === "server" && j.status === "queued")) runServerJobs();
  }, [jobs, runServerJobs]);

  // warn before closing while server uploads are still running from this tab
  useEffect(() => {
    if (!runningNow) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [runningNow]);

  async function queue() {
    setConfirming(false);
    setQueuing(true);
    setNote(null);
    const r = await fetch("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ skus }) })
      .then((x) => x.json())
      .catch(() => null);
    setQueuing(false);
    if (!r?.ok) return setNote(r?.message ?? "Couldn't queue the uploads.");
    setSkipped(r.skipped);
    setNote(r.queued ? `Queued ${r.queued} upload${r.queued > 1 ? "s" : ""}.` : "Nothing new to upload.");
    await load();
  }

  async function act(id: number, action: "cancel" | "retry") {
    await fetch(`/api/jobs/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    await load();
  }

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const j of jobs) c[j.status] = (c[j.status] ?? 0) + 1;
    return c;
  }, [jobs]);
  const shown = jobs.filter((j) => j.status !== "done" || scope === "sku");
  const total = jobs.filter((j) => j.status !== "cancelled").length;
  const finished = (counts.done ?? 0) + (counts.failed ?? 0);
  const waitingExt = jobs.filter((j) => j.runner === "extension" && j.status === "queued").length;
  const groupedSkips = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of skipped ?? []) m.set(`${LABEL[s.platform]}: ${s.reason}`, [...(m.get(`${LABEL[s.platform]}: ${s.reason}`) ?? []), s.sku]);
    return [...m.entries()];
  }, [skipped]);

  return (
    <section className="card p-4" aria-label="Upload all">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2 className="!text-base">Upload all</h2>
          <p className="text-xs text-zinc-500">
            {scope === "batch" ? `Every ready SKU in this batch` : "Every platform this SKU is ready for"}: Etsy and Amazon from the app, 1stDibs and Chairish through the Chrome extension.
          </p>
        </div>
        {!confirming ? (
          <button type="button" className="btn-primary" disabled={queuing} onClick={() => setConfirming(true)}>
            {queuing ? "Queuing…" : scope === "batch" ? `Upload all ready SKUs` : "Upload to all platforms"}
          </button>
        ) : (
          <div className="flex items-center gap-2 rounded-lg bg-zinc-50 px-3 py-2 text-sm ring-1 ring-zinc-200 motion-safe:animate-[rise-in_180ms_ease-out]">
            <span>Queue uploads for {scope === "batch" ? `${skus.length} SKUs` : `SKU ${skus[0]}`}? Only platforms marked Ready are sent.</span>
            <button type="button" className="btn-primary px-3 py-1 text-xs" autoFocus onClick={queue}>Yes, upload</button>
            <button type="button" className="btn-ghost-sm" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        )}
      </div>

      {note && <p role="status" className="mt-2 text-sm text-zinc-700">{note}</p>}
      {groupedSkips.length > 0 && (
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer text-zinc-600">{skipped!.length} skipped (not ready or not allowed)</summary>
          <ul className="mt-1 space-y-0.5 pl-4 text-xs text-zinc-600">
            {groupedSkips.map(([reason, list]) => (
              <li key={reason}>{reason} <span className="text-zinc-400">({list.length}: {list.slice(0, 8).join(", ")}{list.length > 8 ? "…" : ""})</span></li>
            ))}
          </ul>
        </details>
      )}

      {total > 0 && (
        <div className="mt-3 space-y-2">
          <div className="flex items-center gap-3 text-xs text-zinc-600">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={finished}>
              <div className="h-full bg-emerald-500 transition-[width] duration-300 ease-out" style={{ width: `${(finished / total) * 100}%` }} />
            </div>
            <span className="tabular-nums">{counts.done ?? 0} done · {counts.failed ?? 0} failed · {(counts.queued ?? 0) + (counts.running ?? 0)} to go{counts.needs_review ? ` · ${counts.needs_review} need Publish` : ""}</span>
          </div>
          {runningNow && <p className="text-xs text-indigo-700" aria-live="polite">Uploading {runningNow}… keep this tab open until Etsy and Amazon finish.</p>}
          {waitingExt > 0 && (
            <p className="text-xs text-amber-800">
              {waitingExt} 1stDibs/Chairish upload{waitingExt > 1 ? "s" : ""} waiting for the Chrome extension. Open the extension in a signed-in Chrome and press <strong className="font-medium">Run queue</strong>. <Link href="/settings#extension" className="underline">Set up the extension</Link>
            </p>
          )}
          {shown.length > 0 && (
            <ul className="divide-y divide-zinc-100 rounded-lg ring-1 ring-zinc-200">
              {shown.slice(0, 60).map((j) => (
                <li key={j.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
                  <Link href={`/skus/${j.sku}?p=${j.platform}`} className="w-14 font-medium text-indigo-700 hover:underline">{j.sku}</Link>
                  <span className="w-20 text-zinc-600">{LABEL[j.platform]}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[j.status].cls}`}>{STATUS[j.status].text}</span>
                  {j.claimed_by && j.status === "running" && <span className="text-xs text-zinc-500">by {j.claimed_by}</span>}
                  {j.message && <span className="min-w-0 flex-1 truncate text-xs text-zinc-500" title={j.message}>{j.message}</span>}
                  {j.url && <a href={j.url} target="_blank" rel="noreferrer" className="text-xs text-indigo-700 underline">Open</a>}
                  {(j.status === "failed" || j.status === "cancelled") && <button type="button" className="btn-ghost-sm" onClick={() => act(j.id, "retry")}>Retry</button>}
                  {(j.status === "queued" || j.status === "failed" || j.status === "needs_review") && <button type="button" className="btn-ghost-sm" onClick={() => act(j.id, "cancel")}>Cancel</button>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
