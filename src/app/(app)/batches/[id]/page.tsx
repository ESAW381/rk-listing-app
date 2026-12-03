import Link from "next/link";
import { notFound } from "next/navigation";
import { getBatch } from "@/lib/repo";
import { PLATFORMS, PLATFORM_INFO } from "@/config/business";
import { BatchTable } from "@/components/BatchTable";
import { UploadAll } from "@/components/UploadAll";
import { BatchActions } from "@/components/BatchActions";
import { requireMember } from "@/lib/session";
import { canManageConnections } from "@/lib/auth";

export default async function BatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireMember();
  const data = await getBatch(Number(id));
  if (!data) notFound();
  const { batch, views } = data;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm text-zinc-500 hover:text-zinc-900">← Batches</Link>
        <h1 className="mt-1 text-[1.7rem] font-semibold">{batch.header}</h1>
        <p className="text-sm text-zinc-600">
          {views.length} SKUs{batch.photo_count ? ` · ${batch.photo_count} photographed in this shoot` : ""} · from {batch.source_file}
        </p>
      </div>

      <BatchActions
        batchId={Number(batch.id)}
        skuCount={views.length}
        driveLinked={!!batch.source_drive_id}
        checkedAt={batch.checked_at ? new Date(batch.checked_at).toISOString() : null}
        canRemove={canManageConnections(me)}
      />

      <UploadAll scope="batch" skus={views.map((v) => v.rec.sku)} />

      <BatchTable
        platforms={PLATFORMS.map((p) => ({ key: p, label: PLATFORM_INFO[p].label }))}
        rows={views.map((v) => ({
          sku: v.rec.sku,
          group: v.rec.group ?? null,
          title: v.rec.thirdPartyTitle,
          meta: [v.rec.dimsFeet, v.rec.country, v.rec.circa].filter(Boolean).join(" · "),
          price: v.rec.priceOnRequest ? "On request" : v.price ? `$${v.price.toLocaleString()}` : "—",
          priceNote: v.rec.priceNeedsApproval
            ? { text: v.state.priceApproval ? `confirmed by ${v.state.priceApproval.by}` : "VWJ", ok: !!v.state.priceApproval }
            : null,
          photos: v.state.media ? v.state.media.photos.length || v.state.media.webp.length : null,
          openFlags: v.openFlags,
          priceWaiting: v.rec.priceNeedsApproval && !v.state.priceApproval,
          gates: Object.fromEntries(PLATFORMS.map((p) => [p, v.gates[p]])),
        }))}
      />
    </div>
  );
}
