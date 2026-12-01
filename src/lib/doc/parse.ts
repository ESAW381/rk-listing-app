import JSZip from "jszip";

/**
 * Batch doc parser.
 *
 * The team's batch docs are Word files where:
 *   - a batch header paragraph looks like "(Start -071026-  13) LIC"
 *   - each SKU is a level-0 list item: "36518 done" (free-text notes may follow the SKU)
 *   - each field is a level-1 list item: "Label: value"
 *   - an empty level-1 item holds the embedded reference photo of the rug
 *   - continuation paragraphs (the long description) follow their field
 *   - a status line like "1stdibs(S), Website(S)" closes the SKU
 *
 * List letters/numbers are Word numbering, not text, so we read the XML directly.
 */

export type RawParagraph = {
  text: string;
  level: number | null; // Word list level (ilvl), null when not a list item
  imageRelIds: string[];
};

export type ParsedSku = {
  sku: string;
  note: string; // text after the SKU on its line, minus "done"
  batchHeader: string | null;
  group: string | null; // sub-section label inside a batch, e.g. "Additional SKUs", "Auction Pieces"
  fields: Record<string, string>; // label -> value (multi-paragraph values joined with \n)
  fieldOrder: string[];
  statusLine: string | null;
  thumbnail: { mime: string; data: Uint8Array } | null;
};

export type ParsedBatch = {
  header: string;
  date: string | null; // ISO yyyy-mm-dd from the header's ddmmyy token
  count: number | null; // number after the date = SKUs newly photographed in this shoot
  team: string | null; // trailing tag, e.g. "LIC"
};

export type ParsedDoc = {
  batches: ParsedBatch[];
  skus: ParsedSku[];
  warnings: string[];
};

const HEADER_RE = /^\(\s*Start\s*-?\s*(\d{6})\s*-?\s*(\d+)?\s*\)\s*(.*)$/i;
const SKU_RE = /^(\d{4,6}[A-Za-z]?)\b\s*(.*)$/;
const FIELD_RE = /^([A-Za-z][A-Za-z0-9 &'()\-/]{1,40}?)\s*:\s*([\s\S]*)$/;
const GROUP_RE = /^[A-Za-z][A-Za-z &'\-]{2,40}$/;
const STATUS_RE = /^(1st\s*dibs|website|etsy|chairish|pamono|amazon|wayfair)\s*\(/i;

/** Labels the template uses. Used to tell a real field from a description line that happens to contain a colon. */
export const KNOWN_LABELS = [
  "Dimensions",
  "Price",
  "Classifications",
  "Main Category",
  "Subcategories",
  "Country",
  "Circa",
  "Content",
  "Color",
  "SPARS Colors",
  "Alt Text",
  "Third-Party Title",
  "Rug & Kilim Website Title",
  "Description",
  "Footer for Volumes",
  "Focus Keyphrase",
  "Meta Title",
  "Slug",
  "Meta Description",
  "Keyphrase Synonyms",
  "Related Keyphrase(1)",
  "Synonyms",
  "Related Keyphrase (2)",
] as const;

const KNOWN_SET = new Set(KNOWN_LABELS.map((l) => normLabel(l)));

function normLabel(s: string) {
  return s.toLowerCase().replace(/\s+/g, "");
}

function decodeXml(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

/** Extract paragraphs (text, list level, embedded images) from word/document.xml. */
export function paragraphsFromXml(xml: string): RawParagraph[] {
  const out: RawParagraph[] = [];
  const pRe = /<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g;
  for (const m of xml.matchAll(pRe)) {
    const p = m[0];
    const lvlMatch = p.match(/<w:numPr>[\s\S]*?<w:ilvl w:val="(\d+)"/);
    const level = lvlMatch ? Number(lvlMatch[1]) : p.includes("<w:numPr>") ? 0 : null;
    let text = "";
    const tokRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g;
    for (const t of p.matchAll(tokRe)) {
      if (t[1] !== undefined) text += decodeXml(t[1]);
      else if (t[0] === "<w:tab/>") text += "\t";
      else text += "\n";
    }
    const imageRelIds = [...p.matchAll(/r:embed="([^"]+)"/g)].map((x) => x[1]);
    out.push({ text, level, imageRelIds });
  }
  return out;
}

export function parseHeader(line: string): ParsedBatch | null {
  const m = line.trim().match(HEADER_RE);
  if (!m) return null;
  const [, ddmmyy, count, rest] = m;
  const dd = ddmmyy.slice(0, 2);
  const mm = ddmmyy.slice(2, 4);
  const yy = ddmmyy.slice(4, 6);
  const day = Number(dd);
  const month = Number(mm);
  const date = day >= 1 && day <= 31 && month >= 1 && month <= 12 ? `20${yy}-${mm}-${dd}` : null;
  return {
    header: line.trim(),
    date,
    count: count ? Number(count) : null,
    team: rest.trim() || null,
  };
}

/** Core state machine over paragraphs. Pure — exported for tests. */
export function parseParagraphs(
  paras: RawParagraph[],
  images: Map<string, { mime: string; data: Uint8Array }> = new Map(),
): ParsedDoc {
  const batches: ParsedBatch[] = [];
  const skus: ParsedSku[] = [];
  const warnings: string[] = [];
  let currentHeader: string | null = null;
  let currentGroup: string | null = null;
  let cur: ParsedSku | null = null;
  let field: string | null = null;

  for (const p of paras) {
    const text = p.text.replace(/ /g, " ").trimEnd();
    const trimmed = text.trim();

    const header = p.level === null ? parseHeader(trimmed) : null;
    if (header) {
      batches.push(header);
      currentHeader = header.header;
      currentGroup = null;
      cur = null;
      field = null;
      continue;
    }

    const skuMatch = p.level === 0 ? trimmed.match(SKU_RE) : null;
    if (skuMatch) {
      cur = {
        sku: skuMatch[1],
        note: skuMatch[2].replace(/\bdone\b/i, "").trim(),
        batchHeader: currentHeader,
        group: currentGroup,
        fields: {},
        fieldOrder: [],
        statusLine: null,
        thumbnail: null,
      };
      skus.push(cur);
      field = null;
      continue;
    }
    if (p.level === null && GROUP_RE.test(trimmed) && !STATUS_RE.test(trimmed) && !FIELD_RE.test(trimmed)) {
      currentGroup = trimmed;
      cur = null;
      field = null;
      continue;
    }
    if (!cur) {
      if (trimmed) warnings.push(`Text outside any SKU ignored: "${trimmed.slice(0, 60)}"`);
      continue;
    }

    if (p.imageRelIds.length && !cur.thumbnail) {
      const img = images.get(p.imageRelIds[0]);
      if (img) cur.thumbnail = img;
    }
    if (!trimmed) continue;

    if (STATUS_RE.test(trimmed)) {
      cur.statusLine = trimmed;
      field = null;
      continue;
    }

    const fm = trimmed.match(FIELD_RE);
    if (fm && (p.level === 1 || KNOWN_SET.has(normLabel(fm[1])))) {
      let label = fm[1].trim();
      // the template repeats "Synonyms" twice: keep both by position
      if (cur.fields[label] !== undefined) {
        let n = 2;
        while (cur.fields[`${label} (${n})`] !== undefined) n++;
        label = `${label} (${n})`;
      }
      cur.fields[label] = fm[2].trim();
      cur.fieldOrder.push(label);
      field = label;
      continue;
    }

    if (field) {
      cur.fields[field] = (cur.fields[field] ? cur.fields[field] + "\n" : "") + trimmed;
    } else {
      warnings.push(`SKU ${cur.sku}: unlabelled line ignored: "${trimmed.slice(0, 60)}"`);
    }
  }

  for (const s of skus) {
    const missing = KNOWN_LABELS.filter((l) => s.fields[l] === undefined);
    if (missing.length) warnings.push(`SKU ${s.sku}: missing field(s) ${missing.join(", ")}`);
  }
  return { batches, skus, warnings };
}

/** Parse a .docx buffer. */
/** Works in Node and in the browser (no Node-only APIs). */
export async function parseDocx(buf: ArrayBuffer | Uint8Array | Blob): Promise<ParsedDoc> {
  const zip = await JSZip.loadAsync(buf);
  const docFile = zip.file("word/document.xml");
  if (!docFile) throw new Error("Not a Word document (word/document.xml missing)");
  const xml = await docFile.async("string");

  const images = new Map<string, { mime: string; data: Uint8Array }>();
  const relsFile = zip.file("word/_rels/document.xml.rels");
  if (relsFile) {
    const rels = await relsFile.async("string");
    for (const r of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = r[0].match(/Id="([^"]+)"/)?.[1];
      const target = r[0].match(/Target="([^"]+)"/)?.[1];
      if (!id || !target || !/^media\//.test(target)) continue;
      const f = zip.file(`word/${target}`);
      if (!f) continue;
      const ext = target.split(".").pop()!.toLowerCase();
      const mime = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : "image/jpeg";
      images.set(id, { mime, data: await f.async("uint8array") });
    }
  }
  return parseParagraphs(paragraphsFromXml(xml), images);
}
