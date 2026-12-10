import {
  BRAND,
  CHAIRISH_DEFAULTS,
  FIRSTDIBS_DEFAULTS,
  chairishFitsInBox,
  ETSY_FALLBACK_TAGS,
  ETSY_SHIPPING_LINES,
  PLATFORM_INFO,
  TERMINOLOGY_REPLACEMENTS,
  type Platform,
} from "@/config/business";
import type { SkuRecord } from "../doc/normalize";
import { chairishAge, chairishPicks, type Pick } from "./chairish";
import { firstdibsAge, firstdibsMaterials, firstdibsOrigin, firstdibsTechniques, firstdibsWeightLbs, firstdibsCondition } from "./firstdibs";

export type PackField = {
  key: string;
  label: string;
  value: string;
  multiline?: boolean;
  hint?: string;
  /** For pick-from-list fields: candidates per value, used by the Chrome extension. */
  pick?: Pick;
};

export type ListingPack = {
  platform: Platform;
  fields: PackField[];
  warnings: string[];
};

/** Overrides a reviewer saved for this SKU+platform: field key -> text. */
export type Overrides = Record<string, string>;

// ---------- description helpers ----------

export type DescriptionParts = { intro: string; sections: { heading: string; body: string }[] };

export function splitDescription(desc: string): DescriptionParts {
  const lines = desc.split("\n").map((l) => l.trim()).filter(Boolean);
  const parts: DescriptionParts = { intro: "", sections: [] };
  let current: { heading: string; body: string } | null = null;
  for (const line of lines) {
    if (/^[A-Z][A-Za-z ]{2,30}:$/.test(line)) {
      current = { heading: line.slice(0, -1), body: "" };
      parts.sections.push(current);
    } else if (current) {
      current.body += (current.body ? "\n\n" : "") + line;
    } else {
      parts.intro += (parts.intro ? "\n\n" : "") + line;
    }
  }
  return parts;
}

export function applyTerminology(text: string): string {
  let out = text;
  for (const [from, to] of Object.entries(TERMINOLOGY_REPLACEMENTS)) {
    out = out.replace(new RegExp(`\\b${from}\\b`, "g"), to);
  }
  return out;
}

/** Blank line between paragraphs: what every platform's description box expects when pasted. */
export function paragraphs(desc: string): string {
  return desc.split("\n").map((l) => l.trim()).filter(Boolean).join("\n\n");
}

const inToCm = (n: number) => Math.round(n * 2.54);

function sizeLine(r: SkuRecord) {
  if (r.widthIn === null || r.lengthIn === null) return r.dimsRaw;
  return `${r.dimsFeet} (${r.widthIn} x ${r.lengthIn} in / ${inToCm(r.widthIn)} x ${inToCm(r.lengthIn)} cm)`;
}

/** "1950-1959" -> "1950s"; "1720-1729" -> "1720s"; "New" -> "New" */
export function circaDecade(circa: string): string {
  const m = circa.match(/^(\d{3})0\s*-\s*\1\d$/);
  return m ? `${m[1]}0s` : circa;
}

function construction(desc: string): string | null {
  const m = desc.match(/\b(hand-?knotted|hand-?woven|handwoven|flat-?woven|needlepoint|hand-?tufted)\b/i);
  return m ? m[1].toLowerCase().replace("handwoven", "hand-woven") : null;
}

function priceText(r: SkuRecord, price: number | null, platform: Platform): string {
  if (r.priceOnRequest) return PLATFORM_INFO[platform].supportsPriceOnRequest ? "Price upon request" : "";
  return price === null ? "" : String(price);
}

// ---------- Etsy tags ----------

export function etsyTags(r: SkuRecord): string[] {
  const cands: string[] = [];
  const add = (s: string) => {
    const t = s.toLowerCase().replace(/[^a-z0-9 &'-]/g, " ").replace(/\s+/g, " ").trim();
    if (t && t.length < 17) cands.push(t);
  };
  const decade = circaDecade(r.circa);
  if (/^\d{4}s$/.test(decade)) {
    add(`${decade} rug`);
    add(Number(decade.slice(0, 4)) < 1926 ? "antique rug" : "vintage rug");
  } else if (/new/i.test(r.circa)) add("modern rug");
  for (const c of r.classifications) for (const part of c.split("/")) add(`${part} rug`);
  add(`${r.mainCategory} rug`);
  if (r.country) add(`${r.country} rug`);
  for (const m of r.content.split(",")) add(`${m.trim()} rug`);
  for (const k of [r.seo.focusKeyphrase, ...r.seo.related, ...r.seo.synonyms]) add(k);
  const cons = construction(r.description);
  if (cons) add(`${cons.replace("-", " ")} rug`);
  for (const f of ETSY_FALLBACK_TAGS) add(f);
  const uniq = [...new Set(cands.map((t) => applyTerminology(t)))].filter(
    (t) => !/\b(persia|persian|iran|iranian)\b/i.test(t) || Object.keys(TERMINOLOGY_REPLACEMENTS).length > 0,
  );
  return uniq.slice(0, 13);
}

// ---------- builders ----------

function build1stdibs(r: SkuRecord, price: number | null): ListingPack {
  const warnings: string[] = [];
  const age = firstdibsAge(r);
  const mats = firstdibsMaterials(r);
  const condText = splitDescription(r.description).sections.find((s) => /condition/i.test(s.heading))?.body ?? "";
  const lbs = firstdibsWeightLbs(r);
  const shape = /\bround\b/i.test(r.thirdPartyTitle) ? "Round" : /\boval\b/i.test(r.thirdPartyTitle) ? "Oval" : "Rectangular";
  const one = (v: string[], o: Partial<Pick> = {}): Pick => ({ options: v.length ? [v] : [], max: 1, search: true, ...o });
  return {
    platform: "1stdibs",
    warnings,
    fields: [
      { key: "title", label: "Title", value: r.thirdPartyTitle },
      { key: "description", label: "Description", value: paragraphs(r.description), multiline: true },
      { key: "size", label: "Size", value: sizeLine(r) },
      { key: "classifications", label: "Classifications", value: r.classifications.join(", ") },
      { key: "mainCategory", label: "Main category", value: r.mainCategory },
      { key: "subcategories", label: "Subcategories", value: r.subcategories },
      { key: "origin", label: "Place of origin", value: firstdibsOrigin(r.country)[0] ?? r.country, pick: one(firstdibsOrigin(r.country)) },
      { key: "creationDate", label: "Date of manufacture", value: age.date, hint: age.modern ? "New rug: the team's standard date" : undefined },
      { key: "period", label: "Period", value: age.period.options[0][0], pick: age.period },
      { key: "materials", label: "Materials", value: mats.options.map((o) => o[0]).join(", ") || r.content, pick: mats },
      { key: "unit", label: "Measurement units", value: FIRSTDIBS_DEFAULTS.measurementUnit, pick: one([FIRSTDIBS_DEFAULTS.measurementUnit, "Inches"], { fuzzy: true }) },
      { key: "shape", label: "Measurement type", value: shape, pick: one([shape]) },
      { key: "length", label: "Length (in)", value: String(r.lengthIn ?? "") },
      { key: "width", label: "Width (in)", value: String(r.widthIn ?? "") },
      ...(lbs !== null ? [{ key: "weight", label: "Weight", value: `about ${lbs} lbs`, hint: "Estimated from the size", pick: { options: [[`${lbs} lbs`]], max: 1, weightLbs: lbs } }] : []),
      ...(age.modern
        ? [
            { key: "newOrUsed", label: "New or pre-owned", value: "New and Made To Order", pick: one(["New and Made To Order"], { fuzzy: true }) },
            { key: "condition", label: "Item condition", value: "New", pick: one(["New"]) },
            { key: "productionType", label: "Production type", value: "Current Production", pick: one(["Current Production"], { fuzzy: true }) },
            { key: "leadTime", label: "Production lead time", value: "Available Now", pick: one(["Available Now"], { fuzzy: true }) },
          ]
        : [
            { key: "newOrUsed", label: "New or pre-owned", value: "Vintage", pick: one(["Vintage", "Antique", "Pre-owned", "Pre-Owned", "Used"], { fuzzy: true }) },
            { key: "condition", label: "Item condition", value: firstdibsCondition(condText, r)[0], pick: one(firstdibsCondition(condText, r), { fuzzy: true }) },
            { key: "wear", label: "Wear", value: "Wear consistent with age and use", pick: one(["Wear consistent with age and use"], { fuzzy: true }) },
            ...(condText ? [{ key: "conditionDetails", label: "Condition details", value: condText, multiline: true }] : []),
          ]),
      { key: "price", label: "Price (USD)", value: priceText(r, price, "1stdibs") },
      ...(!r.priceOnRequest && price !== null
        ? [{ key: "discount", label: "Net price discount", value: `${FIRSTDIBS_DEFAULTS.netDiscountPct}%`, hint: `Net price ${Math.round(price * (1 - FIRSTDIBS_DEFAULTS.netDiscountPct / 100))}`, pick: one([`${FIRSTDIBS_DEFAULTS.netDiscountPct}%`]) }]
        : []),
      { key: "handlingTime", label: "Handling time", value: FIRSTDIBS_DEFAULTS.handlingTime, pick: one([FIRSTDIBS_DEFAULTS.handlingTime]) },
      { key: "techniques", label: "Techniques", value: firstdibsTechniques(r)[0], pick: one(firstdibsTechniques(r)) },
      { key: "color", label: "Color", value: r.colors.join(", ") },
      { key: "altText", label: "Image alt text", value: r.altText },
      { key: "sku", label: "Rug & Kilim's reference", value: `${r.sku}${FIRSTDIBS_DEFAULTS.referenceSuffix}` },
    ],
  };
}

function buildChairish(r: SkuRecord, price: number | null): ListingPack {
  const warnings = [
    "Chairish asks sellers not to reuse copy from elsewhere on the internet. This description is the same as on 1stDibs and the website; rewrite it before publishing.",
  ];
  const desc = splitDescription(r.description);
  const condition = desc.sections.find((s) => /condition/i.test(s.heading))?.body ?? "";
  const age = chairishAge(r);
  const dominant = r.colors[0] ?? "";
  if (/polychromatic/i.test(dominant)) warnings.push('Color is "Polychromatic": pick the closest Chairish dominant color by eye.');
  const picks = chairishPicks(r);
  const firsts = (p: Pick) => p.options.slice(0, p.max).map((o) => o[0]).join(", ");
  return {
    platform: "chairish",
    warnings,
    fields: [
      { key: "title", label: "Title of your listing", value: r.thirdPartyTitle },
      { key: "category", label: "Category", value: firsts(picks.category) || CHAIRISH_DEFAULTS.category, pick: picks.category },
      { key: "description", label: "Description", value: paragraphs(r.description), multiline: true },
      { key: "brand", label: "Brand", value: BRAND, pick: { options: [[BRAND]], max: 1, search: true } },
      { key: "style", label: "Styles", value: firsts(picks.style), pick: picks.style },
      { key: "materials", label: "Materials", value: firsts(picks.materials) || r.content, pick: picks.materials },
      { key: "prop65", label: "Prop 65 warning", value: CHAIRISH_DEFAULTS.prop65 },
      { key: "dominantColor", label: "Dominant color", value: firsts(picks.dominantColor) || dominant, pick: picks.dominantColor },
      { key: "accentColors", label: "Accent colors", value: firsts(picks.accentColors), pick: picks.accentColors },
      { key: "width", label: "Width (in)", value: String(r.widthIn ?? "") },
      { key: "depth", label: "Depth (in)", value: String(r.lengthIn ?? "") },
      { key: "height", label: "Height (in)", value: CHAIRISH_DEFAULTS.heightIn },
      { key: "period", label: "Period made", value: age.period, hint: age.used ? undefined : "No years in Circa and not antique/vintage: a modern rug" },
      { key: "itemType", label: "Type of item", value: age.used ? "Vintage / Antique / Used" : "Not Used" },
      ...(age.used
        ? [
            { key: "originalCondition", label: "Original condition", value: "Original Condition Unaltered" },
            { key: "imperfections", label: "Imperfections", value: "Some Imperfections" },
          ]
        : []),
      {
        key: "condition",
        label: "Condition details",
        value: /new/i.test(r.circa) ? "New" : condition,
        multiline: !/new/i.test(r.circa),
        hint: "Pick the matching Chairish condition grade",
      },
      { key: "price", label: "Asking price (USD)", value: priceText(r, price, "chairish") },
      { key: "sku", label: "SKU", value: r.sku },
      { key: "shipping", label: "Shipping", value: `${CHAIRISH_DEFAULTS.shippingMethod}; ${chairishFitsInBox(r.widthIn, r.lengthIn) ? "fits into a box" : "too big to fit into a box"}; ${CHAIRISH_DEFAULTS.shippingOffer}` },
      { key: "discounts", label: "Reserve / trade discount", value: `Reserve ${CHAIRISH_DEFAULTS.reserveDiscountPct}%, trade ${CHAIRISH_DEFAULTS.tradeDiscountPct}%` },
    ],
  };
}

function buildEtsy(r: SkuRecord, price: number | null): ListingPack {
  const warnings: string[] = [];
  const d = splitDescription(r.description);
  const design = d.sections.find((s) => /design/i.test(s.heading));
  const condition = d.sections.find((s) => /condition/i.test(s.heading));
  const cons = construction(r.description);
  const lines = [
    `✨ ${d.intro}`,
    "",
    ...(design ? design.body.split("\n\n").map((p) => `🎨 ${p}`) : []),
    "",
    `🧶 Material: ${r.content}`,
    ...(cons ? [`🪡 Construction: ${cons}`] : []),
    `🌍 Origin: ${r.country}`,
    `🕰️ Era: ${circaDecade(r.circa)}`,
    `📏 Size: ${sizeLine(r)}`,
    ...(condition ? [`🔎 Condition: ${condition.body.split("\n\n")[0]}`] : []),
    "",
    ...ETSY_SHIPPING_LINES,
  ];
  const tags = etsyTags(r);
  if (tags.length < 13) warnings.push(`Only ${tags.length} tags could be generated; add ${13 - tags.length} by hand.`);
  const title = r.thirdPartyTitle.length > 140 ? r.thirdPartyTitle.slice(0, 140) : r.thirdPartyTitle;
  if (r.thirdPartyTitle.length > 140) warnings.push("Title trimmed to Etsy's 140-character limit.");
  return {
    platform: "etsy",
    warnings,
    fields: [
      { key: "title", label: "Title", value: title },
      { key: "description", label: "Description", value: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), multiline: true },
      { key: "tags", label: "Tags (13)", value: tags.join(", ") },
      { key: "materials", label: "Materials", value: r.content },
      { key: "price", label: "Price (USD)", value: priceText(r, price, "etsy") },
      { key: "quantity", label: "Quantity", value: "1" },
      { key: "whoMade", label: "Who made it", value: "Another company or person" },
      { key: "whenMade", label: "When was it made", value: circaDecade(r.circa), hint: "Pick the matching Etsy option" },
      { key: "sku", label: "SKU", value: r.sku },
    ],
  };
}

function buildAmazon(r: SkuRecord, price: number | null): ListingPack {
  const cons = construction(r.description);
  const d = splitDescription(r.description);
  return {
    platform: "amazon",
    warnings: ["Amazon needs a product ID (UPC/EAN) or a product ID exemption before the listing can go live."],
    fields: [
      { key: "title", label: "Item name", value: r.thirdPartyTitle },
      { key: "brand", label: "Brand", value: BRAND },
      { key: "productType", label: "Product type", value: "RUG" },
      { key: "bullet1", label: "Bullet 1", value: `${cons ? cap(cons) + " " : ""}${r.content.toLowerCase()} rug from ${r.country}` },
      { key: "bullet2", label: "Bullet 2", value: `Size: ${sizeLine(r)}` },
      { key: "bullet3", label: "Bullet 3", value: `Era: ${circaDecade(r.circa)}; style: ${r.classifications.slice(0, 3).join(", ")}` },
      { key: "bullet4", label: "Bullet 4", value: firstSentence(d.intro) },
      { key: "bullet5", label: "Bullet 5", value: `One of a kind: SKU ${r.sku} from ${BRAND}` },
      { key: "description", label: "Product description", value: [d.intro, ...d.sections.map((s) => s.body)].join("\n\n"), multiline: true },
      { key: "price", label: "Price (USD)", value: priceText(r, price, "amazon") },
      { key: "material", label: "Material", value: r.content },
      { key: "color", label: "Color", value: r.colors.join(", ") },
      { key: "origin", label: "Country of origin", value: r.country },
      { key: "width", label: "Width (in)", value: String(r.widthIn ?? "") },
      { key: "length", label: "Length (in)", value: String(r.lengthIn ?? "") },
      { key: "sku", label: "Seller SKU", value: r.sku },
    ],
  };
}

function buildWayfair(r: SkuRecord, price: number | null): ListingPack {
  return {
    platform: "wayfair",
    warnings: [
      "Wayfair asks for item weight and carton dimensions; they are not in the doc.",
      "Wayfair works from your wholesale cost. The doc price is the retail price, so confirm the cost before submitting.",
    ],
    fields: [
      { key: "title", label: "Product name", value: r.thirdPartyTitle },
      { key: "partNumber", label: "Supplier part number", value: r.sku },
      { key: "class", label: "Product class", value: "Area Rugs" },
      { key: "description", label: "Description", value: paragraphs(r.description), multiline: true },
      { key: "materials", label: "Materials", value: r.content },
      { key: "construction", label: "Construction", value: construction(r.description) ?? "" },
      { key: "width", label: "Width (in)", value: String(r.widthIn ?? "") },
      { key: "length", label: "Length (in)", value: String(r.lengthIn ?? "") },
      { key: "color", label: "Color", value: r.colors.join(", ") },
      { key: "origin", label: "Country of origin", value: r.country },
      { key: "retail", label: "Retail price (USD)", value: priceText(r, price, "wayfair") },
      { key: "brand", label: "Brand", value: BRAND },
    ],
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const firstSentence = (s: string) => (s.match(/^[^.]+\./)?.[0] ?? s).trim();

const BUILDERS: Record<Platform, (r: SkuRecord, price: number | null) => ListingPack> = {
  "1stdibs": build1stdibs,
  chairish: buildChairish,
  etsy: buildEtsy,
  amazon: buildAmazon,
  wayfair: buildWayfair,
};

/** Build the copy-ready listing for one platform. The website-only book footer is never included. */
export function buildPack(r: SkuRecord, platform: Platform, price: number | null, overrides: Overrides = {}): ListingPack {
  const pack = BUILDERS[platform](r, price);
  pack.fields = pack.fields.map((f) => {
    const value = overrides[f.key] ?? applyTerminology(f.value);
    return { ...f, value };
  });
  return pack;
}
