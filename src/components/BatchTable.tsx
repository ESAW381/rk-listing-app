"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { GateResult } from "@/lib/listing/gate";
import { StatusPill } from "./StatusPill";

export type BatchRow = {
  sku: string;
  group: string | null;
  title: string;
  meta: string;
  price: string;
  priceNote: { text: string; ok: boolean } | null;
  photos: number | null;
  openFlags: number;
  priceWaiting: boolean;
  gates: Record<string, GateResult>;
};

type Filter = "all" | "ready" | "review" | "josh" | "photos" | "uploaded";
const FILTERS: { key: Filter; label: string; dot?: string }[] = [
  { key: "all", label: "All SKUs" },
  { key: "ready", label: "Ready to upload", dot: "bg-emerald-500" },
  { key: "review", label: "Needs review", dot: "bg-red-500" },
  { key: "josh", label: "Waiting for Josh", dot: "bg-amber-500" },
  { key: "photos", label: "Waiting for photos", dot: "bg-zinc-400" },
  { key: "uploaded", label: "Uploaded", dot: "bg-indigo-500" },
];

export function BatchTable({ rows, platforms }: { rows: BatchRow[]; platforms: { key: string; label: string }[] }) {
  const router = useRouter();
  const [status, setStatus] = useState<Filter>("all");
  const [platform, setPlatform] = useState<string>("all");
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // "Send to Chrome": one marketplace at a time, the selected SKUs (or every ready one)
  const extPlatforms = platforms.filter((p) => p.key === "1stdibs" || p.key === "chairish");
  const [sendTo, setSendTo] = useState(extPlatforms[0]?.key ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ ok: boolean; text: string; skipped: string[] } | null>(null);
  const [queuedHere, setQueuedHere] = useState<Set<string>>(new Set()); // "sku:platform" sent from this page

  // "/" jumps to search, Esc clears filters: fast for a team going through 40+ SKUs
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const typing = (e.target as HTMLElement)?.closest("input, textarea, select");
      if (e.key === "/" && !typing) {
        e.preventDefault();
        search.current?.focus();
      }
      if (e.key === "Escape") {
        setQ("");
        setStatus("all");
        search.current?.blur();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shownPlatforms = platform === "all" ? platforms : platforms.filter((p) => p.key === platform);

  // each filter is a question about the SKU; platform-dependent ones look at the shown platforms only
  const test = useMemo(() => {
    const any = (r: BatchRow, st: GateResult["status"]) => shownPlatforms.some((p) => r.gates[p.key].status === st);
    return {
      all: () => true,
      ready: (r: BatchRow) => any(r, "ready"),
      review: (r: BatchRow) => r.openFlags > 0,
      josh: (r: BatchRow) => r.priceWaiting,
      photos: (r: BatchRow) => r.photos === null,
      uploaded: (r: BatchRow) => any(r, "uploaded"),
    } satisfies Record<Filter, (r: BatchRow) => boolean>;
  }, [shownPlatforms]);

  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.key, rows.filter(test[f.key]).length])) as Record<Filter, number>,
    [rows, test],
  );
  const readyListings = rows.reduce((n, r) => n + shownPlatforms.filter((p) => r.gates[p.key].status === "ready").length, 0);

  const readyFor = (r: BatchRow) => r.gates[sendTo]?.status === "ready" && !queuedHere.has(`${r.sku}:${sendTo}`);
  const readyRows = rows.filter(readyFor);
  const chosenSkus = selected.size ? [...selected].filter((s) => rows.some((r) => r.sku === s && readyFor(r))) : readyRows.map((r) => r.sku);
  const toggle = (sku: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(sku)) n.delete(sku);
      else n.add(sku);
      return n;
    });

  async function sendToChrome() {
    if (!chosenSkus.length) return;
    setSending(true);
    setSent(null);
    const label = platforms.find((p) => p.key === sendTo)?.label ?? sendTo;
    try {
      const res = await fetch("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ skus: chosenSkus, platforms: [sendTo] }) });
      const j = await res.json().catch(() => ({ ok: false, message: `The app answered ${res.status}.` }));
      if (!j.ok) setSent({ ok: false, text: j.message ?? "Couldn't queue them.", skipped: [] });
      else {
        const skipped = (j.skipped ?? []).map((s: { sku: string; reason: string }) => `${s.sku}: ${s.reason}`);
        setSent({
          ok: j.queued > 0,
          text: j.queued
            ? `Queued ${j.queued} for ${label}. In Chrome, open the R&K extension and press Run queue: it opens them one by one and waits for your review.`
            : `Nothing new was queued for ${label}.`,
          skipped,
        });
        setQueuedHere((cur) => new Set([...cur, ...chosenSkus.map((s) => `${s}:${sendTo}`)]));
        setSelected(new Set());
        router.refresh();
      }
    } catch (e) {
      setSent({ ok: false, text: (e as Error).message, skipped: [] });
    } finally {
      setSending(false);
    }
  }

  const filtered = rows.filter((r) => {
    if (!test[status](r)) return false;
    if (q) {
      const t = q.toLowerCase();
      return r.sku.includes(t) || r.title.toLowerCase().includes(t) || r.meta.toLowerCase().includes(t);
    }
    return true;
  });

  return (
    <div className="space-y-4">
      {/* summary cards double as filters: the number on the card is the number of rows you get */}
      <div role="group" aria-label="Filter SKUs" className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {FILTERS.map((f) => {
          const on = status === f.key;
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={on}
              onClick={() => setStatus(on && f.key !== "all" ? "all" : f.key)}
              className={`card p-3.5 text-left transition-[border-color,box-shadow,background-color] duration-150 ${
                on ? "border-zinc-900 ring-1 ring-zinc-900" : "hover:border-zinc-300 hover:bg-zinc-50/60"
              } ${counts[f.key] === 0 && !on ? "opacity-60" : ""}`}
            >
              <div className="text-2xl font-semibold tabular-nums">{counts[f.key]}</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-600">
                {f.dot && <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${f.dot}`} />}
                {f.label}
              </div>
              {f.key === "ready" && readyListings > 0 && <div className="mt-0.5 text-[11px] text-zinc-400">{readyListings} listings</div>}
            </button>
          );
        })}
      </div>

      {/* per-platform progress: where is each marketplace up to? */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {platforms.map((p) => {
          const n = rows.length || 1;
          const up = rows.filter((r) => r.gates[p.key].status === "uploaded").length;
          const ready = rows.filter((r) => r.gates[p.key].status === "ready").length;
          const active = platform === p.key;
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => setPlatform(active ? "all" : p.key)}
              aria-pressed={active}
              className={`card p-3 text-left transition-[box-shadow,border-color] duration-150 hover:border-zinc-300 ${active ? "border-zinc-900 ring-1 ring-zinc-900" : ""}`}
            >
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-medium">{p.label}</span>
                <span className="tabular-nums text-xs text-zinc-500">{up}/{rows.length} live</span>
              </div>
              <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-zinc-100" aria-hidden>
                <div className="bg-indigo-500 transition-[width] duration-300 ease-out" style={{ width: `${(up / n) * 100}%` }} />
                <div className="bg-emerald-400 transition-[width] duration-300 ease-out" style={{ width: `${(ready / n) * 100}%` }} />
              </div>
              <div className="mt-1.5 text-xs text-zinc-500">{active ? "Showing only this platform" : `${ready} ready to upload`}</div>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <input
            ref={search}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search SKU, title, origin…"
            aria-label="Search SKUs"
            className="input w-64 py-1.5 pr-8"
          />
          <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-zinc-200 px-1 text-[11px] text-zinc-400">/</kbd>
        </div>
      </div>

      {extPlatforms.length > 0 && (
        <div className="card flex flex-wrap items-center gap-3 p-3">
          <span className="text-sm font-medium">Send to Chrome</span>
          <div role="radiogroup" aria-label="Marketplace" className="inline-flex rounded-md bg-zinc-100 p-0.5">
            {extPlatforms.map((p) => (
              <button
                key={p.key}
                type="button"
                role="radio"
                aria-checked={sendTo === p.key}
                onClick={() => { setSendTo(p.key); setSelected(new Set()); setSent(null); }}
                className={`rounded px-3 py-1 text-sm transition-colors duration-150 ${sendTo === p.key ? "bg-white font-medium text-zinc-900 shadow-sm" : "text-zinc-600 hover:text-zinc-900"}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-zinc-500">
            {selected.size
              ? `${chosenSkus.length} selected`
              : readyRows.length
                ? `Nothing ticked: all ${readyRows.length} ready will go. Tick rows to send only some.`
                : "No SKUs are ready for this marketplace."}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {selected.size > 0 && <button type="button" className="btn-ghost-sm" onClick={() => setSelected(new Set())}>Clear</button>}
            <button type="button" className="btn-primary" disabled={sending || !chosenSkus.length} onClick={sendToChrome}>
              {sending ? "Queuing…" : `Send ${chosenSkus.length || ""} to ${platforms.find((p) => p.key === sendTo)?.label}`.replace("  ", " ")}
            </button>
          </div>
          {sent && (
            <div className={`w-full rounded-md p-2.5 text-sm animate-[fade-in_150ms_ease-out] ${sent.ok ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`} role="status">
              {sent.text}
              {sent.skipped.length > 0 && (
                <details className="mt-1 text-xs">
                  <summary className="cursor-pointer">{sent.skipped.length} not queued</summary>
                  <ul className="mt-1 space-y-0.5">{sent.skipped.slice(0, 30).map((s) => <li key={s}>{s}</li>)}</ul>
                </details>
              )}
            </div>
          )}
        </div>
      )}

      <p className="text-xs text-zinc-500" role="status">
        Showing {filtered.length} of {rows.length} SKUs
        {status !== "all" && <> · {FILTERS.find((f) => f.key === status)?.label.toLowerCase()}</>}
        {platform !== "all" && <> · {platforms.find((p) => p.key === platform)?.label} only</>}
        {(status !== "all" || q || platform !== "all") && (
          <button type="button" className="ml-2 text-indigo-700 hover:underline" onClick={() => { setStatus("all"); setQ(""); setPlatform("all"); }}>
            Clear filters
          </button>
        )}
      </p>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-zinc-200 text-left text-xs text-zinc-500">
            <tr>
              {extPlatforms.length > 0 && (
                <th className="w-8 py-2 pl-4">
                  <input
                    type="checkbox"
                    aria-label={`Select every SKU shown that is ready for ${platforms.find((p) => p.key === sendTo)?.label}`}
                    checked={filtered.some(readyFor) && filtered.filter(readyFor).every((r) => selected.has(r.sku))}
                    onChange={(e) => setSelected(e.target.checked ? new Set([...selected, ...filtered.filter(readyFor).map((r) => r.sku)]) : new Set())}
                    className="h-4 w-4 accent-indigo-700"
                  />
                </th>
              )}
              <th className="px-4 py-2 font-medium">SKU</th>
              <th className="px-4 py-2 font-medium">Rug</th>
              <th className="px-4 py-2 text-right font-medium">Price</th>
              <th className="px-4 py-2 font-medium">Photos</th>
              {shownPlatforms.map((p) => <th key={p.key} className="px-2 py-2 font-medium">{p.label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {filtered.map((r) => (
              <tr
                key={r.sku}
                onClick={(e) => { if (!(e.target as HTMLElement).closest("a, input, label")) router.push(`/skus/${r.sku}`); }}
                className={`cursor-pointer transition-colors duration-150 hover:bg-zinc-50 ${selected.has(r.sku) ? "bg-indigo-50/50" : ""}`}
              >
                {extPlatforms.length > 0 && (
                  <td className="py-2 pl-4 align-top">
                    <input
                      type="checkbox"
                      aria-label={`Send ${r.sku}`}
                      disabled={!readyFor(r)}
                      title={readyFor(r) ? undefined : queuedHere.has(`${r.sku}:${sendTo}`) ? "Already sent to Chrome" : `Not ready for ${platforms.find((p) => p.key === sendTo)?.label}`}
                      checked={selected.has(r.sku)}
                      onChange={() => toggle(r.sku)}
                      className="mt-1 h-4 w-4 accent-indigo-700 disabled:opacity-30"
                    />
                  </td>
                )}
                <td className="px-4 py-2 align-top">
                  <Link href={`/skus/${r.sku}`} className="font-medium text-indigo-700 hover:underline">{r.sku}</Link>
                  {r.group && <div className="text-xs text-zinc-500">{r.group}</div>}
                </td>
                <td className="px-4 py-2">
                  <div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/thumb/${r.sku}`} alt="" className="h-12 w-9 flex-none rounded object-cover ring-1 ring-zinc-200" loading="lazy" />
                    <div className="min-w-[16rem]">
                      <div className="line-clamp-2 max-w-sm">{r.title}</div>
                      <div className="text-xs text-zinc-500">{r.meta}</div>
                      {r.openFlags > 0 && <div className="text-xs text-red-700">{r.openFlags} issue{r.openFlags > 1 ? "s" : ""} to review</div>}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {r.price}
                  {r.priceNote && <div className={`text-xs ${r.priceNote.ok ? "text-emerald-700" : "text-amber-700"}`}>{r.priceNote.text}</div>}
                </td>
                <td className="px-4 py-2 text-zinc-600">{r.photos ?? "—"}</td>
                {shownPlatforms.map((p) => (
                  <td key={p.key} className="px-2 py-2"><StatusPill g={r.gates[p.key]} compact={platform === "all"} /></td>
                ))}
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={4 + shownPlatforms.length + (extPlatforms.length ? 1 : 0)} className="px-4 py-10 text-center text-sm text-zinc-500">
                  No SKUs match. <button type="button" className="text-indigo-700 hover:underline" onClick={() => { setStatus("all"); setQ(""); }}>Clear filters</button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
