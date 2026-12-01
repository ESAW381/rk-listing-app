import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDocx, parseHeader } from "@/lib/doc/parse";
import { normalizeSku, parseDimensions, parsePrice, parseStatusLine } from "@/lib/doc/normalize";

const fixture = path.join(__dirname, "fixtures/batch.docx");
const hasFixture = fs.existsSync(fixture);

describe("helpers", () => {
  it("parses headers", () => {
    expect(parseHeader("(Start -071026-  13) LIC")).toEqual({ header: "(Start -071026-  13) LIC", date: "2026-10-07", count: 13, team: "LIC" });
  });
  it("parses dimensions in every quote style", () => {
    expect(parseDimensions("7'5”x9'11”        89x119")).toMatchObject({ widthIn: 89, lengthIn: 119, inchesGiven: [89, 119] });
    expect(parseDimensions("8’x10’ 96x120")).toMatchObject({ widthIn: 96, lengthIn: 120 });
    expect(parseDimensions(`6'x7'7" 72x91`)).toMatchObject({ widthIn: 72, lengthIn: 91 });
    expect(parseDimensions(`8'3''x10'10" 99x130`)).toMatchObject({ widthIn: 99, lengthIn: 130 });
    expect(parseDimensions("12'4”x13' 148x156")).toMatchObject({ widthIn: 148, lengthIn: 156 });
    expect(parseDimensions("8'1”x10'1”")).toMatchObject({ widthIn: 97, lengthIn: 121, inchesGiven: null });
  });
  it("parses prices and tags", () => {
    expect(parsePrice("$7300")).toEqual({ usd: 7300, tag: null });
    expect(parsePrice("12,900 VWJ")).toEqual({ usd: 12900, tag: "VWJ" });
    expect(parsePrice("PUP")).toEqual({ usd: null, tag: "PUP" });
  });
  it("parses status lines in all spellings", () => {
    expect(parseStatusLine("1stdibs(S)Website(S)")).toEqual([{ platform: "1stdibs", member: "S" }, { platform: "website", member: "S" }]);
    expect(parseStatusLine("Website (S),")).toEqual([{ platform: "website", member: "S" }]);
  });
});

describe.skipIf(!hasFixture)("real batch doc", async () => {
  const doc = hasFixture ? await parseDocx(fs.readFileSync(fixture)) : null!;
  const recs = hasFixture ? doc.skus.map(normalizeSku) : [];
  const by = (s: string) => recs.find((r) => r.sku === s)!;

  it("finds 3 batches and 42 SKUs with all fields", () => {
    expect(doc.batches.map((b) => [b.date, b.count, b.team])).toEqual([
      ["2026-10-07", 13, "LIC"], ["2026-10-12", 9, "LIC"], ["2026-10-15", 10, "LIC"],
    ]);
    expect(doc.skus).toHaveLength(42);
    expect(doc.warnings.filter((w) => w.includes("missing field"))).toEqual([]);
    expect(doc.skus.every((s) => s.thumbnail)).toBe(true);
    expect(doc.warnings).toEqual([]);
    expect(doc.skus.find((s) => s.sku === "23841")!.group).toBe("Additional SKUs");
    expect(doc.skus.find((s) => s.sku === "38630")!.group).toBe("Auction Pieces");
    expect(doc.skus.find((s) => s.sku === "36518")!.group).toBeNull();
  });
  it("reads values correctly", () => {
    const r = by("36518");
    expect(r).toMatchObject({ widthIn: 89, lengthIn: 119, priceUsd: 7300, country: "India", circa: "New" });
    expect(r.description).toContain("On the Design:");
    expect(r.description).toContain("Custom Capable:");
    expect(r.footer).toContain("Volumes by Rug & Kilim");
    expect(r.seo.synonyms).toHaveLength(2);
    expect(r.statusHistory).toEqual([{ platform: "1stdibs", member: "S" }, { platform: "website", member: "S" }]);
  });
  it("flags the known problems", () => {
    expect(by("38302").flags.map((f) => f.code)).toContain("DIMS_MISMATCH");
    expect(by("37919").flags.map((f) => f.code)).toContain("DOC_NOTE");
    expect(by("38338").flags.map((f) => f.code)).toContain("DOC_NOTE");
    expect(recs.filter((r) => r.priceNeedsApproval).map((r) => r.sku).sort()).toEqual(
      ["13274", "28672", "36068", "37394", "37414", "38190", "38309", "38338", "38345"],
    );
    expect(recs.filter((r) => r.priceOnRequest).map((r) => r.sku)).toEqual(["38630", "38631"]);
    expect(recs.filter((r) => r.flags.some((f) => f.code === "PRICE_MISSING"))).toEqual([]);
    expect(recs.filter((r) => r.flags.some((f) => f.code === "DIMS_UNPARSEABLE"))).toEqual([]);
    expect(recs.filter((r) => r.flags.some((f) => f.code === "TERMINOLOGY")).length).toBeGreaterThan(0);
  });
});
