import type { SkuRecord } from "../doc/normalize";
import { FIRSTDIBS_NEW_DATE } from "@/config/business";
import { chairishMaterials, type Pick } from "./chairish";

const ordinal = (c: number) => (c % 10 === 1 && c !== 11 ? `${c}st` : c % 10 === 2 && c !== 12 ? `${c}nd` : c % 10 === 3 && c !== 13 ? `${c}rd` : `${c}th`);

/**
 * 1stDibs' Date of Manufacture and Period, from the doc's Circa (different for every SKU).
 * Years in Circa: Date of Manufacture is that range ("1950-1959"), Period the matching option ("1950-1959",
 * "1950s", then "Mid-20th Century" / "20th Century"). No years ("New"): a modern rug, Date of Manufacture
 * FIRSTDIBS_NEW_DATE (2010) and Period "2010-".
 */
export function firstdibsAge(r: SkuRecord): { date: string; period: Pick; modern: boolean } {
  const circa = (r.circa ?? "").trim().replace(/\s*[-–]\s*/g, "-");
  const m = circa.match(/(\d{4})(?:-(\d{4}))?/);
  if (!m || /new/i.test(circa)) {
    return { date: FIRSTDIBS_NEW_DATE, period: { options: [["2010-", "2010-Present", "21st Century", "Early 21st Century"]], max: 1, search: true }, modern: true };
  }
  const start = Number(m[1]);
  const decade = Math.floor(start / 10) * 10;
  const c = Math.floor(start / 100) + 1;
  const part = start % 100 < 34 ? "Early" : start % 100 < 67 ? "Mid" : "Late";
  const date = m[2] ? `${m[1]}-${m[2]}` : m[1];
  const cands = [
    `${decade}-${decade + 9}`,
    `${decade}s`,
    `${part}-${ordinal(c)} Century`,
    `${part} ${ordinal(c)} Century`,
    `${ordinal(c)} Century`,
  ];
  if (decade >= 2010) cands.unshift("2010-");
  return { date, period: { options: [[...new Set(cands)]], max: 1, search: true }, modern: false };
}

const ORIGIN_SYNONYMS: Record<string, string[]> = {
  persia: ["Iran", "Persia"],
  iran: ["Iran"],
  usa: ["United States", "USA"],
  "united states": ["United States"],
  turkey: ["Turkey", "Türkiye"],
  netherlands: ["Netherlands", "The Netherlands"],
  uk: ["United Kingdom", "England"],
};

/** Place of Origin: the doc's country in 1stDibs' wording. */
export function firstdibsOrigin(country: string): string[] {
  const c = country.trim();
  return c ? [...new Set([...(ORIGIN_SYNONYMS[c.toLowerCase()] ?? []), c])] : [];
}

/** Techniques: flat-woven kilims, hooked and tufted rugs by name, everything else hand-knotted. */
export function firstdibsTechniques(r: SkuRecord): string[] {
  const t = [r.thirdPartyTitle, r.mainCategory, r.subcategories, ...(r.classifications ?? [])].join(" ").toLowerCase();
  if (/kilim|flat.?weave|flatwoven|dhurrie|soumak/.test(t)) return ["Hand-Woven", "Woven", "Flat-Woven"];
  if (/hooked/.test(t)) return ["Hand-Hooked", "Hooked"];
  if (/tufted/.test(t)) return ["Hand-Tufted", "Tufted"];
  return ["Hand-Knotted"];
}

/** Rough weight for 1stDibs' weight range: about 0.6 lb per sq ft for a knotted rug, 0.35 for a flat-weave. */
export function firstdibsWeightLbs(r: SkuRecord): number | null {
  if (!r.widthIn || !r.lengthIn) return null;
  const sqft = (r.widthIn * r.lengthIn) / 144;
  const flat = firstdibsTechniques(r)[0] === "Hand-Woven";
  return Math.round(sqft * (flat ? 0.35 : 0.6));
}

/** Item condition for a vintage piece, from the doc's condition paragraph ("enjoys good condition for its age"). */
export function firstdibsCondition(conditionText: string, r: SkuRecord): string[] {
  const t = `${conditionText} ${(r.classifications ?? []).join(" ")}`.toLowerCase();
  if (/pristine|excellent|mint/.test(t)) return ["Excellent"];
  if (/very good/.test(t)) return ["Very Good", "Good"];
  if (/\bfair\b|worn|distressed/.test(t)) return ["Fair", "Distressed"];
  return ["Good"];
}

/** Materials from the doc's content line ("Wool pile on cotton foundation" → Wool, Cotton), picked from 1stDibs' list. */
export const firstdibsMaterials = (r: SkuRecord): Pick => ({ options: chairishMaterials(r.content), max: 4, search: true });
