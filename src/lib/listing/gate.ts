import { PLATFORM_INFO, type Platform } from "@/config/business";
import type { Flag, SkuRecord } from "../doc/normalize";
import type { SkuMedia } from "../drive/indexer";

export type SkuState = {
  media: SkuMedia | null; // null = no Drive folder found yet
  priceApproval: { usd: number; by: string; at: string } | null;
  resolvedFlags: Record<string, { by: string; note: string }>; // flag code -> who cleared it
  platformStatus: Partial<Record<Platform, PlatformDone>>;
};

/** "uploading" is a short-lived lock while the app talks to a marketplace API. */
export type PlatformDone = {
  status: "uploaded" | "uploading";
  by: string;
  at: string | null;
  url?: string | null;
  externalId?: string | null;
  externalState?: string | null; // draft | active | submitted
  source?: string;
};

export const UPLOAD_LOCK_MS = 10 * 60 * 1000;

export type GateResult = {
  status: "uploaded" | "ready" | "blocked" | "waiting_photos" | "price_pending";
  reasons: string[];
};

/** Flags that depend on Drive data (computed at check time, can be cleared by a reviewer). */
export function mediaFlags(rec: SkuRecord, media: SkuMedia | null): Flag[] {
  if (!media) return [];
  const out: Flag[] = [];
  if (media.photos.length === 0 && media.webp.length === 0) {
    out.push({ code: "NO_PHOTOS_IN_FOLDER", severity: "block", message: "SKU folder exists but has no photos" });
  }
  const withDims = media.photos.find((p) => p.dims);
  if (withDims?.dims && rec.widthIn && rec.lengthIn) {
    const { widthIn, lengthIn } = withDims.dims;
    const ok =
      (Math.abs(widthIn - rec.widthIn) <= 1 && Math.abs(lengthIn - rec.lengthIn) <= 1) ||
      (Math.abs(widthIn - rec.lengthIn) <= 1 && Math.abs(lengthIn - rec.widthIn) <= 1);
    if (!ok) {
      out.push({
        code: "PHOTO_SIZE_MISMATCH",
        severity: "block",
        message: `Photo filenames say ${widthIn}x${lengthIn} in, doc says ${rec.widthIn}x${rec.lengthIn} in`,
      });
    }
  }
  const orders = media.photos.map((p) => p.order).filter((o): o is number => o !== null);
  if (new Set(orders).size !== orders.length) {
    out.push({ code: "PHOTO_ORDER_DUPLICATE", severity: "warn", message: "Two photos share the same position number" });
  }
  return out;
}

export function allFlags(rec: SkuRecord, state: SkuState): Flag[] {
  return [...rec.flags, ...mediaFlags(rec, state.media)];
}

/** Can this SKU go to this platform? Order of checks = order the team fixes things. */
export function gate(rec: SkuRecord, state: SkuState, platform: Platform): GateResult {
  const done = state.platformStatus[platform];
  if (done?.status === "uploaded") {
    const what = done.externalState === "draft" ? "Draft created" : done.externalState === "submitted" ? "Submitted" : "Uploaded";
    return { status: "uploaded", reasons: [`${what} by ${done.by}`] };
  }
  if (done?.status === "uploading" && done.at && Date.now() - new Date(done.at).getTime() < UPLOAD_LOCK_MS) {
    return { status: "uploaded", reasons: [`${done.by} is uploading this right now`] };
  }

  const reasons: string[] = [];
  for (const f of allFlags(rec, state)) {
    if (f.severity === "block" && !state.resolvedFlags[f.code]) reasons.push(f.message);
  }
  if (reasons.length) return { status: "blocked", reasons };

  if (!state.media || (state.media.photos.length === 0 && state.media.webp.length === 0)) {
    return { status: "waiting_photos", reasons: ["No photo folder in Drive yet"] };
  }

  if (rec.priceOnRequest && !PLATFORM_INFO[platform].supportsPriceOnRequest) {
    return { status: "blocked", reasons: [`PUP: ${PLATFORM_INFO[platform].label} needs a price`] };
  }
  if (rec.priceNeedsApproval && !state.priceApproval) {
    return { status: "price_pending", reasons: ["VWJ: price needs Josh's confirmation"] };
  }
  return { status: "ready", reasons: [] };
}

export function effectivePrice(rec: SkuRecord, state: SkuState): number | null {
  return state.priceApproval?.usd ?? rec.priceUsd;
}
