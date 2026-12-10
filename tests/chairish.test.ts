import { describe, it, expect } from "vitest";
import { chairishColor, chairishMaterials, chairishStyles, chairishCategory } from "@/lib/listing/chairish";
import type { SkuRecord } from "@/lib/doc/normalize";

const rec = (p: Partial<SkuRecord>) => ({ country: "", mainCategory: "", subcategories: "", classifications: [], thirdPartyTitle: "", circa: "", colors: [], content: "", widthIn: 60, lengthIn: 96, ...p }) as SkuRecord;

describe("Chairish pick lists", () => {
  it("maps rug colors to Chairish's names with broader fallbacks", () => {
    expect(chairishColor("Navy")).toEqual(["Navy", "Navy Blue", "Ink Blue", "Blue"]);
    expect(chairishColor("Rust")).toEqual(["Rust", "Burnt Orange", "Terra Cotta", "Orange"]);
    expect(chairishColor("Ivory")).toEqual(["Ivory", "Cream", "White"]);
    expect(chairishColor("Grey")[1]).toBe("Gray");
    expect(chairishColor("Light Blue")).toEqual(["Light Blue", "Sky Blue", "Baby Blue", "Blue"]);
  });

  it("reads materials out of the content line without calling art silk silk", () => {
    expect(chairishMaterials("Wool pile on cotton foundation")).toEqual([["Wool"], ["Cotton"]]);
    expect(chairishMaterials("Wool and art silk")).toEqual([["Wool"], ["Viscose", "Rayon"]]);
    expect(chairishMaterials("Silk")).toEqual([["Silk"]]);
  });

  it("styles start from the origin, then a broad style", () => {
    expect(chairishStyles(rec({ country: "Persia" }))).toEqual([["Persian", "Islamic", "Traditional"], ["Traditional"]]);
    expect(chairishStyles(rec({ country: "Morocco" }))[0][0]).toBe("Moroccan");
    expect(chairishStyles(rec({ country: "India", circa: "New" }))).toEqual([["Contemporary", "Modern", "Indian", "Traditional"], ["Contemporary", "Modern"]]);
  });

  it("runners vs area rugs by shape", () => {
    expect(chairishCategory(rec({ widthIn: 30, lengthIn: 120 }))[0]).toBe("Runners");
    expect(chairishCategory(rec({}))[0]).toBe("Area Rugs");
  });
});

import { chairishFitsInBox } from "@/config/business";
describe("Chairish box size", () => {
  it("a rolled rug's package is as long as its shorter side", () => {
    expect(chairishFitsInBox(96, 120)).toBe(true); // 8x10 rolls to 96"
    expect(chairishFitsInBox(120, 168)).toBe(false); // 10x14 rolls to 120"
    expect(chairishFitsInBox(null, null)).toBe(true);
  });
});

import { firstdibsCategoryFor } from "@/config/business";
describe("1stDibs category from country", () => {
  it("India searches for Indian Rugs", () => {
    expect(firstdibsCategoryFor("India")).toBe("India"); // the extension types "Indian", then picks "Indian Rugs"
    expect(firstdibsCategoryFor(" india ")).toBe("India");
  });
});

import { chairishAge } from "@/lib/listing/chairish";
describe("Chairish age from Circa", () => {
  const r2 = (circa: string, title = "") => ({ circa, thirdPartyTitle: title }) as SkuRecord;
  it("years in Circa: vintage/antique, period is that decade", () => {
    expect(chairishAge(r2("1950-1959", "Vintage Moroccan Berber Rug"))).toEqual({ used: true, period: "1950s" });
    expect(chairishAge(r2("1850-1859", "Antique French Aubusson Rug"))).toEqual({ used: true, period: "1850s" });
    expect(chairishAge(r2("1920-1949", "Antique Dutch Art Deco Rug"))).toEqual({ used: true, period: "1920-1949" });
  });
  it("New, or no years and no antique/vintage in the title: modern, 2020s", () => {
    expect(chairishAge(r2("New", "Contemporary Geometric Wool Rug"))).toEqual({ used: false, period: "2020s" });
    expect(chairishAge(r2("", "Mid-Century Modern Style Rug"))).toEqual({ used: false, period: "2020s" });
  });
});

import { firstdibsAge } from "@/lib/listing/firstdibs";
describe("1stDibs date and period from Circa", () => {
  const r3 = (circa: string) => ({ circa, content: "Wool" }) as SkuRecord;
  it("years: the range, then decade / century options", () => {
    expect(firstdibsAge(r3("1950-1959"))).toMatchObject({ date: "1950-1959", modern: false });
    expect(firstdibsAge(r3("1950-1959")).period.options[0].slice(0, 3)).toEqual(["1950-1959", "1950s", "Mid-20th Century"]);
    expect(firstdibsAge(r3("1850-1859")).period.options[0]).toContain("Mid-19th Century");
    expect(firstdibsAge(r3("1920-1949")).date).toBe("1920-1949");
  });
  it("New: 2010 and 2010-", () => {
    expect(firstdibsAge(r3("New"))).toMatchObject({ date: "2010", modern: true });
    expect(firstdibsAge(r3("New")).period.options[0][0]).toBe("2010-");
  });
});
