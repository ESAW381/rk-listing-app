import crypto from "node:crypto";
import { PLATFORM_INFO, type Platform } from "@/config/business";
import { buildPack } from "./listing/builders";
import { effectivePrice } from "./listing/gate";
import { appState, claimUpload, getOverrides, getSkuView, logEvent, recordApiUpload, releaseUpload, setAppState } from "./repo";
import { getConnection, saveConnection } from "./connections";
import { getDrive } from "./drive/driver";
import { photoJpeg, platformPhotos } from "./photos";
import { signLink } from "./secrets";
import { etsyClient, etsyEditUrl, etsyPlan } from "./platforms/etsy";
import { amazonPlan, amazonSellerCentralUrl, productTypeSchema, putListing, type AmazonIssue } from "./platforms/amazon";

export type UploadMode = "check" | "upload";
export type UploadResult = {
  ok: boolean;
  message: string;
  problems?: string[];
  issues?: AmazonIssue[];
  url?: string;
  canSubmit?: boolean; // Amazon: preview passed, the real submit is now allowed
};

/** Platforms the app can upload to directly. 1stDibs and Chairish have no public listing API. */
export const API_PLATFORMS: Platform[] = ["etsy", "amazon"];

async function context(sku: string, platform: Platform) {
  const view = await getSkuView(sku);
  if (!view) throw new Error(`SKU ${sku} not found`);
  const price = effectivePrice(view.rec, view.state);
  const pack = buildPack(view.rec, platform, price, await getOverrides(sku, platform));
  return { view, price, pack, photos: platformPhotos(view.state.media, platform) };
}

/**
 * One entry point for the Upload buttons.
 * "check" never changes anything on the marketplace. "upload" creates the listing, guarded by the same gate
 * as the rest of the app (price confirmed, no open issues, photos) and by a lock so it can't run twice.
 */
export async function runUpload(sku: string, platform: Platform, mode: UploadMode, by: string, origin: string): Promise<UploadResult> {
  if (!API_PLATFORMS.includes(platform))
    return { ok: false, message: `${PLATFORM_INFO[platform].label} has no listing API. Use the listing pack and photo download.` };
  const ctx = await context(sku, platform);
  const g = ctx.view.gates[platform];
  if (mode === "upload" && g.status !== "ready") return { ok: false, message: `Not ready for ${PLATFORM_INFO[platform].label}: ${g.reasons.join("; ")}` };

  if (platform === "etsy") return etsy(ctx, mode, by);
  return amazon(ctx, mode, by, origin);
}

type Ctx = Awaited<ReturnType<typeof context>>;

// ---------------- Etsy ----------------

async function etsy({ view, price, pack, photos }: Ctx, mode: UploadMode, by: string): Promise<UploadResult> {
  const conn = await getConnection("etsy");
  if (!conn.secret?.keystring) return { ok: false, message: "Etsy isn't connected. Settings → Etsy." };
  const plan = etsyPlan(view.rec, pack, price, conn.meta, photos.length);
  if (plan.problems.length) return { ok: false, message: "Fix these before uploading to Etsy:", problems: plan.problems };
  const publish = conn.meta.publish === "active";
  if (mode === "check")
    return { ok: true, message: `Ready. Upload will create ${publish ? "a live listing" : "a draft"} with ${photos.length} photos at $${price!.toLocaleString()}.` };

  const sku = view.rec.sku;
  if (!(await claimUpload(sku, "etsy", by))) return { ok: false, message: "Already uploaded, or someone is uploading this right now." };
  const client = etsyClient(conn.secret, (t) => saveConnection("etsy", by, { secret: t }));
  let listingId: number | null = null;
  try {
    const shopId = conn.meta.shopId!;
    const draft = await client.createDraft(shopId, plan.form);
    listingId = draft.listing_id;
    const drive = await getDrive();
    let rank = 1;
    for (const p of photos) {
      // Etsy recommends ~2000px+; 3000px keeps zoom sharp and stays well under Etsy's upload limit
      await client.uploadImage(shopId, listingId, await photoJpeg(drive, p.id, 3000), rank, rank === 1 ? view.rec.altText : "");
      rank++;
    }
    await client.setInventory(listingId, sku, price!, conn.meta.readinessStateId!);
    if (publish) await client.activate(shopId, listingId);
    const url = etsyEditUrl(listingId);
    await recordApiUpload(sku, "etsy", by, { id: String(listingId), url, state: publish ? "active" : "draft" });
    return {
      ok: true,
      url,
      message: publish ? `Live on Etsy (listing ${listingId}).` : `Draft created on Etsy (listing ${listingId}) with ${photos.length} photos. Review and publish it in Etsy.`,
    };
  } catch (e) {
    await releaseUpload(sku, "etsy");
    await logEvent(by, "api_upload_failed", sku, { platform: "etsy", listingId, error: (e as Error).message });
    const tail = listingId ? ` A partial draft (listing ${listingId}) was left in Etsy; delete it there before retrying.` : "";
    return { ok: false, message: `${(e as Error).message}${tail}` };
  }
}

// ---------------- Amazon ----------------

async function amazon({ view, price, pack, photos }: Ctx, mode: UploadMode, by: string, origin: string): Promise<UploadResult> {
  const conn = await getConnection("amazon");
  if (!conn.secret?.refreshToken) return { ok: false, message: "Amazon isn't connected. Settings → Amazon." };
  if (!conn.meta.sellerId) return { ok: false, message: "Set the Amazon seller ID in Settings → Amazon." };
  const sku = view.rec.sku;

  // Amazon downloads images itself, so give it signed links (valid 3 days) to the app's image route
  const imageUrls = photos.map((p) => {
    const { e, s } = signLink(p.id, 3 * 24 * 3600);
    return `${origin}/api/public/img/${p.id}?e=${e}&s=${s}`;
  });
  const schema = await productTypeSchema(conn.secret, conn.meta);
  const plan = amazonPlan(view.rec, pack, price, conn.meta, imageUrls, schema);
  if (plan.problems.length || plan.missingRequired.length)
    return {
      ok: false,
      message: "Fix these before sending to Amazon:",
      problems: [...plan.problems, ...plan.missingRequired.map((a) => `Amazon requires “${a}” and the doc doesn't have it.`)],
    };

  // the real submit is only allowed for exactly the payload that passed Amazon's preview
  const hash = crypto.createHash("sha256").update(JSON.stringify({ ...plan.body, attributes: stripImages(plan.body.attributes) })).digest("hex");
  const previewKey = `amazon_preview:${sku}`;

  if (mode === "check") {
    const r = await putListing(conn.secret, conn.meta, sku, plan.body, true);
    const errors = r.issues.filter((i) => i.severity === "ERROR");
    await setAppState(previewKey, errors.length ? null : { hash, at: new Date().toISOString() });
    await logEvent(by, "amazon_preview", sku, { status: r.status, errors: errors.length });
    return errors.length
      ? { ok: false, message: `Amazon found ${errors.length} problem${errors.length > 1 ? "s" : ""}:`, issues: r.issues }
      : { ok: true, canSubmit: true, message: "Amazon accepted the preview. You can submit now.", issues: r.issues };
  }

  const prev = await appState(previewKey);
  if (!prev || prev.hash !== hash || Date.now() - new Date(String(prev.at)).getTime() > 24 * 3600 * 1000)
    return { ok: false, message: "Run “Check with Amazon” first (the listing changed since the last check, or it's over a day old)." };
  if (!(await claimUpload(sku, "amazon", by))) return { ok: false, message: "Already uploaded, or someone is uploading this right now." };
  try {
    const r = await putListing(conn.secret, conn.meta, sku, plan.body, false);
    if (r.status !== "ACCEPTED") {
      await releaseUpload(sku, "amazon");
      return { ok: false, message: "Amazon rejected the submission:", issues: r.issues };
    }
    const url = amazonSellerCentralUrl(sku);
    await recordApiUpload(sku, "amazon", by, { id: r.submissionId, url, state: "submitted" });
    await setAppState(previewKey, null);
    return { ok: true, url, message: "Submitted to Amazon. Amazon processes it in the background (usually minutes); check Seller Central for the final status." };
  } catch (e) {
    await releaseUpload(sku, "amazon");
    await logEvent(by, "api_upload_failed", sku, { platform: "amazon", error: (e as Error).message });
    return { ok: false, message: (e as Error).message };
  }
}

// image links are re-signed on every call; compare the listing without them
function stripImages(a: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(a).filter(([k]) => !/image_locator/.test(k)));
}
