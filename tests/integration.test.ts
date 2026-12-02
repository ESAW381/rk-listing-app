import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDocx } from "@/lib/doc/parse";
import * as repo from "@/lib/repo";
import { sql } from "@/lib/db";
import { refreshDriveIndex, refreshMedia } from "@/lib/drive/sync";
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
    await db`truncate batches, skus, drive_index, sku_media, price_approvals, flag_resolutions, platform_status, overrides, events, app_state restart identity cascade`;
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
});
