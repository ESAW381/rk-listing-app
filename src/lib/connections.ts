import { sql } from "./db";
import { hint, seal, unseal } from "./secrets";

/** What each marketplace connection stores. Secrets are encrypted; meta is plain settings. */
export type EtsySecret = { keystring: string; sharedSecret: string; accessToken?: string; refreshToken?: string; expiresAt?: number };
export type EtsyMeta = {
  shopId?: number;
  shopName?: string;
  userId?: number;
  shippingProfileId?: number;
  readinessStateId?: number;
  taxonomyId?: number;
  taxonomyPath?: string;
  publish?: "draft" | "active";
};
export type AmazonSecret = { clientId: string; clientSecret: string; refreshToken: string };
export type AmazonMeta = {
  sellerId?: string;
  marketplaceId?: string; // ATVPDKIKX0DER = amazon.com
  productType?: string; // RUG
  brand?: string;
  gtinExempt?: boolean; // approved GTIN exemption for the brand
};
export type WayfairSecret = { clientId: string; clientSecret: string };
export type WayfairMeta = { supplierId?: string; env?: "sandbox" | "production" };
export type ManualMeta = {
  newListingUrl?: string;
  /** extension publishes by itself; off = it fills everything and waits for the VA to press Publish */
  autoSubmit?: boolean;
  /** exact CSS selectors per listing field, learned from the real form (overrides label matching) */
  selectors?: Record<string, string>;
  /** text of the button that publishes, e.g. "Submit for review" */
  submitText?: string;
  /** 1stDibs: rug category to search for, by country of origin */
  categoryMap?: Record<string, string>;
};

type Shapes = {
  etsy: { secret: EtsySecret; meta: EtsyMeta };
  amazon: { secret: AmazonSecret; meta: AmazonMeta };
  wayfair: { secret: WayfairSecret; meta: WayfairMeta };
  "1stdibs": { secret: null; meta: ManualMeta };
  chairish: { secret: null; meta: ManualMeta };
};
export type ConnPlatform = keyof Shapes;

/** Vercel env vars override what's saved in Settings (useful for rotating keys without the UI). */
function envSecret(p: ConnPlatform): Record<string, string> | null {
  const e = process.env;
  if (p === "etsy" && e.ETSY_KEYSTRING && e.ETSY_SHARED_SECRET) return { keystring: e.ETSY_KEYSTRING, sharedSecret: e.ETSY_SHARED_SECRET };
  if (p === "amazon" && e.AMAZON_LWA_CLIENT_ID && e.AMAZON_LWA_CLIENT_SECRET && e.AMAZON_REFRESH_TOKEN)
    return { clientId: e.AMAZON_LWA_CLIENT_ID, clientSecret: e.AMAZON_LWA_CLIENT_SECRET, refreshToken: e.AMAZON_REFRESH_TOKEN };
  if (p === "wayfair" && e.WAYFAIR_CLIENT_ID && e.WAYFAIR_CLIENT_SECRET) return { clientId: e.WAYFAIR_CLIENT_ID, clientSecret: e.WAYFAIR_CLIENT_SECRET };
  return null;
}

export async function getConnection<P extends ConnPlatform>(p: P): Promise<{ secret: Shapes[P]["secret"] | null; meta: Shapes[P]["meta"]; source: "env" | "settings" | null }> {
  const [row] = await sql()`select secret, meta from connections where platform = ${p}`;
  const meta = ((row?.meta as object) ?? {}) as Shapes[P]["meta"];
  const env = envSecret(p);
  // Etsy OAuth tokens always live in the DB, even when the app keys come from env
  const saved = row?.secret ? unseal<Record<string, unknown>>(row.secret as Buffer) : null;
  if (env) return { secret: { ...(saved ?? {}), ...env } as Shapes[P]["secret"], meta, source: "env" };
  return { secret: saved as Shapes[P]["secret"] | null, meta, source: saved ? "settings" : null };
}

/** Merge-update: fields left empty keep their saved value, so Settings never needs to show a secret back. */
export async function saveConnection<P extends ConnPlatform>(
  p: P,
  by: string,
  patch: { secret?: Partial<NonNullable<Shapes[P]["secret"]>>; meta?: Partial<Shapes[P]["meta"]> },
) {
  const cur = await getConnection(p);
  const curSaved = cur.source === "env" ? await savedOnly(p) : (cur.secret as Record<string, unknown> | null);
  const cleaned = Object.fromEntries(Object.entries(patch.secret ?? {}).filter(([, v]) => v !== undefined && v !== ""));
  const secret = patch.secret ? { ...(curSaved ?? {}), ...cleaned } : curSaved;
  const meta = { ...(cur.meta as object), ...(patch.meta ?? {}) };
  const blob = secret && Object.keys(secret).length ? seal(secret) : null;
  await sql()`
    insert into connections (platform, secret, meta, updated_by) values (${p}, ${blob}, ${sql().json(meta as never)}, ${by})
    on conflict (platform) do update set secret = excluded.secret, meta = excluded.meta, updated_by = excluded.updated_by, updated_at = now()`;
}

async function savedOnly(p: ConnPlatform) {
  const [row] = await sql()`select secret from connections where platform = ${p}`;
  return row?.secret ? unseal<Record<string, unknown>>(row.secret as Buffer) : null;
}

export async function deleteConnection(p: ConnPlatform) {
  await sql()`delete from connections where platform = ${p}`;
}

/** Safe summary for the Settings page: never includes secret values. */
export async function connectionSummary(p: ConnPlatform) {
  const c = await getConnection(p);
  const s = (c.secret ?? {}) as Record<string, string | number | undefined>;
  const [row] = await sql()`select updated_by, updated_at from connections where platform = ${p}`;
  return {
    source: c.source,
    meta: c.meta,
    hints: Object.fromEntries(
      Object.entries(s)
        .filter(([k]) => !/token|expires/i.test(k))
        .map(([k, v]) => [k, hint(v === undefined ? null : String(v))]),
    ) as Record<string, string | null>,
    hasToken: Boolean(s.refreshToken ?? s.accessToken),
    updatedBy: row ? String(row.updated_by) : null,
    updatedAt: row ? String(row.updated_at) : null,
  };
}
