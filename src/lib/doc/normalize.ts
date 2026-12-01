import type { ParsedBatch, ParsedSku } from "./parse";

export type Severity = "block" | "warn" | "info";
export type Flag = { code: string; severity: Severity; message: string };

export type StatusEntry = { platform: string; member: string };

export type SkuRecord = {
  sku: string;
  batchHeader: string | null;
  group: string | null;
  note: string;
  widthIn: number | null;
  lengthIn: number | null;
  dimsFeet: string; // display form, e.g. 7'5" x 9'11"
  dimsRaw: string;
  priceRaw: string;
  priceUsd: number | null;
  priceTag: string | null; // e.g. "VWJ", "PUP"
  priceNeedsApproval: boolean; // VWJ: verify with Josh before uploading
  priceOnRequest: boolean; // PUP: price only given to the client on request
  country: string;
  circa: string;
  content: string;
  colors: string[];
  sparsColors: string[];
  classifications: string[];
  mainCategory: string;
  subcategories: string;
  altText: string;
  thirdPartyTitle: string;
  websiteTitle: string;
  description: string; // full description incl. section headings
  footer: string; // "Footer for Volumes": website only
  seo: {
    focusKeyphrase: string;
    metaTitle: string;
    slug: string;
    metaDescription: string;
    keyphraseSynonyms: string;
    related: string[];
    synonyms: string[];
  };
  statusHistory: StatusEntry[];
  flags: Flag[];
  fields: Record<string, string>;
};

const FT = "'’′`";
const IN = "\"”″“";

/** Parse one side like 7'5" or 8’ or 8'3'' into inches. */
export function feetInchesToInches(s: string): number | null {
  const t = s.trim();
  const re = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*[${FT}](?:\\s*(\\d+(?:\\.\\d+)?)\\s*(?:[${IN}]|[${FT}]{2})?)?$`);
  const m = t.match(re);
  if (!m) return null;
  return Math.round(Number(m[1]) * 12 + Number(m[2] || 0));
}

export function parseDimensions(raw: string): {
  widthIn: number | null;
  lengthIn: number | null;
  inchesGiven: [number, number] | null;
  feetDisplay: string;
} {
  const s = raw.trim().replace(/\s+/g, " ");
  const inchMatch = s.match(/(\d{2,3})\s*[x×]\s*(\d{2,3})\s*$/);
  const inchesGiven: [number, number] | null = inchMatch ? [Number(inchMatch[1]), Number(inchMatch[2])] : null;
  const feetPart = (inchMatch ? s.slice(0, inchMatch.index) : s).trim();
  const sides = feetPart.split(/\s*[x×]\s*/);
  let widthIn: number | null = null;
  let lengthIn: number | null = null;
  if (sides.length === 2) {
    widthIn = feetInchesToInches(sides[0]);
    lengthIn = feetInchesToInches(sides[1]);
  }
  const fmt = (n: number | null) => (n === null ? "?" : `${Math.floor(n / 12)}'${n % 12 ? `${n % 12}"` : ""}`);
  return { widthIn, lengthIn, inchesGiven, feetDisplay: `${fmt(widthIn)} x ${fmt(lengthIn)}` };
}

export function parsePrice(raw: string): { usd: number | null; tag: string | null } {
  const t = raw.trim();
  const num = t.match(/\$?\s*([\d,]+(?:\.\d+)?)/);
  const usd = num ? Number(num[1].replace(/,/g, "")) : null;
  const tag = t.replace(/\$?\s*[\d,]+(?:\.\d+)?/, "").replace(/[^A-Za-z]/g, "").toUpperCase() || null;
  return { usd: usd && usd > 0 ? usd : null, tag };
}

const PLATFORM_ALIASES: Record<string, string> = {
  "1stdibs": "1stdibs",
  "1st dibs": "1stdibs",
  website: "website",
  etsy: "etsy",
  chairish: "chairish",
  pamono: "pamono",
  amazon: "amazon",
  wayfair: "wayfair",
};

/** "Website (S),1stdibs(S)" -> [{platform:"website",member:"S"},{platform:"1stdibs",member:"S"}] */
export function parseStatusLine(line: string | null): StatusEntry[] {
  if (!line) return [];
  const out: StatusEntry[] = [];
  for (const m of line.matchAll(/([A-Za-z0-9 ]+?)\s*\(\s*([^)]*)\)/g)) {
    const key = m[1].trim().toLowerCase().replace(/\s+/g, " ");
    const platform = PLATFORM_ALIASES[key] ?? PLATFORM_ALIASES[key.replace(/\s/g, "")];
    if (platform) out.push({ platform, member: m[2].trim() });
  }
  return out;
}

const list = (s: string | undefined) =>
  (s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

/** Terms that the Iran-safe policy covers. Reviewed in marketplace-bound text only (the website footer is stripped first). */
export const SENSITIVE_TERMS = ["Persia", "Persian", "Iran", "Iranian"];

export function findSensitiveTerms(text: string): string[] {
  const hits = new Set<string>();
  for (const t of SENSITIVE_TERMS) if (new RegExp(`\\b${t}\\b`, "i").test(text)) hits.add(t);
  return [...hits];
}

export function normalizeSku(p: ParsedSku): SkuRecord {
  const f = p.fields;
  const flags: Flag[] = [];
  const get = (k: string) => (f[k] ?? "").trim();

  const dimsRaw = get("Dimensions");
  const dims = parseDimensions(dimsRaw);
  if (dims.widthIn === null || dims.lengthIn === null) {
    flags.push({ code: "DIMS_UNPARSEABLE", severity: "block", message: `Dimensions "${dimsRaw}" could not be read` });
  } else if (dims.inchesGiven) {
    const [w, l] = dims.inchesGiven;
    if (w !== dims.widthIn || l !== dims.lengthIn) {
      flags.push({
        code: "DIMS_MISMATCH",
        severity: "block",
        message: `Feet say ${dims.widthIn}x${dims.lengthIn} in, but inches column says ${w}x${l}`,
      });
    }
  } else {
    flags.push({ code: "INCHES_COMPUTED", severity: "info", message: "Inches not in doc; calculated from feet" });
  }

  const priceRaw = get("Price");
  const price = parsePrice(priceRaw);
  const onRequest = price.tag === "PUP";
  const needsApproval = price.tag === "VWJ";
  if (price.tag && !onRequest && !needsApproval) {
    flags.push({ code: "PRICE_TAG_UNKNOWN", severity: "block", message: `Unknown price tag "${price.tag}"` });
  }
  if (price.usd === null && !onRequest) {
    flags.push({ code: "PRICE_MISSING", severity: "block", message: `No price in "${priceRaw}"` });
  }

  if (p.note) flags.push({ code: "DOC_NOTE", severity: "block", message: `Note in doc: "${p.note}"` });

  for (const k of ["Third-Party Title", "Description"]) {
    if (!get(k)) flags.push({ code: "MISSING_FIELD", severity: "block", message: `${k} is empty` });
  }

  const marketplaceText = [get("Third-Party Title"), get("Description"), get("Country"), get("Alt Text")].join("\n");
  const terms = findSensitiveTerms(marketplaceText);
  if (terms.length) {
    flags.push({
      code: "TERMINOLOGY",
      severity: "block",
      message: `Contains ${terms.join(", ")}: check against the Iran-safe wording policy`,
    });
  }
  if (!p.thumbnail) flags.push({ code: "NO_REFERENCE_PHOTO", severity: "warn", message: "No reference photo in the doc" });

  const synonymKeys = Object.keys(f).filter((k) => /^Synonyms/.test(k));
  return {
    sku: p.sku,
    batchHeader: p.batchHeader,
    group: p.group,
    note: p.note,
    widthIn: dims.widthIn,
    lengthIn: dims.lengthIn,
    dimsFeet: dims.feetDisplay,
    dimsRaw,
    priceRaw,
    priceUsd: price.usd,
    priceTag: price.tag,
    priceNeedsApproval: needsApproval,
    priceOnRequest: onRequest,
    country: get("Country"),
    circa: get("Circa"),
    content: get("Content"),
    colors: list(f["Color"]),
    sparsColors: list(f["SPARS Colors"]),
    classifications: list(f["Classifications"]),
    mainCategory: get("Main Category"),
    subcategories: get("Subcategories"),
    altText: get("Alt Text"),
    thirdPartyTitle: get("Third-Party Title"),
    websiteTitle: get("Rug & Kilim Website Title"),
    description: get("Description"),
    footer: get("Footer for Volumes"),
    seo: {
      focusKeyphrase: get("Focus Keyphrase"),
      metaTitle: get("Meta Title"),
      slug: get("Slug"),
      metaDescription: get("Meta Description"),
      keyphraseSynonyms: get("Keyphrase Synonyms"),
      related: Object.keys(f)
        .filter((k) => /^Related Keyphrase/.test(k))
        .map((k) => get(k)),
      synonyms: synonymKeys.map((k) => get(k)),
    },
    statusHistory: parseStatusLine(p.statusLine),
    flags,
    fields: f,
  };
}

export function batchKey(b: ParsedBatch) {
  return b.header;
}
