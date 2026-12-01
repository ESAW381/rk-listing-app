import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDocx } from "@/lib/doc/parse";
import { normalizeSku } from "@/lib/doc/normalize";
import { gate, type SkuState } from "@/lib/listing/gate";
import { buildPack, circaDecade, etsyTags, splitDescription } from "@/lib/listing/builders";
import { PLATFORMS } from "@/config/business";
import type { SkuMedia } from "@/lib/drive/indexer";

const fixture = path.join(__dirname, "fixtures/batch.docx");
const media = (w: number, l: number): SkuMedia => ({
  photos: [1, 2, 3].map((n) => ({ id: `p${n}`, name: `x_${n}.JPG`, order: n, size: 1, mimeType: "image/jpeg", dims: { widthIn: w, lengthIn: l } })),
  webp: [], video: null,
});
const empty: SkuState = { media: null, priceApproval: null, resolvedFlags: {}, platformStatus: {} };

describe.skipIf(!fs.existsSync(fixture))("gate + builders on real SKUs", async () => {
  const recs = (await parseDocx(fs.readFileSync(fixture))).skus.map(normalizeSku);
  const by = (s: string) => recs.find((r) => r.sku === s)!;

  it("clean SKU: waits for photos, then ready everywhere", () => {
    const r = by("36518");
    expect(gate(r, empty, "etsy").status).toBe("waiting_photos");
    const s = { ...empty, media: media(89, 119) };
    for (const p of PLATFORMS) expect(gate(r, s, p).status).toBe("ready");
  });
  it("already on 1stDibs per doc status line counts as uploaded", () => {
    const r = by("36518");
    const s: SkuState = { ...empty, media: media(89, 119), platformStatus: { "1stdibs": { status: "uploaded", by: "S", at: null } } };
    expect(gate(r, s, "1stdibs").status).toBe("uploaded");
  });
  it("VWJ waits for Josh, then is ready at his price", () => {
    const r = by("38190");
    const s = { ...empty, media: media(r.widthIn!, r.lengthIn!) };
    expect(gate(r, s, "1stdibs").status).toBe("price_pending");
    const ok = { ...s, priceApproval: { usd: 9000, by: "Josh", at: "now" } };
    expect(gate(r, ok, "1stdibs").status).toBe("ready");
    expect(buildPack(r, "1stdibs", 9000).fields.find((f) => f.key === "price")!.value).toBe("9000");
  });
  it("PUP is allowed only on 1stDibs", () => {
    const r = by("38630");
    const s = { ...empty, media: media(r.widthIn!, r.lengthIn!) };
    expect(gate(r, s, "1stdibs").status).toBe("ready");
    expect(gate(r, s, "etsy").status).toBe("blocked");
    expect(buildPack(r, "1stdibs", null).fields.find((f) => f.key === "price")!.value).toBe("Price upon request");
  });
  it("dimension mismatch and doc notes block until a reviewer clears them", () => {
    const r = by("38302");
    const s = { ...empty, media: media(r.widthIn!, r.lengthIn!) };
    expect(gate(r, s, "etsy").status).toBe("blocked");
    expect(gate(r, { ...s, resolvedFlags: { DIMS_MISMATCH: { by: "Sajid", note: "83 is a typo" } } }, "etsy").status).toBe("ready");
  });
  it("photo filename size disagreeing with the doc blocks", () => {
    const r = by("36518");
    expect(gate(r, { ...empty, media: media(72, 108) }, "etsy").reasons[0]).toMatch(/Photo filenames say/);
  });
  it("terminology SKUs stop for review", () => {
    const r = by("13274");
    expect(gate(r, { ...empty, media: media(r.widthIn!, r.lengthIn!) }, "etsy").reasons.join(" ")).toMatch(/Iran-safe/);
  });
  it("every pack excludes the website book footer", () => {
    for (const r of recs) for (const p of PLATFORMS) {
      const text = buildPack(r, p, r.priceUsd).fields.map((f) => f.value).join("\n");
      expect(text).not.toContain("Volumes by Rug & Kilim");
    }
  });
  it("etsy: 13 tags, each under 17 chars, no sensitive terms", () => {
    for (const r of recs) {
      const t = etsyTags(r);
      expect(t).toHaveLength(13);
      expect(t.every((x) => x.length < 17)).toBe(true);
      expect(t.some((x) => /persia|iran/i.test(x))).toBe(false);
    }
  });
  it("etsy description: emoji on every non-empty line, shipping at the end", () => {
    const d = buildPack(by("36518"), "etsy", 7300).fields.find((f) => f.key === "description")!.value;
    for (const line of d.split("\n").filter(Boolean)) expect(line).toMatch(/^\p{Extended_Pictographic}/u);
    expect(d.trim().split("\n").pop()).toMatch(/Delivery/);
    expect(d).toContain(`📏 Size: 7'5" x 9'11" (89 x 119 in / 226 x 302 cm)`);
  });
  it("helpers", () => {
    expect(circaDecade("1950-1959")).toBe("1950s");
    expect(circaDecade("New")).toBe("New");
    expect(splitDescription(by("36518").description).sections.map((s) => s.heading)).toEqual(["On the Design", "Custom Capable"]);
  });
});

describe("description formatting", () => {
  it("puts a blank line between paragraphs", async () => {
    const { paragraphs } = await import("@/lib/listing/builders");
    expect(paragraphs("Intro line\nOn the Design:\nBody")).toBe("Intro line\n\nOn the Design:\n\nBody");
  });
});
