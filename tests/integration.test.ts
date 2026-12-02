import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDocx } from "@/lib/doc/parse";
import * as repo from "@/lib/repo";
import { sql } from "@/lib/db";
import { refreshDriveIndex, refreshMedia, scanDrive } from "@/lib/drive/sync";
import { FOLDER_MIME, type DriveApi, type DriveFile } from "@/lib/drive/client";

const fixture = path.join(__dirname, "fixtures/batch.docx");
const run = !!process.env.DATABASE_URL && fs.existsSync(fixture);

// fake Drive with folders for 36518 (correct size) and 38190 (VWJ)
const F = (id: string, name: string): DriveFile => ({ id, name, mimeType: FOLDER_MIME });
const J = (id: string, name: string): DriveFile => ({ id, name, mimeType: "image/jpeg", size: "100" });
const tree: Record<string, DriveFile[]> = {
  master: [F("s1", "2026-10-07 (13) LIC")],
  s1: [F("d1", "Done")],
  d1: [F("k1", "36518"), F("k2", "38190")],
  k1: [J("a1", "36518_7'5x9'11_1.JPG"), J("a2", "36518_7'5x9'11_2.JPG")],
  k2: [J("b1", "38190_5'4x12'2_1.JPG")],
};
const drive: DriveApi = {
  async listChildren(id, o) { const k = tree[id] ?? []; return o?.foldersOnly ? k.filter((x) => x.mimeType === FOLDER_MIME) : k; },
  async download() { return Buffer.alloc(0); },
};

describe.skipIf(!run)("database flow", () => {
  beforeAll(async () => {
    process.env.DRIVE_MASTER_FOLDER_ID = "master";
    const db = sql();
    await db`truncate batches, skus, drive_index, sku_media, price_approvals, flag_resolutions, platform_status, overrides, events, app_state, connections restart identity cascade`;
  });

  it("imports the doc, keeping doc order and status-line history", async () => {
    const s = await repo.importDoc(await parseDocx(fs.readFileSync(fixture)), "batch.docx", "Sajid");
    expect(s).toMatchObject({ batches: 3, skus: 42, created: 42, updated: 0 });
    const batches = await repo.listBatches();
    expect(batches.map((b) => b.sku_count).sort()).toEqual([13, 20, 9]);
    const first = await repo.getBatch(Number(batches.find((b) => b.sku_count === 13)!.id));
    expect(first!.views[0].rec.sku).toBe("36518");
    expect(first!.views[0].gates["1stdibs"].status).toBe("uploaded");
    expect(first!.views[0].gates.etsy.status).toBe("waiting_photos");
  });

  it("re-importing updates instead of duplicating", async () => {
    const s = await repo.importDoc(await parseDocx(fs.readFileSync(fixture)), "batch.docx", "Sajid");
    expect(s).toMatchObject({ created: 0, updated: 42 });
    const batches = await repo.listBatches();
    expect(batches).toHaveLength(3);
    expect(Math.max(...batches.map((b) => Number(b.id)))).toBe(3);
  });

  it("drive scan attaches photos; missing SKUs stay waiting", async () => {
    await refreshDriveIndex("Sajid", drive);
    const r = await refreshMedia(await repo.allSkuIds(), drive);
    expect(r.found).toBe(2);
    expect(r.missing).toHaveLength(40);
    expect((await repo.getSkuView("36518"))!.gates.etsy.status).toBe("ready");
  });

  it("later scans only list photo folders that are new or changed (plus a forced recheck)", async () => {
    let listed = 0;
    const counting = { ...drive, listChildren: async (id: string) => (listed++, drive.listChildren(id)) };
    const again = await scanDrive("Sajid", [], counting);
    expect(again).toMatchObject({ listed: 0, withPhotos: 2 });
    expect(again.missing).toHaveLength(40);
    const before = listed;
    const forced = await scanDrive("Sajid", ["36518", "13274"], counting);
    expect(forced.listed).toBe(1); // 36518 re-listed; 13274 has no folder, so nothing to list
    expect(listed).toBeGreaterThan(before);
  });

  it("VWJ: queue -> Josh confirms -> ready", async () => {
    expect((await repo.pendingPriceApprovals()).map((v) => v.rec.sku)).toContain("38190");
    expect((await repo.getSkuView("38190"))!.gates.etsy.status).toBe("price_pending");
    await repo.approvePrice("38190", 9000, 9100, "Josh", "");
    const v = (await repo.getSkuView("38190"))!;
    expect(v.gates.etsy.status).toBe("ready");
    expect(v.price).toBe(9000);
    expect((await repo.pendingPriceApprovals()).map((x) => x.rec.sku)).not.toContain("38190");
  });

  it("mark uploaded records the member; undo works; overrides persist", async () => {
    await repo.markUploaded("36518", "etsy", "Sajid", null);
    expect((await repo.getSkuView("36518"))!.gates.etsy).toEqual({ status: "uploaded", reasons: ["Uploaded by Sajid"] });
    await repo.undoUploaded("36518", "etsy", "Sajid");
    expect((await repo.getSkuView("36518"))!.gates.etsy.status).toBe("ready");
    await repo.saveOverride("36518", "etsy", "title", "New title", "Sajid");
    expect(await repo.getOverrides("36518", "etsy")).toEqual({ title: "New title" });
    expect((await repo.recentEvents("36518")).map((e) => e.action)).toEqual(["edit_field", "undo_uploaded", "mark_uploaded"]);
  });

  it("flag resolution clears a block", async () => {
    await repo.resolveFlag("38302", "DIMS_MISMATCH", "Sajid", "typo");
    const v = (await repo.getSkuView("38302"))!;
    expect(v.openFlags).toBe(0);
    expect(v.gates.etsy.status).toBe("waiting_photos");
  });

  it("uses bridge settings saved in the DB, with env vars taking priority", async () => {
    const { bridgeConfig, clearDriveCache, driveMode } = await import("@/lib/drive/driver");
    const saved = { url: "https://script.google.com/macros/s/AAA/exec", token: "t".repeat(20) };
    delete process.env.DRIVE_BRIDGE_URL;
    delete process.env.DRIVE_BRIDGE_TOKEN;
    await repo.setAppState("drive_bridge", null);
    clearDriveCache();
    const sa = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    expect(await driveMode()).toBe("none");
    await repo.setAppState("drive_bridge", saved);
    clearDriveCache();
    expect(await bridgeConfig()).toMatchObject({ ...saved, source: "settings" });
    process.env.DRIVE_BRIDGE_URL = "https://script.google.com/macros/s/ENV/exec";
    process.env.DRIVE_BRIDGE_TOKEN = "e".repeat(20);
    expect((await bridgeConfig())?.source).toBe("env");
    delete process.env.DRIVE_BRIDGE_URL;
    delete process.env.DRIVE_BRIDGE_TOKEN;
    await repo.setAppState("drive_bridge", null);
    clearDriveCache();
    if (sa) process.env.GOOGLE_SERVICE_ACCOUNT_JSON = sa;
  });

  describe("marketplace uploads", () => {
    const SKU = "36071"; // Afghanistan 1950s, $2,700, no VWJ
    let jpgB64 = "";
    let etsyCalls: string[] = [];
    let etsyFailOnImage = false;
    const amazonBodies: { url: string; body: string }[] = [];

    beforeAll(async () => {
      const sharp = (await import("sharp")).default;
      jpgB64 = (await sharp({ create: { width: 40, height: 50, channels: 3, background: "#a33" } }).jpeg().toBuffer()).toString("base64");
      process.env.DRIVE_BRIDGE_URL = "https://bridge.test/exec";
      process.env.DRIVE_BRIDGE_TOKEN = "b".repeat(20);
      const { clearDriveCache } = await import("@/lib/drive/driver");
      clearDriveCache();
      const photo = (i: number) => ({ id: `p${i}`, name: `${SKU}_5x8_${i}.JPG`, order: i, size: 100, mimeType: "image/jpeg", dims: null });
      await repo.saveMedia(SKU, "kf", "2026-10-07 (13) LIC/Done/36071", { photos: [1, 2, 3].map(photo), webp: [], other: [] } as never);
      vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
        if (url.startsWith("https://bridge.test/exec")) return json({ mime: "image/jpeg", b64: jpgB64 });
        if (url.startsWith("https://api.etsy.com/")) {
          etsyCalls.push(`${init?.method} ${url.replace("https://api.etsy.com/v3/application", "")}`);
          if (url.includes("/images")) return etsyFailOnImage ? json({ error: "Image too small" }, 400) : json({ listing_image_id: 1 });
          if (url.endsWith("/listings?legacy=false")) return json({ listing_id: 4242, state: "draft" }, 201);
          return json({});
        }
        if (url.startsWith("https://api.amazon.com/auth")) return json({ access_token: "atz", expires_in: 3600 });
        if (url.includes("/definitions/2020-09-01/productTypes/RUG")) return json({ schema: { link: { resource: "https://schema.test/rug.json" } } });
        if (url === "https://schema.test/rug.json")
          return json({ required: ["item_name", "brand"], properties: { item_name: {}, brand: {}, bullet_point: {}, purchasable_offer: {}, main_product_image_locator: {}, supplier_declared_has_product_identifier_exemption: {} } });
        if (url.includes("/listings/2021-08-01/items/")) {
          amazonBodies.push({ url, body: String(init?.body) });
          const preview = url.includes("VALIDATION_PREVIEW");
          return json({ sku: SKU, status: preview ? "VALID" : "ACCEPTED", submissionId: preview ? "p1" : "sub-1", issues: [] });
        }
        throw new Error(`unexpected fetch ${url}`);
      }));
    });
    afterAll(async () => {
      vi.unstubAllGlobals();
      delete process.env.DRIVE_BRIDGE_URL;
      delete process.env.DRIVE_BRIDGE_TOKEN;
    });

    it("refuses until Etsy is connected and set up, then creates exactly one draft", async () => {
      const { runUpload } = await import("@/lib/upload");
      const { saveConnection } = await import("@/lib/connections");
      expect((await repo.getSkuView(SKU))!.gates.etsy.status).toBe("ready");
      expect((await runUpload(SKU, "etsy", "upload", "Sajid", "https://app.test")).message).toMatch(/isn't connected/);

      await saveConnection("etsy", "Josh", {
        secret: { keystring: "KS", sharedSecret: "SS", accessToken: "1.a", refreshToken: "r", expiresAt: Date.now() + 3600_000 },
        meta: { shopId: 77, shippingProfileId: 2, readinessStateId: 3, taxonomyId: 1 },
      });
      const check = await runUpload(SKU, "etsy", "check", "Sajid", "https://app.test");
      expect(check).toMatchObject({ ok: true });
      expect(etsyCalls).toHaveLength(0); // check never touches Etsy

      // a failure part-way releases the lock and says what was left behind
      etsyFailOnImage = true;
      const bad = await runUpload(SKU, "etsy", "upload", "Sajid", "https://app.test");
      expect(bad.ok).toBe(false);
      expect(bad.message).toMatch(/Image too small.*listing 4242/);
      expect((await repo.getSkuView(SKU))!.gates.etsy.status).toBe("ready");

      etsyFailOnImage = false;
      etsyCalls = [];
      const ok = await runUpload(SKU, "etsy", "upload", "Sajid", "https://app.test");
      expect(ok).toMatchObject({ ok: true, url: "https://www.etsy.com/your/shops/me/listing-editor/edit/4242" });
      expect(etsyCalls).toEqual([
        "POST /shops/77/listings?legacy=false",
        "POST /shops/77/listings/4242/images",
        "POST /shops/77/listings/4242/images",
        "POST /shops/77/listings/4242/images",
        "PUT /listings/4242/inventory?legacy=false",
      ]);
      const v = (await repo.getSkuView(SKU))!;
      expect(v.gates.etsy).toMatchObject({ status: "uploaded", reasons: ["Draft created by Sajid"] });
      expect(v.state.platformStatus.etsy).toMatchObject({ externalId: "4242", externalState: "draft", source: "api" });
      // second press does nothing
      expect((await runUpload(SKU, "etsy", "upload", "Josh", "https://app.test")).ok).toBe(false);
    });

    it("upload lock lets only one of two simultaneous presses through", async () => {
      expect(await repo.claimUpload("36074", "etsy", "A")).toBe(true);
      expect(await repo.claimUpload("36074", "etsy", "B")).toBe(false);
      await repo.releaseUpload("36074", "etsy");
      expect(await repo.claimUpload("36074", "etsy", "B")).toBe(true);
      await repo.releaseUpload("36074", "etsy");
    });

    it("Amazon: preview first, then submit only that exact payload", async () => {
      const { runUpload } = await import("@/lib/upload");
      const { saveConnection } = await import("@/lib/connections");
      await saveConnection("amazon", "Josh", { secret: { clientId: "c", clientSecret: "s", refreshToken: "rt" }, meta: { sellerId: "A1SELLER", productType: "RUG", gtinExempt: true, brand: "Rug & Kilim" } });
      expect((await runUpload(SKU, "amazon", "upload", "Sajid", "https://app.test")).message).toMatch(/Check with Amazon/);
      const pre = await runUpload(SKU, "amazon", "check", "Sajid", "https://app.test");
      expect(pre).toMatchObject({ ok: true, canSubmit: true });
      expect(amazonBodies[0].url).toContain("mode=VALIDATION_PREVIEW");
      const sent = JSON.parse(amazonBodies[0].body);
      expect(Object.keys(sent.attributes).sort()).toEqual(["brand", "bullet_point", "item_name", "main_product_image_locator", "purchasable_offer", "supplier_declared_has_product_identifier_exemption"]);
      expect(sent.attributes.main_product_image_locator[0].media_location).toMatch(/^https:\/\/app\.test\/api\/public\/img\/p1\?e=\d+&s=/);
      const sub = await runUpload(SKU, "amazon", "upload", "Sajid", "https://app.test");
      expect(sub).toMatchObject({ ok: true });
      expect(amazonBodies[1].url).not.toContain("VALIDATION_PREVIEW");
      expect((await repo.getSkuView(SKU))!.state.platformStatus.amazon).toMatchObject({ externalId: "sub-1", externalState: "submitted" });
    });

    it("connection secrets are encrypted at rest", async () => {
      const [row] = await sql()`select secret from connections where platform = 'amazon'`;
      expect(Buffer.from(row.secret as Buffer).includes(Buffer.from("rt"))).toBe(false);
      const { connectionSummary } = await import("@/lib/connections");
      const s = await connectionSummary("amazon");
      expect(JSON.stringify(s)).not.toContain('"s"');
      expect(s.hasToken).toBe(true);
    });
  });
});
