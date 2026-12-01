import Link from "next/link";
import { notFound } from "next/navigation";
import { getBatch } from "@/lib/repo";
import { PLATFORMS, PLATFORM_INFO } from "@/config/business";
import { StatusLegend, StatusPill } from "@/components/StatusPill";

export default async function BatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getBatch(Number(id));
  if (!data) notFound();
  const { batch, views } = data;
  const ready = views.reduce((n, v) => n + PLATFORMS.filter((p) => v.gates[p].status === "ready").length, 0);
  const waiting = views.filter((v) => !v.state.media).length;
  const review = views.filter((v) => v.openFlags > 0).length;
  const price = views.filter((v) => v.rec.priceNeedsApproval && !v.state.priceApproval).length;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm text-zinc-500 hover:text-zinc-900">← Batches</Link>
        <h1 className="mt-1 text-xl font-semibold">{batch.header}</h1>
        <p className="text-sm text-zinc-600">
          {views.length} SKUs{batch.photo_count ? ` · ${batch.photo_count} photographed in this shoot` : ""} · from {batch.source_file}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Listings ready to upload", ready],
          ["SKUs needing review", review],
          ["Prices waiting for Josh", price],
          ["SKUs waiting for photos", waiting],
        ].map(([label, n]) => (
          <div key={label} className="card p-4">
            <div className="text-2xl font-semibold tabular-nums">{n}</div>
            <div className="text-xs text-zinc-600">{label}</div>
          </div>
        ))}
      </div>

      <StatusLegend />

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-zinc-200 text-left text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 font-medium">SKU</th>
              <th className="px-4 py-2 font-medium">Rug</th>
              <th className="px-4 py-2 text-right font-medium">Price</th>
              <th className="px-4 py-2 font-medium">Photos</th>
              {PLATFORMS.map((p) => <th key={p} className="px-2 py-2 font-medium">{PLATFORM_INFO[p].label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {views.map((v) => (
              <tr key={v.rec.sku} className="transition-colors duration-150 hover:bg-zinc-50">
                <td className="px-4 py-2 align-top">
                  <Link href={`/skus/${v.rec.sku}`} className="font-medium text-indigo-700 hover:underline">{v.rec.sku}</Link>
                  {v.rec.group && <div className="text-xs text-zinc-500">{v.rec.group}</div>}
                </td>
                <td className="px-4 py-2">
                  <div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/thumb/${v.rec.sku}`} alt="" className="h-12 w-9 rounded object-cover ring-1 ring-zinc-200" loading="lazy" />
                    <div className="min-w-[16rem]">
                      <div className="line-clamp-2 max-w-sm">{v.rec.thirdPartyTitle}</div>
                      <div className="text-xs text-zinc-500">{v.rec.dimsFeet} · {v.rec.country} · {v.rec.circa}</div>
                      {v.openFlags > 0 && <div className="text-xs text-red-700">{v.openFlags} issue{v.openFlags > 1 ? "s" : ""} to review</div>}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {v.rec.priceOnRequest ? <span className="text-zinc-600">On request</span> : v.price ? `$${v.price.toLocaleString()}` : "—"}
                  {v.rec.priceNeedsApproval && (
                    <div className={`text-xs ${v.state.priceApproval ? "text-emerald-700" : "text-amber-700"}`}>
                      {v.state.priceApproval ? `confirmed by ${v.state.priceApproval.by}` : "VWJ"}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2 text-zinc-600">{v.state.media ? `${v.state.media.photos.length || v.state.media.webp.length}` : "—"}</td>
                {PLATFORMS.map((p) => <td key={p} className="px-2 py-2"><StatusPill g={v.gates[p]} compact /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
