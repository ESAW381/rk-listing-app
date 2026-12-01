/**
 * Business rules you can change without touching the logic.
 * Anything marked TODO is a placeholder the team should confirm.
 */

export const PLATFORMS = ["1stdibs", "chairish", "etsy", "amazon", "wayfair"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_INFO: Record<
  Platform,
  {
    label: string;
    /** pack = team copies the prepared listing into the platform; api = app uploads (later phase) */
    mode: "pack" | "api";
    supportsPriceOnRequest: boolean;
    maxPhotos: number | null;
  }
> = {
  "1stdibs": { label: "1stDibs", mode: "pack", supportsPriceOnRequest: true, maxPhotos: null },
  chairish: { label: "Chairish", mode: "pack", supportsPriceOnRequest: false, maxPhotos: 14 },
  etsy: { label: "Etsy", mode: "pack", supportsPriceOnRequest: false, maxPhotos: 20 },
  amazon: { label: "Amazon", mode: "pack", supportsPriceOnRequest: false, maxPhotos: null },
  wayfair: { label: "Wayfair", mode: "pack", supportsPriceOnRequest: false, maxPhotos: null },
};

export const BRAND = "Rug & Kilim";

/** Etsy description closing block (your Etsy listing format). TODO: confirm processing and delivery times. */
export const ETSY_SHIPPING_LINES = [
  "🚚 Free shipping",
  "↩️ Returns accepted: buyer pays return shipping",
  "📦 Processing time: 1–3 business days", // TODO confirm
  "🗓️ Delivery: 5–10 business days after dispatch", // TODO confirm
];

/** Chairish rules carried over from the team's existing Chairish workflow. */
export const CHAIRISH_DEFAULTS = {
  category: "Rugs",
  prop65: "I don't know",
  shippingMethod: "Arrange my own shipping",
  shippingOffer: "I will offer free shipping",
  heightIn: "0.5",
};

/** Fallback Etsy tags used to top up to exactly 13. Each must be under 17 characters. */
export const ETSY_FALLBACK_TAGS = [
  "handmade rug",
  "area rug",
  "wool rug",
  "hand knotted rug",
  "living room rug",
  "bedroom rug",
  "home decor",
  "floor rug",
  "statement rug",
  "rug and kilim",
  "unique rug",
  "interior design",
  "carpet",
];

/** Iran-safe wording. Fill in replacements once the policy is confirmed; until then such SKUs stop for review. */
export const TERMINOLOGY_REPLACEMENTS: Record<string, string> = {
  // e.g. "Persian": "<approved term>",
};
