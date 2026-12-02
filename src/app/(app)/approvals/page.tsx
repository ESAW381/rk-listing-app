import Link from "next/link";
import { pendingPriceApprovals } from "@/lib/repo";
import { canApprovePrices } from "@/lib/auth";
import { requireMember } from "@/lib/session";
import { ActionForm } from "@/components/ActionForm";
import { approvePriceAction } from "@/app/actions";

export default async function Approvals() {
  const me = await requireMember();
  const items = await pendingPriceApprovals();
  const can = canApprovePrices(me);
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[1.7rem] font-semibold">Price approvals</h1>
        <p className="text-sm text-zinc-600">
          SKUs marked VWJ in the doc. Nothing uploads until the price is confirmed here.
          {!can && " You can see the queue; only price approvers can confirm."}
        </p>
      </div>
      {items.length === 0 ? (
        <div className="card p-8 text-center text-sm text-zinc-600">All prices are confirmed.</div>
      ) : (
        <ul className="card divide-y divide-zinc-100">
          {items.map((v) => (
            <li key={v.rec.sku} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/thumb/${v.rec.sku}`} alt="" className="h-16 w-12 flex-none rounded object-cover ring-1 ring-zinc-200" />
              <div className="min-w-0 flex-1">
                <Link href={`/skus/${v.rec.sku}`} className="font-medium text-indigo-700 hover:underline">{v.rec.sku}</Link>
                <div className="line-clamp-1 text-sm">{v.rec.thirdPartyTitle}</div>
                <div className="text-xs text-zinc-500">{v.rec.dimsFeet} · {v.rec.country} · {v.rec.circa} · doc price {v.rec.priceRaw}</div>
              </div>
              {can && (
                <ActionForm action={approvePriceAction} submitLabel="Confirm" pendingLabel="Saving…" submitClass="btn-primary-sm" className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="sku" value={v.rec.sku} />
                  <label className="sr-only" htmlFor={`usd-${v.rec.sku}`}>Price for {v.rec.sku}</label>
                  <span className="text-sm text-zinc-500">$</span>
                  <input id={`usd-${v.rec.sku}`} name="usd" defaultValue={v.rec.priceUsd ?? ""} className="input w-28 py-1" inputMode="decimal" required />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
