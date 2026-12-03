import type { Platform } from "@/config/business";
import { FIRSTDIBS_CATEGORY_BY_COUNTRY, firstdibsCategoryFor, PLATFORM_INFO } from "@/config/business";
import type { SkuRecord } from "../doc/normalize";
import type { ListingPack } from "../listing/builders";
import { countryIso } from "./amazon";
import { etsyWhenMade } from "./etsy";

/**
 * What each marketplace insists on before a listing can exist, checked against this SKU.
 * API platforms (Etsy, Amazon) get re-checked by the marketplace itself on upload; this list is the quick view.
 * Sources: Etsy Open API v3 listings tutorial; Amazon SP-API product type definitions (full list fetched live);
 * Wayfair Partner Home item setup; 1stDibs and Chairish seller listing forms.
 */
export type Requirement = { label: string; ok: boolean; detail?: string };

export function requirements(platform: Platform, rec: SkuRecord, pack: ListingPack, price: number | null, photoCount: number, settings: Record<string, unknown>): Requirement[] {
  const f = Object.fromEntries(pack.fields.map((x) => [x.key, x.value]));
  const has = (k: string) => Boolean(f[k]?.trim());
  const dims = Boolean(rec.widthIn && rec.lengthIn);
  const priced = Boolean(price && price > 0);
  const maxPhotos = PLATFORM_INFO[platform].maxPhotos;
  const photos: Requirement = {
    label: maxPhotos ? `Photos (1–${maxPhotos})` : "Photos",
    ok: photoCount > 0,
    detail: photoCount ? `${Math.min(photoCount, maxPhotos ?? photoCount)} will be used${maxPhotos && photoCount > maxPhotos ? ` of ${photoCount}` : ""}` : "none in Drive yet",
  };
  const priceReq = (allowPOR: boolean): Requirement =>
    rec.priceOnRequest
      ? { label: "Price", ok: allowPOR, detail: allowPOR ? "price upon request" : "PUP SKU: this platform needs a price" }
      : { label: "Price", ok: priced, detail: priced ? `$${price!.toLocaleString()}` : "missing" };

  switch (platform) {
    case "etsy": {
      const when = etsyWhenMade(rec.circa);
      const tags = (f.tags ?? "").split(",").filter((t) => t.trim()).length;
      return [
        { label: "Title (≤140 characters)", ok: has("title") && f.title.length <= 140, detail: `${f.title?.length ?? 0} characters` },
        { label: "Description", ok: has("description") },
        priceReq(false),
        { label: "Quantity", ok: true, detail: "1" },
        { label: "Who made it", ok: true, detail: "someone else" },
        { label: "When made (vintage: 20+ years)", ok: Boolean(when), detail: when ?? (/new/i.test(rec.circa) ? "new rug: Etsy only allows vintage when made by someone else" : rec.circa) },
        { label: "Category (taxonomy)", ok: Boolean(settings.taxonomyId), detail: (settings.taxonomyPath as string) ?? "pick in Settings → Etsy" },
        { label: "Shipping profile", ok: Boolean(settings.shippingProfileId), detail: settings.shippingProfileId ? "set" : "pick in Settings → Etsy" },
        { label: "Processing profile", ok: Boolean(settings.readinessStateId), detail: settings.readinessStateId ? "set" : "pick in Settings → Etsy" },
        photos,
        { label: "Tags (up to 13)", ok: tags > 0 && tags <= 13, detail: `${tags}` },
      ];
    }
    case "amazon": {
      const iso = countryIso(rec.country);
      return [
        { label: "Item name", ok: has("title") },
        { label: "Brand", ok: Boolean(settings.brand || f.brand), detail: String(settings.brand || f.brand || "") },
        { label: "UPC/EAN or GTIN exemption", ok: Boolean(settings.gtinExempt), detail: settings.gtinExempt ? "exemption approved" : "apply in Seller Central, then tick it in Settings → Amazon" },
        { label: "Bullet points", ok: has("bullet1") },
        { label: "Description", ok: has("description") },
        priceReq(false),
        { label: "Country of origin", ok: Boolean(iso) && iso !== "IR", detail: iso === "IR" ? "Iran: needs the compliance decision" : (iso ?? `unknown: ${rec.country}`) },
        { label: "Size (length × width)", ok: dims, detail: rec.dimsFeet },
        photos,
        { label: "Seller ID & product type", ok: Boolean(settings.sellerId), detail: settings.sellerId ? String(settings.productType ?? "RUG") : "set in Settings → Amazon" },
        { label: "All other required attributes", ok: true, detail: "checked live with Amazon (Check with Amazon)" },
      ];
    }
    case "wayfair":
      return [
        { label: "Product name", ok: has("title") },
        { label: "Supplier part number", ok: true, detail: rec.sku },
        { label: "Product class", ok: true, detail: "Area Rugs" },
        { label: "Description", ok: has("description") },
        { label: "Wholesale cost", ok: false, detail: "not in the doc" },
        priceReq(false),
        { label: "Item weight", ok: false, detail: "not in the doc" },
        { label: "Carton dimensions & weight", ok: false, detail: "not in the doc" },
        { label: "Size", ok: dims, detail: rec.dimsFeet },
        { label: "Materials & construction", ok: has("materials"), detail: f.construction || undefined },
        { label: "Country of origin", ok: Boolean(rec.country), detail: rec.country },
        photos,
      ];
    case "1stdibs":
      return [
        { label: "Title", ok: has("title") },
        { label: "Description", ok: has("description") },
        priceReq(true),
        { label: "Dimensions", ok: dims, detail: rec.dimsFeet },
        { label: "Materials", ok: has("materials") },
        { label: "Place of origin", ok: has("origin") },
        { label: "Date of manufacture / period", ok: has("period") },
        (() => {
          const cat = firstdibsCategoryFor(rec.country, (settings.categoryMap as Record<string, string> | undefined) ?? FIRSTDIBS_CATEGORY_BY_COUNTRY);
          return { label: "Category (from country)", ok: Boolean(cat), detail: cat ? `${rec.country} → ${cat}` : `no rule for ${rec.country}: add it in Settings → 1stDibs, or the VA picks` };
        })(),
        { label: "Quantity / sell as", ok: true, detail: "1 · an individual item" },
        photos,
      ];
    case "chairish":
      return [
        { label: "Title", ok: has("title") },
        { label: "Category", ok: has("category") },
        { label: "Description (original copy)", ok: has("description"), detail: "rewrite: Chairish rejects copy used elsewhere" },
        priceReq(false),
        { label: "Width, depth, height", ok: dims },
        { label: "Materials", ok: has("materials") },
        { label: "Period / year made", ok: has("period") },
        { label: "Dominant color", ok: has("dominantColor") },
        { label: "Condition", ok: has("condition") },
        photos,
        { label: "Account approved for rugs", ok: true, detail: "Chairish only lets approved rug dealers list rugs" },
      ];
  }
}
