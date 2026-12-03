"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/session";
import { canManageConnections } from "@/lib/auth";
import { deleteConnection, getConnection, saveConnection, type ConnPlatform } from "@/lib/connections";
import { logEvent, setAppState } from "@/lib/repo";
import { parseCategoryMap } from "@/config/business";
import { signExtToken } from "@/lib/secrets";
import { etsyClient, rugCategories } from "@/lib/platforms/etsy";
import { lwaToken, searchProductTypes, US_MARKETPLACE } from "@/lib/platforms/amazon";
import { wayfairPing } from "@/lib/platforms/wayfair";

export type ConnResult = { ok: boolean; message: string };

async function admin() {
  const me = await requireMember();
  if (!canManageConnections(me)) throw new Error("Only admins can change marketplace connections.");
  return me;
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const done = (message: string, ok = true): ConnResult => {
  revalidatePath("/settings");
  return { ok, message };
};

// ---------- Etsy ----------

export async function saveEtsyKeysAction(form: FormData): Promise<ConnResult> {
  const me = await admin();
  const keystring = str(form, "keystring");
  const sharedSecret = str(form, "sharedSecret");
  const cur = await getConnection("etsy");
  if (!keystring && !cur.secret?.keystring) return { ok: false, message: "Paste the Etsy keystring." };
  if (!sharedSecret && !cur.secret?.sharedSecret) return { ok: false, message: "Paste the Etsy shared secret." };
  await saveConnection("etsy", me, { secret: { keystring, sharedSecret } });
  await logEvent(me, "connection_saved", null, { platform: "etsy" });
  return done("Saved. Now press Connect Etsy shop.");
}

export type EtsyOptions = {
  shipping: { id: number; title: string }[];
  readiness: { id: number; label: string }[];
  categories: { id: number; path: string }[];
};

export async function etsyOptionsAction(): Promise<{ ok: true; options: EtsyOptions } | { ok: false; message: string }> {
  const me = await requireMember();
  const c = await getConnection("etsy");
  if (!c.secret?.keystring || !c.meta.shopId) return { ok: false, message: "Connect the Etsy shop first." };
  try {
    const client = etsyClient(c.secret, (t) => saveConnection("etsy", me, { secret: t }));
    const [ship, ready, tax] = await Promise.all([client.shippingProfiles(c.meta.shopId), client.readinessStates(c.meta.shopId), client.taxonomy()]);
    return {
      ok: true,
      options: {
        shipping: ship.results.map((s) => ({ id: s.shipping_profile_id, title: s.title })),
        readiness: ready.results.map((r) => ({
          id: r.readiness_state_id,
          label: `${r.readiness_state === "made_to_order" ? "Made to order" : "Ready to ship"}${r.min_processing_time ? `, ${r.min_processing_time}–${r.max_processing_time} ${r.processing_time_unit ?? "days"}` : ""}`,
        })),
        categories: rugCategories(tax.results),
      },
    };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function saveEtsySettingsAction(form: FormData): Promise<ConnResult> {
  const me = await admin();
  const num = (k: string) => (str(form, k) ? Number(str(form, k)) : undefined);
  await saveConnection("etsy", me, {
    meta: {
      shippingProfileId: num("shippingProfileId"),
      readinessStateId: num("readinessStateId"),
      taxonomyId: num("taxonomyId"),
      taxonomyPath: str(form, "taxonomyPath") || undefined,
      publish: str(form, "publish") === "active" ? "active" : "draft",
    },
  });
  return done("Etsy listing settings saved.");
}

// ---------- Amazon ----------

export async function saveAmazonAction(form: FormData): Promise<ConnResult> {
  const me = await admin();
  await saveConnection("amazon", me, {
    secret: { clientId: str(form, "clientId"), clientSecret: str(form, "clientSecret"), refreshToken: str(form, "refreshToken") },
    meta: {
      sellerId: str(form, "sellerId") || undefined,
      marketplaceId: US_MARKETPLACE,
      productType: (str(form, "productType") || "RUG").toUpperCase(),
      brand: str(form, "brand") || undefined,
      gtinExempt: form.get("gtinExempt") === "on",
    },
  });
  await logEvent(me, "connection_saved", null, { platform: "amazon" });
  const c = await getConnection("amazon");
  if (!c.secret?.clientId || !c.secret.clientSecret || !c.secret.refreshToken) return done("Saved. Add the remaining keys to test the connection.", false);
  try {
    await lwaToken(c.secret);
    const types = await searchProductTypes(c.secret, c.meta);
    const names = types.productTypes.map((t) => t.name);
    const pt = c.meta.productType ?? "RUG";
    return done(
      names.includes(pt)
        ? `Connected to Amazon. Product type ${pt} is available.`
        : `Connected, but product type ${pt} wasn't found for rugs. Amazon suggests: ${names.slice(0, 6).join(", ") || "none"}.`,
      names.includes(pt),
    );
  } catch (e) {
    return done(`Saved, but the test failed: ${(e as Error).message}`, false);
  }
}

// ---------- Wayfair ----------

export async function saveWayfairAction(form: FormData): Promise<ConnResult> {
  const me = await admin();
  await saveConnection("wayfair", me, {
    secret: { clientId: str(form, "clientId"), clientSecret: str(form, "clientSecret") },
    meta: { supplierId: str(form, "supplierId") || undefined, env: str(form, "env") === "production" ? "production" : "sandbox" },
  });
  await logEvent(me, "connection_saved", null, { platform: "wayfair" });
  const c = await getConnection("wayfair");
  if (!c.secret?.clientId || !c.secret.clientSecret) return done("Saved. Add both keys to test.", false);
  try {
    return done(await wayfairPing(c.secret, c.meta));
  } catch (e) {
    return done(`Saved, but the test failed: ${(e as Error).message}`, false);
  }
}

// ---------- 1stDibs / Chairish (no API: just where the "Open" button goes) ----------

export async function saveManualAction(platform: "1stdibs" | "chairish", form: FormData): Promise<ConnResult> {
  const me = await admin();
  const url = str(form, "newListingUrl");
  const site = platform === "1stdibs" ? "1stdibs" : "chairish";
  if (url && !new RegExp(`^https://([a-z0-9-]+\\.)*${site}\\.com/`, "i").test(url))
    return { ok: false, message: `That's not a ${platform === "1stdibs" ? "1stDibs" : "Chairish"} address. Start a new listing on ${platform === "1stdibs" ? "1stdibs.com" : "chairish.com"} and copy the address from that tab.` };
  await saveConnection(platform, me, {
    meta: {
      newListingUrl: url || undefined,
      autoSubmit: form.get("autoSubmit") === "on",
      submitText: str(form, "submitText") || undefined,
      ...(platform === "1stdibs" && form.has("categoryMap") ? { categoryMap: parseCategoryMap(String(form.get("categoryMap"))) } : {}),
    },
  });
  return done("Saved.");
}

export async function disconnectAction(platform: ConnPlatform): Promise<ConnResult> {
  const me = await admin();
  await deleteConnection(platform);
  await logEvent(me, "connection_removed", null, { platform });
  return done("Removed.");
}

// ---------- Chrome extension ----------

/** A pairing code for the signed-in member's own browser. Shown once; works until revoked. */
export async function createExtTokenAction(): Promise<{ ok: true; token: string } | { ok: false; message: string }> {
  const me = await requireMember();
  await logEvent(me, "extension_paired", null, {});
  return { ok: true, token: signExtToken(me) };
}

export async function revokeExtTokensAction(): Promise<ConnResult> {
  const me = await admin();
  await setAppState("ext_revoked_before", { at: Date.now(), by: me });
  await logEvent(me, "extensions_revoked", null, {});
  return done("All paired extensions are disconnected. Each VA needs a new pairing code.");
}
