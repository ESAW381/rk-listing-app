import crypto from "node:crypto";
import type { EtsyMeta, EtsySecret } from "../connections";
import type { SkuRecord } from "../doc/normalize";
import type { ListingPack } from "../listing/builders";

/**
 * Etsy Open API v3.
 * Docs: https://developers.etsy.com/documentation/tutorials/listings
 * Every call needs `x-api-key: keystring:shared_secret` plus an OAuth bearer token (scopes listings_r listings_w shops_r).
 */
export const ETSY_API = "https://api.etsy.com/v3";
export const ETSY_SCOPES = "listings_r listings_w shops_r";

export class EtsyError extends Error {
  constructor(message: string, readonly status: number, readonly body?: unknown) {
    super(message);
  }
}

// ---------- OAuth (authorization code + PKCE) ----------

/** Must be registered exactly in the Etsy app's settings ("Callback URLs"). */
export const etsyRedirectUri = (req: Request) => `${process.env.APP_URL ?? new URL(req.url).origin}/api/connect/etsy/callback`;

export function pkcePair() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, state: crypto.randomBytes(16).toString("base64url") };
}

export function authorizeUrl(keystring: string, redirectUri: string, challenge: string, state: string) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: keystring,
    redirect_uri: redirectUri,
    scope: ETSY_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `https://www.etsy.com/oauth/connect?${q}`;
}

type TokenResponse = { access_token: string; refresh_token: string; expires_in: number };

async function tokenRequest(body: Record<string, string>): Promise<Pick<EtsySecret, "accessToken" | "refreshToken" | "expiresAt">> {
  const res = await fetch(`${ETSY_API}/public/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const json = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & { error_description?: string; error?: string };
  if (!res.ok || !json.access_token) throw new EtsyError(`Etsy sign-in failed: ${json.error_description ?? json.error ?? res.status}`, res.status, json);
  return { accessToken: json.access_token, refreshToken: json.refresh_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
}

export function exchangeCode(keystring: string, redirectUri: string, code: string, verifier: string) {
  return tokenRequest({ grant_type: "authorization_code", client_id: keystring, redirect_uri: redirectUri, code, code_verifier: verifier });
}

// ---------- client ----------

/**
 * Small Etsy client. `onTokens` persists refreshed tokens (Etsy rotates the refresh token on every refresh;
 * access tokens last an hour, refresh tokens 90 days).
 */
export function etsyClient(secret: EtsySecret, onTokens: (t: Partial<EtsySecret>) => Promise<void>) {
  let s = { ...secret };
  const apiKey = `${s.keystring}:${s.sharedSecret}`;

  async function token() {
    if (!s.refreshToken && !s.accessToken) throw new EtsyError("Etsy shop isn't connected yet. Settings → Etsy → Connect shop.", 401);
    if (!s.accessToken || !s.expiresAt || s.expiresAt < Date.now() + 60_000) {
      if (!s.refreshToken) throw new EtsyError("Etsy sign-in expired. Settings → Etsy → Connect shop again.", 401);
      const t = await tokenRequest({ grant_type: "refresh_token", client_id: s.keystring, refresh_token: s.refreshToken });
      s = { ...s, ...t };
      await onTokens(t);
    }
    return s.accessToken!;
  }

  async function call<T>(method: string, path: string, body?: { form?: Record<string, string>; json?: unknown; multipart?: FormData }): Promise<T> {
    const headers: Record<string, string> = { "x-api-key": apiKey, authorization: `Bearer ${await token()}` };
    let payload: BodyInit | undefined;
    if (body?.form) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      payload = new URLSearchParams(body.form);
    } else if (body?.json !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body.json);
    } else if (body?.multipart) payload = body.multipart;
    const res = await fetch(`${ETSY_API}/application${path}`, { method, headers, body: payload });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) throw new EtsyError(`Etsy said: ${json.error ?? text.slice(0, 300) ?? res.status}`, res.status, json);
    return json as T;
  }

  return {
    me: () => call<{ user_id: number; shop_id: number }>("GET", "/users/me"),
    shop: (shopId: number) => call<{ shop_id: number; shop_name: string }>("GET", `/shops/${shopId}`),
    shippingProfiles: (shopId: number) =>
      call<{ results: { shipping_profile_id: number; title: string }[] }>("GET", `/shops/${shopId}/shipping-profiles`),
    readinessStates: (shopId: number) =>
      call<{ results: { readiness_state_id: number; readiness_state: string; min_processing_time?: number; max_processing_time?: number; processing_time_unit?: string }[] }>(
        "GET",
        `/shops/${shopId}/readiness-state-definitions`,
      ),
    taxonomy: () => call<{ results: TaxonomyNode[] }>("GET", "/seller-taxonomy/nodes"),
    createDraft: (shopId: number, form: Record<string, string>) =>
      call<{ listing_id: number; state: string; url?: string }>("POST", `/shops/${shopId}/listings?legacy=false`, { form }),
    uploadImage: (shopId: number, listingId: number, jpg: Buffer, rank: number, alt: string) => {
      const fd = new FormData();
      fd.set("image", new Blob([new Uint8Array(jpg)], { type: "image/jpeg" }), `${rank}.jpg`);
      fd.set("rank", String(rank));
      if (alt) fd.set("alt_text", alt.slice(0, 250));
      return call<{ listing_image_id: number }>("POST", `/shops/${shopId}/listings/${listingId}/images`, { multipart: fd });
    },
    setInventory: (listingId: number, sku: string, price: number, readinessStateId: number) =>
      call("PUT", `/listings/${listingId}/inventory?legacy=false`, {
        json: {
          products: [{ sku, property_values: [], offerings: [{ price, quantity: 1, is_enabled: true, readiness_state_id: readinessStateId }] }],
          price_on_property: [],
          quantity_on_property: [],
          sku_on_property: [],
          readiness_state_on_property: [],
        },
      }),
    activate: (shopId: number, listingId: number) =>
      call<{ listing_id: number; state: string; url?: string }>("PATCH", `/shops/${shopId}/listings/${listingId}?legacy=false`, { form: { state: "active" } }),
    deleteListing: (listingId: number) => call("DELETE", `/listings/${listingId}`),
  };
}
export type EtsyClient = ReturnType<typeof etsyClient>;
export type TaxonomyNode = { id: number; name: string; level?: number; full_path_taxonomy_ids?: number[]; children: TaxonomyNode[] };

/** Category options for the Settings dropdown: every node whose name mentions rugs, with its path. */
export function rugCategories(nodes: TaxonomyNode[], path: string[] = []): { id: number; path: string }[] {
  const out: { id: number; path: string }[] = [];
  for (const n of nodes) {
    const p = [...path, n.name];
    if (/\brugs?\b/i.test(n.name)) out.push({ id: n.id, path: p.join(" › ") });
    out.push(...rugCategories(n.children ?? [], p));
  }
  return out;
}

// ---------- listing mapping ----------

/**
 * Etsy's "when was it made". Items made by someone else must be vintage (20+ years old), so only decades
 * before the 2000s map automatically; Etsy's recent buckets ("2020_2026" etc.) shift every year.
 */
export function etsyWhenMade(circa: string): string | null {
  const m = circa.match(/\b(\d{4})\b/);
  if (!m) return null;
  const y = Number(m[1]);
  if (y < 1700) return "before_1700";
  if (y < 1800) return "1700s";
  if (y < 1900) return "1800s";
  if (y < 2000) return `${Math.floor(y / 10) * 10}s`;
  return null;
}

export type EtsyPlan = { form: Record<string, string>; problems: string[] };

/** Builds the createDraftListing body from the Etsy listing pack and lists anything that stops the upload. */
export function etsyPlan(rec: SkuRecord, pack: ListingPack, price: number | null, meta: EtsyMeta, photoCount: number): EtsyPlan {
  const f = Object.fromEntries(pack.fields.map((x) => [x.key, x.value]));
  const problems: string[] = [];
  const whenMade = etsyWhenMade(rec.circa);
  if (rec.priceOnRequest) problems.push("Etsy has no price-on-request option (PUP SKU).");
  if (!price || price <= 0) problems.push("No price.");
  if (!whenMade)
    problems.push(
      /new/i.test(rec.circa)
        ? "Etsy only allows items made by someone else when they are vintage (20+ years old). This rug is new."
        : `Can't map "${rec.circa}" to Etsy's "when was it made".`,
    );
  if (!meta.taxonomyId) problems.push("Pick the Etsy category in Settings → Etsy.");
  if (!meta.shippingProfileId) problems.push("Pick the Etsy shipping profile in Settings → Etsy.");
  if (!meta.readinessStateId) problems.push("Pick the Etsy processing profile in Settings → Etsy.");
  if (photoCount === 0) problems.push("No photos.");
  if ((f.title ?? "").length > 140) problems.push("Title is over 140 characters.");
  const tags = (f.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  if (tags.some((t) => t.length > 20)) problems.push("A tag is over 20 characters.");
  if (tags.length > 13) problems.push("More than 13 tags.");

  const form: Record<string, string> = {
    quantity: "1",
    title: f.title ?? rec.thirdPartyTitle,
    description: f.description ?? "",
    price: String(price ?? 0),
    who_made: "someone_else",
    when_made: whenMade ?? "",
    taxonomy_id: String(meta.taxonomyId ?? ""),
    shipping_profile_id: String(meta.shippingProfileId ?? ""),
    readiness_state_id: String(meta.readinessStateId ?? ""),
    is_supply: "false",
    type: "physical",
  };
  if (tags.length) form.tags = tags.join(",");
  const materials = (f.materials ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  if (materials.length) form.materials = materials.join(",");
  if (rec.widthIn && rec.lengthIn) {
    form.item_width = String(rec.widthIn);
    form.item_length = String(rec.lengthIn);
    form.item_dimensions_unit = "in";
  }
  return { form, problems };
}

export const etsyEditUrl = (listingId: number) => `https://www.etsy.com/your/shops/me/listing-editor/edit/${listingId}`;
