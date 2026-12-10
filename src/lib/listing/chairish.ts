import type { SkuRecord } from "../doc/normalize";

/**
 * Chairish's Category, Styles, Materials and Color fields only take values picked from Chairish's own lists.
 * Each value here is an ordered list of candidates: the extension picks the first one that exists in the list
 * on the page, so a close-but-unknown word falls back to a broader one ("Rust" → "Burnt Orange" → "Orange").
 */
export type Pick = {
  options: string[][];
  max: number;
  /** values come from a server search, not a list on the page */
  search?: boolean;
  /** accept an option that starts with the candidate (for lists whose exact wording isn't known) */
  fuzzy?: boolean;
  /** pick the option whose weight range (lbs, the first numbers in its text) contains this */
  weightLbs?: number;
};

const title = (s: string) => s.trim().toLowerCase().replace(/(^|[\s-])\w/g, (m) => m.toUpperCase());
const uniq = (a: string[]) => [...new Set(a.filter(Boolean))];

// shades as Chairish names them (seen on the live form), then broader fallbacks
const COLOR_SYNONYMS: [RegExp, string[]][] = [
  [/multi|poly ?chrom/, ["Multi-Color", "Multicolor", "Multi"]],
  [/navy/, ["Navy Blue", "Ink Blue", "Blue"]],
  [/light blue|pale blue|sky/, ["Sky Blue", "Baby Blue", "Blue"]],
  [/royal|cobalt/, ["Royal Blue", "Blue"]],
  [/teal/, ["Teal", "Turquoise"]],
  [/turquoise|aqua/, ["Turquoise", "Aqua"]],
  [/rust/, ["Rust", "Burnt Orange", "Terra Cotta", "Orange"]],
  [/terra ?cotta/, ["Terra Cotta", "Orange"]],
  [/burgundy|wine/, ["Burgundy", "Red"]],
  [/maroon/, ["Maroon", "Burgundy", "Red"]],
  [/brick/, ["Brick Red", "Red"]],
  [/coral|salmon/, ["Salmon", "Coral", "Orange"]],
  [/peach|apricot/, ["Peach", "Apricot", "Orange"]],
  [/blush|rose/, ["Rose", "Blush", "Pink"]],
  [/lavender|lilac/, ["Lavender", "Purple"]],
  [/mauve/, ["Mauve", "Purple"]],
  [/ivory/, ["Ivory", "Cream", "White"]],
  [/cream|off.?white|ecru/, ["Cream", "Off-white", "Ecru", "White"]],
  [/beige/, ["Beige", "Tan"]],
  [/camel/, ["Camel", "Tan"]],
  [/khaki|sand/, ["Khaki", "Sand", "Tan"]],
  [/taupe/, ["Taupe", "Tan"]],
  [/chocolate|espresso|dark brown/, ["Chocolate", "Brown"]],
  [/mustard|ochre|saffron/, ["Mustard", "Yellow"]],
  [/gold/, ["Gold", "Yellow"]],
  [/olive/, ["Olive", "Green"]],
  [/sage/, ["Sage", "Green"]],
  [/emerald/, ["Emerald", "Green"]],
  [/charcoal/, ["Charcoal", "Gray"]],
  [/gr[ae]y/, ["Gray"]],
  [/silver/, ["Silver", "Platinum", "Gray"]],
];
const BASES = ["Black", "Blue", "Brown", "Gray", "Green", "Orange", "Pink", "Purple", "Red", "Tan", "Turquoise", "White", "Yellow"];

export function chairishColor(c: string): string[] {
  const l = c.toLowerCase().trim();
  if (!l) return [];
  const out = [title(c)];
  for (const [re, names] of COLOR_SYNONYMS) if (re.test(l)) out.push(...names);
  for (const b of BASES) if (l.includes(b.toLowerCase()) || (b === "Gray" && l.includes("grey"))) out.push(b);
  return uniq(out);
}

const MATERIALS: [RegExp, string[]][] = [
  [/\bwool\b/, ["Wool"]],
  [/\bcotton\b/, ["Cotton"]],
  [/art ?silk|bamboo ?silk|viscose|rayon/, ["Viscose", "Rayon"]],
  [/(?<!art |bamboo |art|bamboo)\bsilk\b/, ["Silk"]],
  [/\bjute\b/, ["Jute"]],
  [/\bhemp\b/, ["Hemp"]],
  [/\blinen\b/, ["Linen"]],
  [/goat/, ["Goat Hair", "Animal Hair", "Hair"]],
  [/camel/, ["Camel Hair", "Animal Hair", "Hair"]],
  [/horse ?hair/, ["Horsehair", "Horse Hair", "Hair"]],
  [/mohair/, ["Mohair"]],
  [/leather/, ["Leather"]],
  [/sisal/, ["Sisal"]],
  [/sea ?grass/, ["Seagrass"]],
  [/polyester/, ["Polyester", "Synthetic"]],
  [/nylon/, ["Nylon", "Synthetic"]],
  [/acrylic/, ["Acrylic", "Synthetic"]],
  [/polypropylene/, ["Polypropylene", "Synthetic"]],
];

export function chairishMaterials(content: string): string[][] {
  const l = content.toLowerCase();
  return MATERIALS.filter(([re]) => re.test(l)).map(([, names]) => names);
}

/** Styles: the rug's origin first (Chairish's popular rug styles are Islamic, Traditional and Turkish), then a broad one. */
export function chairishStyles(r: SkuRecord): string[][] {
  const t = [r.country, r.mainCategory, r.subcategories, ...(r.classifications ?? []), r.thirdPartyTitle, r.circa].join(" ").toLowerCase();
  const modern = /contemporary|modern|\bnew\b|transitional/.test(t) && !/mid[- ]century/.test(t);
  const rules: [RegExp, string[]][] = [
    [/art deco/, ["Art Deco"]],
    [/mid[- ]century/, ["Mid-Century Modern"]],
    [/morocc|berber|beni ourain|azilal|boucherouite/, ["Moroccan", "Tribal", "Boho Chic"]],
    [/persia|\biran/, ["Persian", "Islamic", "Traditional"]],
    [/caucas|kazak|shirvan/, ["Caucasian", "Tribal", "Traditional"]],
    [/afghan|baluch|turkmen/, ["Afghan", "Tribal", "Islamic"]],
    [/turk|anatolia|oushak|ushak/, ["Turkish", "Islamic", "Traditional"]],
    [/swed|scandinav|norw|danish|finn/, ["Scandinavian", "Swedish"]],
    [/india/, ["Indian", "Traditional"]],
    [/chin|peking|tibet/, ["Asian", "Chinese"]],
    [/fran|aubusson|savonnerie/, ["French", "Traditional"]],
    [/spain|spanish/, ["Spanish", "Traditional"]],
    [/portug/, ["Portuguese", "Traditional"]],
    [/belgi/, ["Belgian", "Traditional"]],
    [/netherland|dutch/, ["Dutch", "Traditional"]],
    [/german/, ["German", "Traditional"]],
    [/usa|america|navajo/, ["American", "Americana"]],
  ];
  const first = rules.find(([re]) => re.test(t))?.[1] ?? [];
  const broad = modern ? ["Contemporary", "Modern"] : ["Traditional"];
  return [modern ? ["Contemporary", "Modern", ...first] : first, broad].filter((o) => o.length);
}

/** Rugs category: runners vs area rugs by shape, then the broad "Rugs". Needs a Chairish account approved for rugs. */
export function chairishCategory(r: SkuRecord): string[] {
  const w = r.widthIn ?? 0;
  const l = r.lengthIn ?? 0;
  const runner = w && l && Math.max(w, l) / Math.min(w, l) >= 2.5;
  return runner ? ["Runners", "Runner Rugs", "Area Rugs", "Rugs"] : ["Area Rugs", "Rugs", "Rugs & Carpets"];
}

/**
 * Age, from the doc's Circa: a year range (e.g. "1950-1959") or "Antique"/"Vintage" in the title means a
 * vintage/antique rug, and Period Made is that decade ("1950s"; a wider range like "1920-1949" is matched by its
 * start, a 19th-century decade by "Mid 19th Century" etc. on the page). Anything else ("New") is a modern rug: 2020s.
 */
export function chairishAge(r: SkuRecord): { used: boolean; period: string } {
  const circa = (r.circa ?? "").trim();
  const years = /\d{4}/.test(circa) && !/new/i.test(circa);
  const used = years || /\b(antique|vintage)\b/i.test(r.thirdPartyTitle ?? "");
  if (!used) return { used: false, period: "2020s" };
  const decade = circa.match(/^(\d{3})0\s*-\s*\1\d$/);
  return { used: true, period: decade ? `${decade[1]}0s` : circa };
}

export function chairishPicks(r: SkuRecord) {
  const colors = uniq(r.colors ?? []);
  return {
    category: { options: [chairishCategory(r)], max: 1 } satisfies Pick,
    style: { options: chairishStyles(r), max: 2 } satisfies Pick,
    materials: { options: chairishMaterials(r.content), max: 4 } satisfies Pick,
    dominantColor: { options: colors[0] ? [chairishColor(colors[0])] : [], max: 1 } satisfies Pick,
    accentColors: { options: colors.slice(1, 4).map(chairishColor), max: 3 } satisfies Pick,
  };
}
