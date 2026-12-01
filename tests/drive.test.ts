import { describe, it, expect } from "vitest";
import { crawlMaster, listSkuMedia, parseMediaName } from "@/lib/drive/indexer";
import { FOLDER_MIME, type DriveApi, type DriveFile } from "@/lib/drive/client";

const F = (id: string, name: string): DriveFile => ({ id, name, mimeType: FOLDER_MIME });
const J = (id: string, name: string, mime = "image/jpeg", size = "17000000"): DriveFile => ({ id, name, mimeType: mime, size });

// mirrors the real "Take Pictures LIC" layout
const tree: Record<string, DriveFile[]> = {
  master: [F("s1", "2026-10-07 (13) LIC"), F("s2", "2026-10-09 (14) LIC "), F("v", "VIDEO DaVinci"), F("t", "PHOTO TEST"), F("pv", "Photo/Video LIC")],
  s1: [F("d1", "Done"), F("c1", "CR2"), J("raw1", "IMG_2894.JPG")],
  d1: [F("k36518", "36518"), F("k36563", "36563")],
  s2: [F("d2", "Done"), F("k99999", "99999")],
  d2: [F("k38630", "38630")],
  k36518: [
    J("p10", "36518_7'5x9'11_10.JPG"), J("p2", "36518_7'5x9'11_2.JPG"), J("p1", "36518_7'5x9'11_1.JPG"),
    F("w", "36518_Webp"), J("vid", "36518_7'5x9'11.mp4", "video/mp4", "275923496"),
  ],
  w: [J("w2", "36518_7'5x9'11_2.webp", "image/webp", "1149844"), J("w1", "36518_7'5x9'11_1.webp", "image/webp", "920910")],
};
const mock: DriveApi = {
  async listChildren(id, opts) {
    const kids = tree[id] ?? [];
    return opts?.foldersOnly ? kids.filter((k) => k.mimeType === FOLDER_MIME) : kids;
  },
  async download() { return Buffer.alloc(0); },
};

describe("drive indexer", () => {
  it("walks shoot folders and Done subfolders, ignoring non-shoot folders", async () => {
    const { hits, shoots } = await crawlMaster(mock, "master");
    expect(shoots).toBe(2);
    expect(hits.map((h) => h.sku).sort()).toEqual(["36518", "36563", "38630", "99999"]);
    expect(hits.find((h) => h.sku === "36518")!.path).toBe("2026-10-07 (13) LIC/Done/36518");
    expect(hits.find((h) => h.sku === "99999")!.path).toBe("2026-10-09 (14) LIC/99999");
  });
  it("lists media in display order with dimensions from filenames", async () => {
    const m = await listSkuMedia(mock, "36518", "k36518");
    expect(m.photos.map((p) => p.order)).toEqual([1, 2, 10]);
    expect(m.photos[0].dims).toEqual({ widthIn: 89, lengthIn: 119 });
    expect(m.webp.map((p) => p.id)).toEqual(["w1", "w2"]);
    expect(m.video?.id).toBe("vid");
  });
  it("parses odd filenames safely", () => {
    expect(parseMediaName("36518_7'5x9'11_7.JPG", "36518")).toEqual({ order: 7, dims: { widthIn: 89, lengthIn: 119 } });
    expect(parseMediaName("36355_4x6_3.JPG", "36355")).toEqual({ order: 3, dims: { widthIn: 48, lengthIn: 72 } });
    expect(parseMediaName("IMG_3221-7.JPG", "36518").order).toBeNull();
  });
});

describe("drive links", () => {
  it("extracts file IDs from any link shape", async () => {
    const { driveIdFromLink } = await import("@/lib/drive/client");
    expect(driveIdFromLink("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit?tab=t.0")).toBe("1AbCdEfGhIjKlMnOpQrStUv");
    expect(driveIdFromLink("https://drive.google.com/file/d/1gaxE_yn3juhTaoZr7GBuocTBjxA_hAtR/view?usp=drivesdk")).toBe("1gaxE_yn3juhTaoZr7GBuocTBjxA_hAtR");
    expect(driveIdFromLink("https://drive.google.com/open?id=1gaxE_yn3juhTaoZr7GBuocTBjxA_hAtR")).toBe("1gaxE_yn3juhTaoZr7GBuocTBjxA_hAtR");
    expect(driveIdFromLink("not a link")).toBeNull();
  });
});
