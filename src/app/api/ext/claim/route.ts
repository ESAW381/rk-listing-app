import { NextResponse } from "next/server";
import { chairishAge } from "@/lib/listing/chairish";
import { extMember, unauthorized } from "@/lib/ext/auth";
import { claim, EXTENSION_PLATFORMS, finish } from "@/lib/jobs";
import { getConnection } from "@/lib/connections";
import { getOverrides, getSkuView } from "@/lib/repo";
import { buildPack, type PackField } from "@/lib/listing/builders";
import { effectivePrice } from "@/lib/listing/gate";
import { platformPhotos } from "@/lib/photos";
import { signLink } from "@/lib/secrets";
import { CHAIRISH_DEFAULTS, chairishFitsInBox, FIRSTDIBS_CATEGORY_BY_COUNTRY, firstdibsCategoryFor, PLATFORM_INFO, type Platform } from "@/config/business";

/** The extension asks for its next job and gets everything needed to fill the form. */
export async function POST(req: Request) {
  const me = await extMember(req);
  if (!me) return unauthorized();
  const body = (await req.json().catch(() => ({}))) as { platforms?: string[] };
  const platforms = (body.platforms ?? EXTENSION_PLATFORMS).filter((p): p is Platform => EXTENSION_PLATFORMS.includes(p as Platform));
  const job = await claim("extension", me, platforms);
  if (!job) return NextResponse.json({ ok: true, job: null });

  const view = await getSkuView(job.sku);
  const conn = await getConnection(job.platform as "1stdibs" | "chairish");
  if (!view || view.gates[job.platform].status !== "ready") {
    const why = view ? view.gates[job.platform].reasons.join("; ") : "SKU not found";
    await finish(job.id, "failed", `Not ready any more: ${why}`, null);
    return NextResponse.json({ ok: true, job: null, skipped: { sku: job.sku, why } });
  }
  const site = job.platform === "1stdibs" ? /^https:\/\/([a-z0-9-]+\.)*1stdibs\.com\//i : /^https:\/\/([a-z0-9-]+\.)*chairish\.com\//i;
  const localTest = process.env.EXT_ALLOW_LOCALHOST === "1" && /^http:\/\/localhost[:/]/.test(conn.meta.newListingUrl ?? "");
  if (conn.meta.newListingUrl && !site.test(conn.meta.newListingUrl) && !localTest) {
    await finish(job.id, "failed", `The ${PLATFORM_INFO[job.platform].label} "new listing" page in Settings points to another site.`, null);
    return NextResponse.json({ ok: false, message: `The ${PLATFORM_INFO[job.platform].label} "new listing" page in Settings points to another site. Fix it in Settings.` });
  }
  if (!conn.meta.newListingUrl) {
    await finish(job.id, "failed", `Set the ${PLATFORM_INFO[job.platform].label} "new listing" page in Settings first.`, null);
    return NextResponse.json({ ok: false, message: `Set the ${PLATFORM_INFO[job.platform].label} "new listing" page in Settings first.` });
  }
  const price = effectivePrice(view.rec, view.state);
  const pack = buildPack(view.rec, job.platform, price, await getOverrides(job.sku, job.platform));
  const origin = process.env.APP_URL ?? new URL(req.url).origin;
  const photos = platformPhotos(view.state.media, job.platform).map((p, i) => {
    const { e, s } = signLink(p.id, 2 * 3600);
    return { name: `${job.sku}_${String(i + 1).padStart(2, "0")}.jpg`, url: `${origin}/api/public/img/${p.id}?e=${e}&s=${s}&p=${job.platform}` };
  });
  return NextResponse.json({
    ok: true,
    job: { id: job.id, sku: job.sku, platform: job.platform, label: PLATFORM_INFO[job.platform].label },
    listing: {
      priceOnRequest: view.rec.priceOnRequest,
      price,
      widthIn: view.rec.widthIn,
      lengthIn: view.rec.lengthIn,
      fields: pack.fields.map((f) => ({ key: f.key, label: f.label, value: f.value, pick: pickFor(f) })),
      // 1stDibs "Create Listing" step: category from country, one individual item
      category: job.platform === "1stdibs" ? firstdibsCategoryFor(view.rec.country, conn.meta.categoryMap ?? FIRSTDIBS_CATEGORY_BY_COUNTRY) : null,
      country: view.rec.country,
      quantity: 1,
      chairish: job.platform === "chairish"
        ? {
            reservePct: CHAIRISH_DEFAULTS.reserveDiscountPct,
            tradePct: CHAIRISH_DEFAULTS.tradeDiscountPct,
            fitsInBox: chairishFitsInBox(view.rec.widthIn, view.rec.lengthIn),
            used: chairishAge(view.rec).used,
          }
        : null,
      photos,
    },
    settings: {
      newListingUrl: conn.meta.newListingUrl,
      autoSubmit: Boolean(conn.meta.autoSubmit),
      selectors: conn.meta.selectors ?? {},
      submitText: conn.meta.submitText ?? null,
    },
  });
}

/** A reviewer's edit wins over the built-in candidates: pick exactly the values they typed. */
function pickFor(f: PackField) {
  if (!f.pick) return undefined;
  if (f.pick.weightLbs !== undefined) return f.pick;
  const firsts = f.pick.options.slice(0, f.pick.max).map((o) => o[0]).join(", ");
  if (f.pick.options.length && f.value === firsts) return f.pick;
  return { options: f.value.split(/\s*,\s*/).filter(Boolean).map((v) => [v]), max: f.pick.max, search: f.pick.search, fuzzy: f.pick.fuzzy };
}
