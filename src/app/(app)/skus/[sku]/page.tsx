import Link from "next/link";
import { notFound } from "next/navigation";
import { batchNeighbors, getOverrides, getSkuView, recentEvents } from "@/lib/repo";
import { allFlags } from "@/lib/listing/gate";
import { buildPack } from "@/lib/listing/builders";
import { PLATFORMS, PLATFORM_INFO, type Platform } from "@/config/business";
import { canApprovePrices } from "@/lib/auth";
import { requireMember } from "@/lib/session";
import { STATUS_META, StatusPill } from "@/components/StatusPill";
import { ActionForm } from "@/components/ActionForm";
import { ActionButton } from "@/components/ActionButton";
import { CopyField } from "@/components/CopyField";
import { CopyAll } from "@/components/CopyAll";
import { PhotoGallery } from "@/components/PhotoGallery";
import { SkuNav } from "@/components/SkuNav";
import { UploadPanel } from "@/components/UploadPanel";
import { UploadAll } from "@/components/UploadAll";
import { requirements } from "@/lib/platforms/requirements";
import { getConnection } from "@/lib/connections";
import { platformPhotos } from "@/lib/photos";
import {
  approvePriceAction,
  markUploadedAction,
  recheckPhotosAction,
  reopenFlagAction,
  resolveFlagAction,
  undoUploadedAction,
} from "@/app/actions";

// Drive scans run from this page (server actions) and can take a minute on a large photo folder
export const maxDuration = 300;

export default async function SkuPage({ params, searchParams }: { params: Promise<{ sku: string }>; searchParams: Promise<{ p?: string }> }) {
  const me = await requireMember();
  const { sku } = await params;
  const { p } = await searchParams;
  const v = await getSkuView(sku);
  if (!v) notFound();
  const { rec, state } = v;
  const platform: Platform = PLATFORMS.includes(p as Platform) ? (p as Platform) : PLATFORMS[0];
  const overrides = await getOverrides(sku, platform);
  const pack = buildPack(rec, platform, v.price, overrides);
  const g = v.gates[platform];
  const flags = allFlags(rec, state).filter((f) => f.severity !== "info");
  const [events, nav] = await Promise.all([recentEvents(sku), batchNeighbors(sku, v.batchId)]);
  const previews = state.media ? (state.media.webp.length ? state.media.webp : state.media.photos) : [];
  const done = state.platformStatus[platform];
  const conn = await getConnection(platform);
  const photoCount = platformPhotos(state.media, platform).length;
  const connected =
    platform === "etsy" ? Boolean((conn.secret as { refreshToken?: string } | null)?.refreshToken && (conn.meta as { shopId?: number }).shopId)
    : platform === "amazon" ? Boolean((conn.secret as { refreshToken?: string } | null)?.refreshToken)
    : platform === "wayfair" ? Boolean((conn.secret as { clientId?: string } | null)?.clientId)
    : true;
  const reqs = requirements(platform, rec, pack, v.price, state.media ? (state.media.photos.length || state.media.webp.length) : 0, conn.meta as Record<string, unknown>);
  const copyText = pack.fields.filter((f) => f.value.trim()).map((f) => (f.value.includes("\n") ? `${f.label}:\n${f.value}` : `${f.label}: ${f.value}`)).join("\n\n");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {v.batchId ? <Link href={`/batches/${v.batchId}`} className="text-sm text-zinc-500 hover:text-zinc-900">← Batch</Link> : <span />}
        <SkuNav {...nav} platform={platform} platforms={[...PLATFORMS]} />
      </div>

      {/* where am I */}
      <header className="flex flex-col gap-5 sm:flex-row">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/thumb/${sku}?w=480`} alt={`Reference photo of ${sku} from the batch doc`} className="h-40 w-28 flex-none rounded-lg object-cover ring-1 ring-zinc-200" />
        <div className="min-w-0 flex-1">
          <div className="text-sm text-zinc-500">SKU {sku}{rec.group ? ` · ${rec.group}` : ""}</div>
          <h1 className="mt-0.5 text-2xl font-semibold">{rec.thirdPartyTitle}</h1>
          <p className="mt-1 text-sm text-zinc-600">{rec.dimsFeet} ({rec.widthIn} x {rec.lengthIn} in) · {rec.country} · {rec.circa} · {rec.content}</p>
          <p className="mt-1 text-sm">
            {rec.priceOnRequest ? "Price on request (PUP)" : v.price ? <>${v.price.toLocaleString()}</> : "No price"}
            {state.priceApproval && <span className="ml-2 text-emerald-700">confirmed by {state.priceApproval.by}</span>}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {PLATFORMS.map((pl) => (
              <Link key={pl} href={`?p=${pl}`} className="flex items-center gap-1.5 text-xs text-zinc-600 hover:text-zinc-900">
                {PLATFORM_INFO[pl].label} <StatusPill g={v.gates[pl]} />
              </Link>
            ))}
          </div>
        </div>
      </header>

      {/* what needs doing */}
      {(flags.length > 0 || (rec.priceNeedsApproval && !state.priceApproval)) && (
        <section className="card p-5">
          <h2 className="font-semibold">To fix before upload</h2>
          <ul className="mt-3 space-y-3">
            {rec.priceNeedsApproval && !state.priceApproval && (
              <li className="rounded-lg bg-amber-50 p-3 text-sm">
                <div className="font-medium text-amber-900">VWJ: Josh must confirm the price (doc says {rec.priceRaw})</div>
                {canApprovePrices(me) ? (
                  <ActionForm action={approvePriceAction} submitLabel="Confirm price" className="mt-2 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="sku" value={sku} />
                    <label className="text-xs text-amber-900">Price (USD)
                      <input name="usd" defaultValue={rec.priceUsd ?? ""} className="input mt-1 block w-32" inputMode="decimal" required />
                    </label>
                    <label className="text-xs text-amber-900">Note (optional)
                      <input name="note" className="input mt-1 block w-56" />
                    </label>
                  </ActionForm>
                ) : (
                  <p className="mt-1 text-amber-900">Waiting for a price approver. It shows on their Price approvals page.</p>
                )}
              </li>
            )}
            {flags.map((f) => {
              const res = state.resolvedFlags[f.code];
              return (
                <li key={f.code} className={`rounded-lg p-3 text-sm ${res ? "bg-zinc-50" : f.severity === "block" ? "bg-red-50" : "bg-amber-50"}`}>
                  <div className={res ? "text-zinc-500 line-through" : f.severity === "block" ? "font-medium text-red-900" : "text-amber-900"}>{f.message}</div>
                  {res ? (
                    <form action={reopenFlagAction} className="mt-1 flex items-center gap-2 text-xs text-zinc-600">
                      <input type="hidden" name="sku" value={sku} /><input type="hidden" name="code" value={f.code} />
                      Cleared by {res.by}: “{res.note}” <button className="btn-ghost-sm">Reopen</button>
                    </form>
                  ) : f.severity === "block" ? (
                    <ActionForm action={resolveFlagAction} submitLabel="Mark as OK" submitClass="btn-secondary-sm" className="mt-2 flex flex-wrap items-center gap-2">
                      <input type="hidden" name="sku" value={sku} /><input type="hidden" name="code" value={f.code} />
                      <input name="note" placeholder="Why it's OK, e.g. 83 is a typo, real width 95 in" className="input w-80 py-1 text-xs" required />
                    </ActionForm>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* photos */}
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Photos</h2>
            <p className="text-xs text-zinc-500">
              {state.media
                ? `${state.media.photos.length} masters, ${state.media.webp.length} web copies${state.media.video ? ", 1 video" : ""} · ${v.mediaPath}`
                : "No folder found for this SKU in the last Drive scan."}
            </p>
          </div>
          <ActionButton run={recheckPhotosAction.bind(null, sku)} label="Recheck photos" pendingLabel="Checking Drive…" className="btn-secondary-sm" />
        </div>
        {previews.length > 0 && <PhotoGallery sku={sku} photos={previews.map((ph) => ({ id: ph.id, order: ph.order, name: ph.name }))} />}
        {previews.length > 0 && <p className="mt-2 text-xs text-zinc-500">Click a photo to view it large (← → to browse). Check the first photo matches the reference photo before uploading.</p>}
      </section>

      {/* platform listing */}
      <UploadAll scope="sku" skus={[sku]} />

      <section className="card">
        <div role="tablist" aria-label="Platform" className="flex gap-1 overflow-x-auto border-b border-zinc-200 px-3 pt-2">
          {PLATFORMS.map((pl) => (
            <Link
              key={pl}
              role="tab"
              aria-selected={pl === platform}
              href={`?p=${pl}`}
              scroll={false}
              className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors duration-150 ${pl === platform ? "border-zinc-900 font-medium text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-900"}`}
            >
              {PLATFORM_INFO[pl].label}
              <span aria-hidden title={STATUS_META[v.gates[pl].status].label} className={`ml-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle ${STATUS_META[v.gates[pl].status].dot}`} />
            </Link>
          ))}
        </div>
        <div className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <StatusPill g={g} />
              {g.reasons.length > 0 && g.status !== "uploaded" && <span className="text-sm text-zinc-600">{g.reasons[0]}{g.reasons.length > 1 ? ` (+${g.reasons.length - 1} more)` : ""}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
            <CopyAll platform={PLATFORM_INFO[platform].label} fields={pack.fields.map((f) => ({ label: f.label, value: f.value }))} />
            {state.media && (
              <a href={`/api/photos/${sku}/${platform}`} className="btn-secondary-sm">
                Download photos for {PLATFORM_INFO[platform].label}{PLATFORM_INFO[platform].maxPhotos ? ` (max ${PLATFORM_INFO[platform].maxPhotos})` : ""}
              </a>
            )}
            </div>
          </div>

          {!done && (
            <div className="mt-4">
              <UploadPanel
                sku={sku}
                platform={platform}
                label={PLATFORM_INFO[platform].label}
                kind={platform === "etsy" || platform === "amazon" || platform === "wayfair" ? platform : "manual"}
                connected={connected}
                ready={g.status === "ready"}
                notReadyReason={g.reasons[0]}
                requirements={reqs}
                price={rec.priceOnRequest ? "Price on request" : v.price ? `$${v.price.toLocaleString()}` : "no price"}
                photoCount={photoCount}
                publishLive={(conn.meta as { publish?: string }).publish === "active"}
                newListingUrl={(conn.meta as { newListingUrl?: string }).newListingUrl}
                copyText={copyText}
              />
            </div>
          )}

          {pack.warnings.length > 0 && (
            <ul className="mt-4 space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              {pack.warnings.map((w) => <li key={w}>• {w}</li>)}
            </ul>
          )}

          <div className="mt-4">
            {pack.fields.map((f) => (
              <CopyField key={`${platform}-${f.key}-${f.value.length}`} field={f} sku={sku} platform={platform} edited={f.key in overrides} />
            ))}
          </div>

          <div className="mt-5 border-t border-zinc-100 pt-4">
            {done ? (
              <form action={undoUploadedAction} className="flex flex-wrap items-center gap-3 text-sm">
                <input type="hidden" name="sku" value={sku} /><input type="hidden" name="platform" value={platform} />
                <span className="text-indigo-800">
                  {done.externalState === "draft" ? "Draft created on" : done.externalState === "submitted" ? "Submitted to" : "Uploaded to"} {PLATFORM_INFO[platform].label} by {done.by}
                  {done.at ? ` on ${new Date(done.at).toLocaleDateString()}` : " (from the doc)"}
                  {done.source === "api" ? " through the API" : ""}.
                </span>
                {done.url && <a href={done.url} target="_blank" rel="noreferrer" className="btn-secondary-sm">Open in {PLATFORM_INFO[platform].label}</a>}
                <button className="btn-ghost-sm" title={done.source === "api" ? "Only clears the record here; the listing stays on the marketplace" : undefined}>Undo{done.source === "api" ? " (record only)" : ""}</button>
              </form>
            ) : g.status === "ready" ? (
              <ActionForm action={markUploadedAction} submitLabel={`Mark as uploaded to ${PLATFORM_INFO[platform].label} (done by hand)`} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="sku" value={sku} /><input type="hidden" name="platform" value={platform} />
                <label className="text-xs text-zinc-600">Listing URL (optional)
                  <input name="url" type="url" className="input mt-1 block w-80" placeholder="https://" />
                </label>
              </ActionForm>
            ) : (
              <p className="text-sm text-zinc-600">Fix the items above to unlock upload for {PLATFORM_INFO[platform].label}.</p>
            )}
          </div>
        </div>
      </section>

      {/* history */}
      <section>
        <h2 className="mb-2 text-sm font-semibold text-zinc-700">Activity</h2>
        {events.length === 0 ? (
          <p className="text-sm text-zinc-500">Nothing yet.</p>
        ) : (
          <ul className="space-y-1 text-xs text-zinc-600">
            {events.map((e) => (
              <li key={e.id}>
                <span className="tabular-nums text-zinc-400">{new Date(e.at).toLocaleString()}</span> · <strong className="font-medium text-zinc-800">{e.actor}</strong> {String(e.action).replace(/_/g, " ")}
                {e.detail?.platform ? ` · ${e.detail.platform}` : ""}{e.detail?.usd ? ` · $${e.detail.usd}` : ""}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
