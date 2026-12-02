import type { AmazonMeta, AmazonSecret } from "../connections";
import type { SkuRecord } from "../doc/normalize";
import type { ListingPack } from "../listing/builders";

/**
 * Amazon Selling Partner API (Listings Items 2021-08-01 + Product Type Definitions 2020-09-01).
 * Auth: Login with Amazon refresh token → access token in `x-amz-access-token` (no AWS signing needed).
 * Flow: fetch the product type's JSON schema → build attributes → VALIDATION_PREVIEW → real PUT.
 */
export const SP_API = "https://sellingpartnerapi-na.amazon.com";
export const US_MARKETPLACE = "ATVPDKIKX0DER";

export class AmazonError extends Error {
  constructor(message: string, readonly status: number, readonly body?: unknown) {
    super(message);
  }
}

let cachedToken: { key: string; token: string; until: number } | null = null;

export async function lwaToken(s: AmazonSecret): Promise<string> {
  const key = `${s.clientId}:${s.refreshToken.slice(-8)}`;
  if (cachedToken?.key === key && cachedToken.until > Date.now() + 60_000) return cachedToken.token;
  const res = await fetch("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: s.refreshToken, client_id: s.clientId, client_secret: s.clientSecret }),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !json.access_token) throw new AmazonError(`Amazon sign-in failed: ${json.error_description ?? res.status}`, res.status, json);
  cachedToken = { key, token: json.access_token, until: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return json.access_token;
}

async function sp<T>(s: AmazonSecret, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${SP_API}${path}`, {
    method,
    headers: { "x-amz-access-token": await lwaToken(s), "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const msg = json.errors?.map((e: { message: string }) => e.message).join("; ") ?? text.slice(0, 300);
    throw new AmazonError(`Amazon said: ${msg}`, res.status, json);
  }
  return json as T;
}

export type ProductTypeSchema = { required: string[]; properties: Record<string, unknown> };

/** The product type's JSON schema (required attributes + allowed attributes). Amazon serves it from a signed link. */
export async function productTypeSchema(s: AmazonSecret, meta: AmazonMeta): Promise<ProductTypeSchema> {
  const q = new URLSearchParams({
    marketplaceIds: meta.marketplaceId ?? US_MARKETPLACE,
    requirements: "LISTING",
    requirementsEnforced: "ENFORCED",
    locale: "en_US",
  });
  if (meta.sellerId) q.set("sellerId", meta.sellerId);
  const def = await sp<{ schema: { link: { resource: string } } }>(s, "GET", `/definitions/2020-09-01/productTypes/${meta.productType ?? "RUG"}?${q}`);
  const res = await fetch(def.schema.link.resource);
  if (!res.ok) throw new AmazonError("Couldn't download Amazon's product type schema.", res.status);
  const schema = (await res.json()) as { required?: string[]; properties?: Record<string, unknown> };
  return { required: schema.required ?? [], properties: schema.properties ?? {} };
}

export async function searchProductTypes(s: AmazonSecret, meta: AmazonMeta, keywords = "rug") {
  const q = new URLSearchParams({ keywords, marketplaceIds: meta.marketplaceId ?? US_MARKETPLACE });
  return sp<{ productTypes: { name: string; displayName?: string }[] }>(s, "GET", `/definitions/2020-09-01/productTypes?${q}`);
}

// ---------- attribute mapping ----------

const ISO: Record<string, string> = {
  india: "IN", pakistan: "PK", turkey: "TR", "türkiye": "TR", afghanistan: "AF", china: "CN", tibet: "CN", nepal: "NP",
  france: "FR", morocco: "MA", azerbaijan: "AZ", armenia: "AM", egypt: "EG", romania: "RO", spain: "ES", belgium: "BE",
  iran: "IR", persia: "IR", caucasus: "AZ", "united states": "US", usa: "US", england: "GB", "united kingdom": "GB",
  ireland: "IE", portugal: "PT", italy: "IT", greece: "GR", bulgaria: "BG", uzbekistan: "UZ", turkmenistan: "TM", russia: "RU",
};
export const countryIso = (c: string) => ISO[c.trim().toLowerCase()] ?? null;

export function rugShape(w: number | null, l: number | null): string {
  if (!w || !l) return "Rectangular";
  const r = Math.max(w, l) / Math.min(w, l);
  if (r < 1.05) return "Square";
  if (r >= 2.5) return "Runner";
  return "Rectangular";
}

type Attr = Record<string, unknown>[];

export type AmazonPlan = { body: { productType: string; requirements: "LISTING"; attributes: Record<string, Attr> }; problems: string[]; missingRequired: string[] };

/**
 * Builds the putListingsItem body. Only attributes the product type actually defines are sent;
 * required attributes we can't fill from the doc are reported by name, so nobody has to guess.
 */
export function amazonPlan(
  rec: SkuRecord,
  pack: ListingPack,
  price: number | null,
  meta: AmazonMeta,
  imageUrls: string[],
  schema: ProductTypeSchema | null,
): AmazonPlan {
  const mp = meta.marketplaceId ?? US_MARKETPLACE;
  const f = Object.fromEntries(pack.fields.map((x) => [x.key, x.value]));
  const text = (value: string): Attr => [{ value, language_tag: "en_US", marketplace_id: mp }];
  const problems: string[] = [];
  const brand = meta.brand || f.brand;
  const iso = countryIso(rec.country);

  if (rec.priceOnRequest) problems.push("Amazon has no price-on-request option (PUP SKU).");
  if (!price || price <= 0) problems.push("No price.");
  if (!meta.gtinExempt) problems.push("Amazon needs a UPC/EAN or an approved GTIN exemption for the brand. Turn on “GTIN exemption approved” in Settings → Amazon once you have it.");
  if (!iso) problems.push(`Unknown country code for "${rec.country}".`);
  if (iso === "IR") problems.push("Country of origin is Iran; settle the Iran wording/compliance policy before listing on Amazon.");
  if (!imageUrls.length) problems.push("No photos.");

  const bullets = ["bullet1", "bullet2", "bullet3", "bullet4", "bullet5"].map((k) => f[k]).filter(Boolean);
  const all: Record<string, Attr> = {
    item_name: text(f.title ?? rec.thirdPartyTitle),
    brand: text(brand),
    manufacturer: text(brand),
    supplier_declared_has_product_identifier_exemption: [{ value: Boolean(meta.gtinExempt), marketplace_id: mp }],
    product_description: text(f.description ?? ""),
    bullet_point: bullets.map((b) => ({ value: b, language_tag: "en_US", marketplace_id: mp })),
    condition_type: [{ value: "new_new", marketplace_id: mp }],
    country_of_origin: iso ? [{ value: iso, marketplace_id: mp }] : [],
    material: text(f.material ?? rec.content),
    color: text(f.color || rec.colors[0] || ""),
    size: text(rec.dimsFeet),
    item_shape: text(rugShape(rec.widthIn, rec.lengthIn)),
    number_of_items: [{ value: 1, marketplace_id: mp }],
    part_number: [{ value: rec.sku, marketplace_id: mp }],
    model_number: [{ value: rec.sku, marketplace_id: mp }],
    supplier_declared_dg_hz_regulation: [{ value: "not_applicable", marketplace_id: mp }],
    batteries_required: [{ value: false, marketplace_id: mp }],
    fulfillment_availability: [{ fulfillment_channel_code: "DEFAULT", quantity: 1 }],
    purchasable_offer: price ? [{ marketplace_id: mp, currency: "USD", our_price: [{ schedule: [{ value_with_tax: price }] }] }] : [],
    list_price: price ? [{ marketplace_id: mp, currency: "USD", value_with_tax: price }] : [],
  };
  if (rec.widthIn && rec.lengthIn) {
    const dims = { length: { value: rec.lengthIn, unit: "inches" }, width: { value: rec.widthIn, unit: "inches" }, marketplace_id: mp };
    all.item_length_width = [dims];
    all.item_dimensions = [{ ...dims, height: { value: 0.5, unit: "inches" } }];
  }
  imageUrls.slice(0, 9).forEach((url, i) => {
    all[i === 0 ? "main_product_image_locator" : `other_product_image_locator_${i}`] = [{ media_location: url, marketplace_id: mp }];
  });

  const nonEmpty = Object.fromEntries(Object.entries(all).filter(([, v]) => v.length > 0));
  const attributes = schema ? Object.fromEntries(Object.entries(nonEmpty).filter(([k]) => k in schema.properties)) : nonEmpty;
  const missingRequired = schema ? schema.required.filter((k) => !(k in attributes) && !OFFER_ONLY.has(k)) : [];
  return { body: { productType: meta.productType ?? "RUG", requirements: "LISTING", attributes }, problems, missingRequired };
}

// identifiers Amazon only needs when there's no exemption
const OFFER_ONLY = new Set(["externally_assigned_product_identifier", "merchant_suggested_asin"]);

export type AmazonIssue = { code: string; message: string; severity: "ERROR" | "WARNING" | "INFO"; attributeNames?: string[] };
export type AmazonPutResult = { sku: string; status: "ACCEPTED" | "INVALID" | "VALID"; submissionId: string; issues: AmazonIssue[] };

export async function putListing(s: AmazonSecret, meta: AmazonMeta, sku: string, body: AmazonPlan["body"], preview: boolean) {
  if (!meta.sellerId) throw new AmazonError("Set the Amazon seller ID in Settings → Amazon.", 400);
  const q = new URLSearchParams({ marketplaceIds: meta.marketplaceId ?? US_MARKETPLACE, issueLocale: "en_US" });
  if (preview) q.set("mode", "VALIDATION_PREVIEW");
  return sp<AmazonPutResult>(s, "PUT", `/listings/2021-08-01/items/${encodeURIComponent(meta.sellerId)}/${encodeURIComponent(sku)}?${q}`, body);
}

export const amazonSellerCentralUrl = (sku: string) =>
  `https://sellercentral.amazon.com/myinventory/inventory?searchField=all&searchTerm=${encodeURIComponent(sku)}`;
