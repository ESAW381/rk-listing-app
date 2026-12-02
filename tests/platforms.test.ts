import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { seal, unseal, signLink, verifyLink } from "@/lib/secrets";
import { etsyClient, etsyPlan, etsyWhenMade, rugCategories } from "@/lib/platforms/etsy";
import { amazonPlan, countryIso, rugShape } from "@/lib/platforms/amazon";
import { requirements } from "@/lib/platforms/requirements";
import { buildPack } from "@/lib/listing/builders";
import type { SkuRecord } from "@/lib/doc/normalize";

beforeAll(() => {
  process.env.APP_SECRET ??= "test-secret-test-secret";
});
afterEach(() => vi.unstubAllGlobals());

const rec = (o: Partial<SkuRecord> = {}): SkuRecord =>
  ({
    sku: "36071", batchHeader: null, group: null, note: "", widthIn: 60, lengthIn: 96, dimsFeet: `5' x 8'`, dimsRaw: "", priceRaw: "", priceUsd: 2700,
    priceTag: null, priceNeedsApproval: false, priceOnRequest: false, country: "Afghanistan", circa: "1950-1959", content: "Wool", colors: ["Red", "Blue"],
    sparsColors: [], classifications: ["Tribal"], mainCategory: "Tribal", subcategories: "", altText: "Vintage tribal rug", thirdPartyTitle: "Vintage Afghan Tribal Rug, 1950s",
    websiteTitle: "", description: "A fine rug.\nOn the Design:\nBold medallions.\nCondition:\nGood.", footer: "",
    seo: { focusKeyphrase: "afghan rug", metaTitle: "", slug: "", metaDescription: "", keyphraseSynonyms: "", related: [], synonyms: [] },
    statusHistory: [], flags: [], fields: {}, ...o,
  }) as SkuRecord;

describe("secrets", () => {
  it("round-trips and refuses tampered data", () => {
    const b = seal({ k: "abc" });
    expect(unseal(b)).toEqual({ k: "abc" });
    b[b.length - 1] ^= 1;
    expect(() => unseal(b)).toThrow();
    expect(b.includes(Buffer.from("abc"))).toBe(false);
  });
  it("signed links expire and are bound to the file", () => {
    const { e, s } = signLink("file1", 60);
    expect(verifyLink("file1", e, s)).toBe(true);
    expect(verifyLink("file2", e, s)).toBe(false);
    expect(verifyLink("file1", String(Number(e) - 120), s)).toBe(false);
  });
});

describe("Etsy mapping", () => {
  it("maps circa to Etsy's when_made and refuses new rugs", () => {
    expect(etsyWhenMade("1950-1959")).toBe("1950s");
    expect(etsyWhenMade("1850-1859")).toBe("1800s");
    expect(etsyWhenMade("1720-1729")).toBe("1700s");
    expect(etsyWhenMade("1600-1699")).toBe("before_1700");
    expect(etsyWhenMade("New")).toBeNull();
  });

  it("builds the draft body and lists what's missing", () => {
    const r = rec();
    const pack = buildPack(r, "etsy", 2700);
    const none = etsyPlan(r, pack, 2700, {}, 5);
    expect(none.problems).toEqual(expect.arrayContaining([expect.stringMatching(/category/), expect.stringMatching(/shipping/), expect.stringMatching(/processing/)]));
    const ok = etsyPlan(r, pack, 2700, { taxonomyId: 1, shippingProfileId: 2, readinessStateId: 3 }, 5);
    expect(ok.problems).toEqual([]);
    expect(ok.form).toMatchObject({ who_made: "someone_else", when_made: "1950s", price: "2700", quantity: "1", taxonomy_id: "1", item_dimensions_unit: "in" });
    expect(ok.form.tags.split(",").length).toBeLessThanOrEqual(13);
    const fresh = etsyPlan(rec({ circa: "New" }), pack, 2700, { taxonomyId: 1, shippingProfileId: 2, readinessStateId: 3 }, 5);
    expect(fresh.problems[0]).toMatch(/vintage/);
    expect(etsyPlan(rec({ priceOnRequest: true }), pack, null, {}, 5).problems[0]).toMatch(/price-on-request/);
  });

  it("finds rug categories in the taxonomy tree", () => {
    const tree = [{ id: 1, name: "Home & Living", children: [{ id: 2, name: "Floor & Rugs", children: [{ id: 3, name: "Rugs", children: [] }] }] }];
    expect(rugCategories(tree)).toEqual([
      { id: 2, path: "Home & Living › Floor & Rugs" },
      { id: 3, path: "Home & Living › Floor & Rugs › Rugs" },
    ]);
  });

  it("client sends the API key + bearer token and refreshes an expired token", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/public/oauth/token")) return new Response(JSON.stringify({ access_token: "9.new", refresh_token: "r2", expires_in: 3600 }));
      return new Response(JSON.stringify({ listing_id: 555, state: "draft" }), { status: 201 });
    }));
    const saved = vi.fn(async () => {});
    const c = etsyClient({ keystring: "KS", sharedSecret: "SS", accessToken: "9.old", refreshToken: "r1", expiresAt: Date.now() - 1 }, saved);
    const r = await c.createDraft(77, { title: "T", tags: "a,b" });
    expect(r.listing_id).toBe(555);
    expect(String(calls[0].init.body)).toContain("grant_type=refresh_token");
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ accessToken: "9.new", refreshToken: "r2" }));
    const h = calls[1].init.headers as Record<string, string>;
    expect(calls[1].url).toBe("https://api.etsy.com/v3/application/shops/77/listings?legacy=false");
    expect(h["x-api-key"]).toBe("KS:SS");
    expect(h.authorization).toBe("Bearer 9.new");
    expect(String(calls[1].init.body)).toBe("title=T&tags=a%2Cb");
  });

  it("turns Etsy errors into readable messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Invalid shipping_profile_id" }), { status: 400 })));
    const c = etsyClient({ keystring: "K", sharedSecret: "S", accessToken: "1.a", refreshToken: "r", expiresAt: Date.now() + 3600_000 }, async () => {});
    await expect(c.createDraft(1, {})).rejects.toThrow("Etsy said: Invalid shipping_profile_id");
  });
});

describe("Amazon mapping", () => {
  const schema = {
    required: ["item_name", "brand", "product_description", "country_of_origin", "item_package_weight"],
    properties: Object.fromEntries(["item_name", "brand", "product_description", "bullet_point", "country_of_origin", "purchasable_offer", "main_product_image_locator", "item_package_weight", "supplier_declared_has_product_identifier_exemption"].map((k) => [k, {}])),
  };
  it("sends only attributes the product type defines and names the required ones the doc lacks", () => {
    const r = rec();
    const plan = amazonPlan(r, buildPack(r, "amazon", 2700), 2700, { gtinExempt: true, brand: "Rug & Kilim" }, ["https://x/img1"], schema);
    expect(Object.keys(plan.body.attributes).sort()).toEqual(
      ["brand", "bullet_point", "country_of_origin", "item_name", "main_product_image_locator", "product_description", "purchasable_offer", "supplier_declared_has_product_identifier_exemption"].sort(),
    );
    expect(plan.missingRequired).toEqual(["item_package_weight"]);
    expect(plan.problems).toEqual([]);
    expect(plan.body.attributes.country_of_origin[0]).toMatchObject({ value: "AF" });
    expect(plan.body.attributes.purchasable_offer[0]).toMatchObject({ currency: "USD", our_price: [{ schedule: [{ value_with_tax: 2700 }] }] });
  });
  it("flags PUP, missing GTIN exemption and Iranian origin", () => {
    const r = rec({ priceOnRequest: true, country: "Persia" });
    const p = amazonPlan(r, buildPack(r, "amazon", null), null, {}, [], null).problems.join(" ");
    expect(p).toMatch(/price-on-request/);
    expect(p).toMatch(/GTIN exemption/);
    expect(p).toMatch(/Iran/);
  });
  it("helpers", () => {
    expect(countryIso("Pakistan")).toBe("PK");
    expect(rugShape(30, 120)).toBe("Runner");
    expect(rugShape(96, 96)).toBe("Square");
  });
});

describe("required-field checklist", () => {
  it("marks what each platform is missing", () => {
    const r = rec();
    const etsy = requirements("etsy", r, buildPack(r, "etsy", 2700), 2700, 3, {});
    expect(etsy.filter((x) => !x.ok).map((x) => x.label)).toEqual(["Category (taxonomy)", "Shipping profile", "Processing profile"]);
    const wf = requirements("wayfair", r, buildPack(r, "wayfair", 2700), 2700, 3, {});
    expect(wf.filter((x) => !x.ok).map((x) => x.label)).toEqual(["Wholesale cost", "Item weight", "Carton dimensions & weight"]);
    const pup = rec({ priceOnRequest: true });
    expect(requirements("1stdibs", pup, buildPack(pup, "1stdibs", null), null, 3, {}).find((x) => x.label === "Price")).toMatchObject({ ok: true });
    expect(requirements("chairish", pup, buildPack(pup, "chairish", null), null, 3, {}).find((x) => x.label === "Price")).toMatchObject({ ok: false });
  });
});
