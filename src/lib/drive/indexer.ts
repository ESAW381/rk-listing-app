import { FOLDER_MIME, type DriveApi, type DriveFile } from "./client";
import { feetInchesToInches } from "../doc/normalize";

/**
 * Photo folder layout in the master folder ("Take Pictures LIC"):
 *
 *   <master>/
 *     2026-10-07 (13) LIC/        shoot folder: date, count, team
 *       IMG_xxxx.JPG, CR2/        raw camera files: ignored
 *       Done/
 *         36518/                  SKU folder
 *           36518_7'5x9'11_1.JPG  master photos, display order = trailing number
 *           36518_Webp/           web-sized copies
 *           36518_7'5x9'11.mp4    video (optional)
 *
 * Drive's name search does not reach these shared folders, so we walk the tree and build our own index.
 */

export type SkuFolderHit = {
  sku: string;
  folderId: string;
  shootFolder: string;
  shootFolderId: string;
  path: string;
};

export type MediaFile = {
  id: string;
  name: string;
  order: number | null;
  size: number;
  mimeType: string;
  dims: { widthIn: number; lengthIn: number } | null;
};

export type SkuMedia = {
  photos: MediaFile[];
  webp: MediaFile[];
  video: MediaFile | null;
};

const SHOOT_RE = /^\d{4}-\d{2}-\d{2}\b/;
const SKU_FOLDER_RE = /^\d{4,6}[A-Za-z]?$/;
const IMG_RE = /\.(jpe?g|png|webp|tiff?)$/i;
const VID_RE = /\.(mp4|mov|m4v)$/i;

/** Walk master -> shoot folders -> Done -> SKU folders. SKU folders placed directly in a shoot folder are found too. */
export async function crawlMaster(
  drive: DriveApi,
  masterId: string,
  onProgress?: (msg: string) => void,
): Promise<{ hits: SkuFolderHit[]; shoots: number }> {
  const shoots = (await drive.listChildren(masterId, { foldersOnly: true })).filter((f) => SHOOT_RE.test(f.name.trim()));
  const hits: SkuFolderHit[] = [];
  let i = 0;
  // small concurrency pool: Drive is fine with a few parallel list calls
  const queue = [...shoots];
  async function worker() {
    while (queue.length) {
      const shoot = queue.shift()!;
      i++;
      onProgress?.(`Scanning ${shoot.name.trim()} (${i}/${shoots.length})`);
      const children = await drive.listChildren(shoot.id, { foldersOnly: true });
      for (const c of children) {
        if (SKU_FOLDER_RE.test(c.name.trim())) {
          hits.push(hit(c, shoot, `${shoot.name.trim()}/${c.name.trim()}`));
        }
      }
      for (const done of children.filter((c) => c.name.trim().toLowerCase() === "done")) {
        for (const c of await drive.listChildren(done.id, { foldersOnly: true })) {
          if (SKU_FOLDER_RE.test(c.name.trim())) hits.push(hit(c, shoot, `${shoot.name.trim()}/Done/${c.name.trim()}`));
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return { hits, shoots: shoots.length };
}

function hit(folder: DriveFile, shoot: DriveFile, path: string): SkuFolderHit {
  return { sku: folder.name.trim(), folderId: folder.id, shootFolder: shoot.name.trim(), shootFolderId: shoot.id, path };
}

/** "36518_7'5x9'11_7.JPG" -> { order: 7, dims: {89, 119} } */
export function parseMediaName(name: string, sku: string): { order: number | null; dims: MediaFile["dims"] } {
  const base = name.replace(/\.[^.]+$/, "");
  const rest = base.startsWith(sku) ? base.slice(sku.length).replace(/^_/, "") : base;
  const parts = rest.split("_");
  const last = parts[parts.length - 1];
  const order = parts.length >= 2 && /^\d{1,3}$/.test(last) ? Number(last) : null;
  let dims: MediaFile["dims"] = null;
  const dimPart = parts.find((p) => /x/i.test(p));
  if (dimPart) {
    const [a, b] = dimPart.split(/x/i);
    const w = feetInchesToInches(a.includes("'") || a.includes("’") ? a : `${a}'`);
    const l = feetInchesToInches(b.includes("'") || b.includes("’") ? b : `${b}'`);
    if (w && l) dims = { widthIn: w, lengthIn: l };
  }
  return { order, dims };
}

const natural = (a: MediaFile, b: MediaFile) =>
  (a.order ?? 9999) - (b.order ?? 9999) || a.name.localeCompare(b.name, undefined, { numeric: true });

function toMedia(f: DriveFile, sku: string): MediaFile {
  const { order, dims } = parseMediaName(f.name, sku);
  return { id: f.id, name: f.name, order, dims, size: Number(f.size ?? 0), mimeType: f.mimeType };
}

/** List the photos, web copies and video in one SKU folder. */
export async function listSkuMedia(drive: DriveApi, sku: string, folderId: string): Promise<SkuMedia> {
  const files = await drive.listChildren(folderId);
  const photos = files.filter((f) => f.mimeType !== FOLDER_MIME && IMG_RE.test(f.name) && !/\.webp$/i.test(f.name));
  const video = files.find((f) => VID_RE.test(f.name)) ?? null;
  let webp = files.filter((f) => /\.webp$/i.test(f.name));
  const webpFolder = files.find((f) => f.mimeType === FOLDER_MIME && /webp/i.test(f.name));
  if (webpFolder) webp = webp.concat((await drive.listChildren(webpFolder.id)).filter((f) => IMG_RE.test(f.name)));
  return {
    photos: photos.map((f) => toMedia(f, sku)).sort(natural),
    webp: webp.map((f) => toMedia(f, sku)).sort(natural),
    video: video ? toMedia(video, sku) : null,
  };
}
