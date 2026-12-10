/**
 * Business rules you can change without touching the logic.
 * Anything marked TODO is a placeholder the team should confirm.
 */

/**
 * How photos are prepared per marketplace. 1stDibs rejects the 16–22 MB masters, so it gets the masters
 * themselves (not Drive's thumbnails) resized to fit inside 2500 × 2500 px as high-quality JPEG.
 */
export type PhotoProfile = { maxPx: number; quality: number; fromOriginal: boolean };
export const PHOTO_PROFILES: Partial<Record<string, PhotoProfile>> & { default: PhotoProfile } = {
  default: { maxPx: 3000, quality: 88, fromOriginal: false },
  "1stdibs": { maxPx: 2500, quality: 92, fromOriginal: true },
};
export const photoProfile = (platform: string): PhotoProfile => PHOTO_PROFILES[platform] ?? PHOTO_PROFILES.default;

export const PLATFORMS = ["1stdibs", "chairish", "etsy", "amazon", "wayfair"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_INFO: Record<
  Platform,
  {
    label: string;
    /** pack = team pastes the prepared listing; api = the app uploads through the marketplace API */
    mode: "pack" | "api";
    supportsPriceOnRequest: boolean;
    maxPhotos: number | null;
  }
> = {
  "1stdibs": { label: "1stDibs", mode: "pack", supportsPriceOnRequest: true, maxPhotos: null },
  chairish: { label: "Chairish", mode: "pack", supportsPriceOnRequest: false, maxPhotos: 14 },
  etsy: { label: "Etsy", mode: "api", supportsPriceOnRequest: false, maxPhotos: 20 },
  amazon: { label: "Amazon", mode: "api", supportsPriceOnRequest: false, maxPhotos: 9 },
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
  /** Reserve: offers at or above (price − 10%) are accepted automatically. */
  reserveDiscountPct: 10,
  /** Trade discount shown to registered design professionals. */
  tradeDiscountPct: 20,
};

/**
 * Chairish's "fits into a box" limit is 108" in length. A rug ships rolled, so the package is as long as the rug's
 * shorter side; anything wider than 108" on both sides is "too big to fit into a box".
 */
export function chairishFitsInBox(widthIn: number | null, lengthIn: number | null): boolean {
  if (!widthIn || !lengthIn) return true;
  return Math.min(widthIn, lengthIn) <= 108;
}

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

/**
 * 1stDibs "Create Listing" step: the rug category comes from the rug's country (business rule set by Dijas, Dec 2026).
 * Turkey, Belgium and Europe were added as the obvious matches; India and Uzbekistan are open questions, so the VA picks.
 * Editable in Settings → 1stDibs; the saved list replaces this one.
 */
/** 1stDibs "Date of Manufacture" for a new (modern) rug, as the team enters it; Period is then "2010-". */
export const FIRSTDIBS_NEW_DATE = "2010";
/** 1stDibs listing defaults, as the team fills them (net price = list price − this %). */
export const FIRSTDIBS_DEFAULTS = {
  netDiscountPct: 25,
  handlingTime: "3 Business Days",
  measurementUnit: "Inches (in)",
  referenceSuffix: " Rug&Kilim", // "38448 Rug&Kilim"
};

export const FIRSTDIBS_CATEGORY_BY_COUNTRY: Record<string, string> = {
  Spain: "Europe",
  Sweden: "Europe",
  Persia: "Turkey",
  France: "Europe",
  Morocco: "Africa",
  Portugal: "Europe",
  Iran: "Turkey",
  Afghanistan: "Turkish",
  Netherlands: "Europe",
  Germany: "Europe",
  USA: "North America",
  India: "India", // → "Indian Rugs"
  Turkey: "Turkey",
  Belgium: "Europe",
  Europe: "Europe",
};

export function firstdibsCategoryFor(country: string, map: Record<string, string> = FIRSTDIBS_CATEGORY_BY_COUNTRY): string | null {
  const c = country.trim().toLowerCase();
  const hit = Object.entries(map).find(([k]) => k.trim().toLowerCase() === c);
  return hit ? hit[1] : null;
}

/** "Spain = Europe" / "Spain, Europe" lines ⇄ map, for the Settings textarea. */
export function parseCategoryMap(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([^=,\t]+?)\s*[=,\t]\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
export const formatCategoryMap = (m: Record<string, string>) => Object.entries(m).map(([k, v]) => `${k} = ${v}`).join("\n");
