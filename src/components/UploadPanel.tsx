"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Requirement } from "@/lib/platforms/requirements";
import type { UploadResult } from "@/lib/upload";

type Props = {
  sku: string;
  platform: string;
  label: string;
  kind: "etsy" | "amazon" | "wayfair" | "manual";
  connected: boolean;
  ready: boolean; // gate says ready (price confirmed, no open issues, photos)
  notReadyReason?: string;
  requirements: Requirement[];
  price: string;
  photoCount: number;
  publishLive?: boolean; // Etsy setting
  newListingUrl?: string; // manual platforms
  copyText: string; // whole pack, for manual platforms
};

function Checklist({ items }: { items: Requirement[] }) {
  const missing = items.filter((r) => !r.ok).length;
  const [open, setOpen] = useState(missing > 0);
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 text-sm font-medium text-zinc-800" aria-expanded={open}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`}><path d="M9 18l6-6-6-6" /></svg>
        Required fields
        <span className={`rounded-full px-2 py-0.5 text-xs ${missing ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>
          {missing ? `${missing} missing` : `all ${items.length} present`}
        </span>
      </button>
      {open && (
        <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 motion-safe:animate-[rise-in_180ms_ease-out]">
          {items.map((r) => (
            <li key={r.label} className="flex gap-2">
              <span aria-hidden className={r.ok ? "text-emerald-600" : "text-red-600"}>{r.ok ? "✓" : "✕"}</span>
              <span className="sr-only">{r.ok ? "present" : "missing"}:</span>
              <span className={r.ok ? "text-zinc-700" : "text-zinc-900"}>
                {r.label}
                {r.detail && <span className={`ml-1 text-xs ${r.ok ? "text-zinc-500" : "text-red-700"}`}>· {r.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ResultBox({ r }: { r: UploadResult }) {
  return (
    <div role="status" className={`rounded-lg p-3 text-sm motion-safe:animate-[rise-in_180ms_ease-out] ${r.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>
      <p>{r.message} {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="font-medium underline">Open</a>}</p>
      {r.problems && r.problems.length > 0 && <ul className="mt-1 list-disc pl-5">{r.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {r.issues && r.issues.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {r.issues.map((i, n) => (
            <li key={n} className={i.severity === "ERROR" ? "" : "text-zinc-600"}>
              <span className="font-mono text-[11px]">{i.severity}</span> {i.message}
              {i.attributeNames?.length ? <span className="text-xs text-zinc-500"> ({i.attributeNames.join(", ")})</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The Upload action for one platform: required-field checklist, then the platform's upload path. */
export function UploadPanel(p: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "check" | "upload">(null);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [canSubmit, setCanSubmit] = useState(false);
  const missing = p.requirements.some((r) => !r.ok);

  async function call(mode: "check" | "upload") {
    setBusy(mode);
    setResult(null);
    setConfirming(false);
    try {
      const res = await fetch(`/api/upload/${p.sku}/${p.platform}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }) });
      const r = (await res.json()) as UploadResult;
      setResult(r);
      if (mode === "check") setCanSubmit(Boolean(r.canSubmit));
      if (mode === "upload" && r.ok) router.refresh();
    } catch (e) {
      setResult({ ok: false, message: `Couldn't reach the app: ${(e as Error).message}` });
    } finally {
      setBusy(null);
    }
  }

  // 1stDibs must open 1stdibs.com, Chairish chairish.com (catches a pasted-in-the-wrong-box address)
  const hostOk = (url?: string) => !url || new RegExp(p.platform === "1stdibs" ? "^https://([a-z0-9-]+\\.)*1stdibs\\.com/" : "^https://([a-z0-9-]+\\.)*chairish\\.com/", "i").test(url);
  const [photoState, setPhotoState] = useState<null | "building" | "done" | "error">(null);
  const [extState, setExtState] = useState<null | { status: string; message?: string | null; url?: string | null }>(null);

  function openManual() {
    if (!hostOk(p.newListingUrl)) {
      setResult({ ok: false, message: `The ${p.label} "new listing" page in Settings points to another site (${p.newListingUrl}). Fix it in Settings → Marketplace connections → ${p.label}.` });
      return;
    }
    // open the tab first, inside the click: Chrome blocks tabs opened after an await
    const tab = p.newListingUrl ? window.open(p.newListingUrl, "_blank") : null;
    navigator.clipboard.writeText(p.copyText).catch(() => {});
    setResult({
      ok: true,
      message: `Listing copied.${p.newListingUrl ? (tab ? ` ${p.label} opened in a new tab.` : ` Chrome blocked the new tab; allow pop-ups for this site, or open ${p.label} yourself.`) : ` Add the ${p.label} "new listing" page in Settings to open it automatically.`} Paste the fields, add the photos, publish, then press Mark as uploaded below.`,
    });
    downloadPhotos();
  }

  // photos: build the zip (resized to this marketplace's size) with a visible progress state, then save it
  function downloadPhotos() {
    setPhotoState("building");
    fetch(`/api/photos/${p.sku}/${p.platform}`)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((blob) => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${p.sku}-${p.platform}-photos.zip`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
        setPhotoState("done");
      })
      .catch(() => setPhotoState("error"));
  }

  // hand this SKU to the Chrome extension, then follow its job until it's published or fails
  async function sendToExtension() {
    if (!hostOk(p.newListingUrl)) {
      setResult({ ok: false, message: `The ${p.label} "new listing" page in Settings points to another site. Fix it in Settings first.` });
      return;
    }
    setResult(null);
    setExtState({ status: "queuing" });
    const r = await fetch("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ skus: [p.sku], platforms: [p.platform] }) })
      .then((x) => x.json())
      .catch(() => null);
    if (!r?.ok || (!r.queued && r.skipped?.length)) {
      setExtState(null);
      setResult({ ok: false, message: r?.skipped?.[0]?.reason ?? r?.message ?? "Couldn't queue it." });
      return;
    }
    setExtState({ status: "queued" });
  }

  useEffect(() => {
    if (!extState || ["done", "failed", "cancelled"].includes(extState.status)) return;
    const t = setInterval(async () => {
      const r = await fetch(`/api/jobs?skus=${p.sku}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
      const j = r?.jobs?.find((x: { platform: string }) => x.platform === p.platform);
      if (!j) return;
      setExtState({ status: j.status, message: j.message, url: j.url });
      if (j.status === "done") router.refresh();
    }, 4000);
    return () => clearInterval(t);
  }, [extState, p.sku, p.platform, router]);

  const blocked = !p.ready;
  const primary = "btn-primary";
  const what = p.kind === "etsy" ? (p.publishLive ? `Publish live on Etsy` : "Create Etsy draft") : `Submit to ${p.label}`;

  return (
    <div className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/60 p-4">
      <Checklist items={p.requirements} />

      <div className="flex flex-wrap items-center gap-2">
        {p.kind === "manual" && (
          <>
            <button type="button" className={primary} disabled={blocked || (extState !== null && !["done", "failed", "cancelled"].includes(extState.status))} onClick={sendToExtension}>
              Upload with Chrome extension
            </button>
            <button type="button" className="btn-secondary-sm" disabled={blocked} onClick={openManual}>
              Open {p.label} &amp; copy (by hand)
            </button>
            {p.platform === "1stdibs" && (
              <button
                type="button"
                className="btn-ghost-sm"
                disabled={photoState === "building"}
                onClick={downloadPhotos}
                title="The original photos, resized to fit 2500 × 2500 px (proportions kept), as high-quality JPEGs"
              >
                {photoState === "building" ? "Resizing photos…" : "Resize photos for 1stDibs (2500 px JPEG)"}
              </button>
            )}
          </>
        )}

        {(p.kind === "etsy" || p.kind === "amazon") && !p.connected && (
          <Link href="/settings" className="btn-secondary-sm">Connect {p.label} in Settings to upload</Link>
        )}

        {p.kind === "amazon" && p.connected && (
          <>
            <button type="button" className={canSubmit ? "btn-secondary-sm" : primary} disabled={blocked || busy !== null || missing} onClick={() => call("check")}>
              {busy === "check" ? "Asking Amazon…" : "Check with Amazon"}
            </button>
            {!confirming && (
              <button type="button" className={primary} disabled={blocked || busy !== null || !canSubmit} onClick={() => setConfirming(true)} title={canSubmit ? undefined : "Run Check with Amazon first"}>
                Submit to Amazon
              </button>
            )}
          </>
        )}

        {p.kind === "etsy" && p.connected && !confirming && (
          <button type="button" className={primary} disabled={blocked || busy !== null || missing} onClick={() => setConfirming(true)}>
            {busy === "upload" ? "Uploading…" : what}
          </button>
        )}

        {p.kind === "wayfair" && (
          <>
            <button type="button" className={primary} disabled title="Waiting for Wayfair to enable product addition for the account">Submit to Wayfair</button>
            <span className="text-xs text-zinc-500">Turns on once Wayfair enables product addition for your account (Settings → Wayfair).</span>
          </>
        )}

        {confirming && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm ring-1 ring-zinc-300 motion-safe:animate-[rise-in_180ms_ease-out]">
            <span>
              {what}: <strong className="font-medium">{p.price}</strong> · {p.photoCount} photos · SKU {p.sku}?
            </span>
            <button type="button" className="btn-primary px-3 py-1 text-xs" autoFocus onClick={() => call("upload")}>Yes, {p.kind === "etsy" && !p.publishLive ? "create draft" : "submit"}</button>
            <button type="button" className="btn-ghost-sm" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        )}

        {blocked && <span className="text-xs text-zinc-500">{p.notReadyReason}</span>}
        {!blocked && missing && p.kind !== "manual" && p.kind !== "wayfair" && <span className="text-xs text-red-700">Fill the missing fields first.</span>}
      </div>

      {busy === "upload" && (
        <div className="space-y-1" aria-live="polite">
          <p className="text-sm text-zinc-600">
            {p.kind === "etsy" ? `Creating the listing and uploading ${p.photoCount} photos… this can take a minute.` : "Submitting…"}
          </p>
          <div className="h-1 overflow-hidden rounded-full bg-zinc-200"><div className="h-full w-1/3 animate-[indeterminate_1.2s_ease-in-out_infinite] rounded-full bg-indigo-500" /></div>
        </div>
      )}
      {photoState && (
        <p className={`text-sm ${photoState === "error" ? "text-red-700" : "text-zinc-600"}`} aria-live="polite">
          {photoState === "building" &&
            (p.platform === "1stdibs"
              ? <>Resizing {p.photoCount} original photos to fit 2500 × 2500 px… <span className="text-zinc-400">(about a minute)</span></>
              : <>Preparing {p.photoCount} photos for download… <span className="text-zinc-400">(about 20–40 seconds)</span></>)}
          {photoState === "done" && (p.platform === "1stdibs" ? <>✓ {p.photoCount} photos resized to fit 2500 × 2500 px (JPEG) and downloaded.</> : <>✓ Photos downloaded ({p.photoCount}).</>)}
          {photoState === "error" && <>Photo download failed. Try again, or use the Photos section above.</>}
        </p>
      )}
      {photoState === "building" && <div className="h-1 overflow-hidden rounded-full bg-zinc-200"><div className="h-full w-1/3 animate-[indeterminate_1.2s_ease-in-out_infinite] rounded-full bg-indigo-500" /></div>}
      {extState && (
        <div role="status" className={`rounded-lg p-3 text-sm ${extState.status === "done" ? "bg-emerald-50 text-emerald-900" : extState.status === "failed" ? "bg-red-50 text-red-900" : "bg-indigo-50 text-indigo-900"}`}>
          {extState.status === "queuing" && "Sending to the extension…"}
          {extState.status === "queued" && (
            <>Waiting for the Chrome extension. Open it in a Chrome signed in to {p.label} and press <strong className="font-medium">Run queue</strong> (or tick &ldquo;Check every minute&rdquo;). Not installed yet? <Link href="/settings#extension" className="underline">Set it up</Link>.</>
          )}
          {extState.status === "running" && "The extension is filling the form now…"}
          {extState.status === "needs_review" && <>Filled. {extState.message} Check it in that tab, press {p.label}&apos;s Publish, then confirm in the extension.</>}
          {extState.status === "done" && <>✓ Published{extState.url ? <> · <a href={extState.url} target="_blank" rel="noreferrer" className="underline">Open</a></> : null}.</>}
          {extState.status === "failed" && <>Didn&apos;t go through: {extState.message}</>}
          {extState.status === "cancelled" && "Cancelled."}
        </div>
      )}
      {result && <ResultBox r={result} />}
    </div>
  );
}
