"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { removeBatchAction } from "@/app/actions";
import type { RefreshReport } from "@/lib/batch-refresh";
import { DocFolderHelp } from "./DocFolderHelp";
import { BridgeUpdateHelp } from "./BridgeUpdateHelp";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function SkuList({ items }: { items: { sku: string; detail?: string }[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 8);
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-zinc-600">
      {shown.map((i) => (
        <li key={i.sku}>
          <Link href={`/skus/${i.sku}`} className="font-medium text-indigo-700 hover:underline">{i.sku}</Link>
          {i.detail ? <span>: {i.detail}</span> : null}
        </li>
      ))}
      {items.length > 8 && (
        <li>
          <button type="button" className="text-zinc-500 underline" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${items.length}`}</button>
        </li>
      )}
    </ul>
  );
}

export function BatchActions({ batchId, skuCount, driveLinked, checkedAt, canRemove }: {
  batchId: number;
  skuCount: number;
  driveLinked: boolean;
  checkedAt: string | null;
  canRemove: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<RefreshReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [removing, startRemove] = useTransition();
  const [removeMsg, setRemoveMsg] = useState<string | null>(null);

  async function refresh(withLink?: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/batches/${batchId}/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(withLink ? { link: withLink } : {}),
      });
      const j = await res.json().catch(() => ({ ok: false, message: `The app answered ${res.status}.` }));
      if (!j.ok) setError(j.message);
      else {
        setReport(j.report);
        router.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    startRemove(async () => {
      const r = await removeBatchAction(batchId);
      if (r.ok) router.push("/");
      else setRemoveMsg(r.message);
    });
  }

  const doc = report?.doc;
  const tone = (s: string) =>
    s === "changed" ? "bg-indigo-50 text-indigo-900" : s === "error" ? "bg-red-50 text-red-900" : s === "no_link" ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-900";

  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary" disabled={busy || removing} onClick={() => refresh()}>
          {busy ? "Refreshing…" : "Refresh data"}
        </button>
        <span className="text-xs text-zinc-500">
          {driveLinked ? "Doc linked from Drive" : "Imported from an uploaded file"}
          {checkedAt ? ` · last refreshed ${when(checkedAt)}` : ""}
        </span>
        {canRemove && (
          <button type="button" className="btn-ghost-sm ml-auto text-red-700 hover:bg-red-50 hover:text-red-800" disabled={busy || removing} onClick={() => setConfirming(true)}>
            Remove batch
          </button>
        )}
      </div>

      {busy && (
        <div className="mt-3 space-y-1.5" role="status">
          <p className="text-xs text-zinc-600">Checking the batch doc in Drive for edits, then this batch&apos;s photos. Usually under a minute.</p>
          <div className="h-1 overflow-hidden rounded-full bg-zinc-200"><div className="h-full w-1/3 animate-[indeterminate_1.2s_ease-in-out_infinite] rounded-full bg-indigo-500" /></div>
        </div>
      )}
      {error && <p className="mt-3 rounded-md bg-red-50 p-2.5 text-sm text-red-900" role="alert">{error}</p>}

      {report && doc && !busy && (
        <div className="mt-3 grid gap-3 md:grid-cols-2 animate-[fade-in_180ms_ease-out]">
          <div className={`rounded-lg p-3 text-sm ${tone(doc.status)}`}>
            <div className="font-medium">Batch doc</div>
            <p className="mt-0.5">{doc.message}</p>
            {doc.changed.length > 0 && <SkuList items={doc.changed.map((c) => ({ sku: c.sku, detail: c.fields.join(", ") }))} />}
            {doc.added.length > 0 && <><div className="mt-2 text-xs font-medium">New in the doc</div><SkuList items={doc.added.map((sku) => ({ sku }))} /></>}
            {doc.missing.length > 0 && <><div className="mt-2 text-xs font-medium">No longer in the doc (still in the app)</div><SkuList items={doc.missing.map((sku) => ({ sku }))} /></>}
            {doc.status === "error" && /outside the allowed folders/.test(doc.message) && <DocFolderHelp hint={doc.message} />}
            {doc.status === "error" && /too large to be exported/i.test(doc.message) && <BridgeUpdateHelp />}
            {(doc.status === "no_link" || doc.status === "error") && (
              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (link.trim()) refresh(link.trim());
                }}
              >
                <input
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder="Drive link to the batch doc"
                  aria-label="Drive link to the batch doc"
                  className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900"
                />
                <button className="btn-primary-sm" disabled={!link.trim()}>Link & check</button>
              </form>
            )}
          </div>
          <div className={`rounded-lg p-3 text-sm ${report.photos.status === "error" ? "bg-red-50 text-red-900" : report.photos.updated.length ? "bg-indigo-50 text-indigo-900" : "bg-emerald-50 text-emerald-900"}`}>
            <div className="font-medium">Photos</div>
            <p className="mt-0.5">{report.photos.message}</p>
            {report.photos.updated.length > 0 && <SkuList items={report.photos.updated.map((sku) => ({ sku }))} />}
          </div>
        </div>
      )}

      {confirming && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-950 animate-[fade-in_150ms_ease-out]" role="alertdialog" aria-label="Remove batch">
          <p className="font-medium">Remove this batch and its {skuCount} SKUs from the app?</p>
          <p className="mt-1 text-red-900/80">
            Their photo links, price confirmations, flag notes, field edits and queued uploads go too. Nothing in Google Drive or on the
            marketplaces changes, and upload history is kept, so re-importing the doc later still shows what&apos;s already live.
          </p>
          {removeMsg && <p className="mt-2 font-medium" role="alert">{removeMsg}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" className="inline-flex items-center rounded-md bg-red-700 px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-red-800 disabled:opacity-50" disabled={removing} onClick={remove}>
              {removing ? "Removing…" : `Remove ${skuCount} SKUs`}
            </button>
            <button type="button" className="btn-secondary" disabled={removing} onClick={() => { setConfirming(false); setRemoveMsg(null); }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
