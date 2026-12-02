import type { DriveApi } from "./client";
import { getDrive } from "./driver";
import { crawlMaster, listSkuMedia } from "./indexer";
import { driveFolderFor, saveDriveIndex, saveMedia, logEvent, mediaWork } from "../repo";

export function masterFolderId() {
  const id = process.env.DRIVE_MASTER_FOLDER_ID;
  if (!id) throw new Error("DRIVE_MASTER_FOLDER_ID is not set");
  return id;
}

/** Walk the whole master folder and rebuild the SKU -> folder index. */
export async function refreshDriveIndex(actor: string, drive?: DriveApi) {
  drive ??= await getDrive();
  // the bridge walks the whole tree on Google's side in one request; otherwise walk it folder by folder
  const { hits, shoots } = drive.crawl ? await drive.crawl(masterFolderId()) : await crawlMaster(drive, masterFolderId());
  await saveDriveIndex(hits);
  await logEvent(actor, "refresh_drive_index", null, { shoots, folders: hits.length });
  return { shoots, folders: hits.length };
}

/** List photos for the given SKUs from their indexed folders. Returns which SKUs still have no folder. */
export async function refreshMedia(skus: string[], drive?: DriveApi, concurrency = 8) {
  const d = drive ?? (await getDrive());
  const missing: string[] = [];
  let found = 0;
  const queue = [...skus];
  async function worker() {
    while (queue.length) {
      const sku = queue.shift()!;
      const folder = await driveFolderFor(sku);
      if (!folder) {
        missing.push(sku);
        continue;
      }
      const media = await listSkuMedia(d, sku, folder.folder_id);
      await saveMedia(sku, folder.folder_id, folder.path, media);
      found++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, skus.length)) }, worker));
  return { found, missing };
}

/**
 * Drive scan: rebuild the SKU → folder index, then list photos only where needed — SKUs never listed,
 * SKUs whose newest shoot folder changed, plus any SKUs passed in `force` (e.g. the one being rechecked).
 * Re-listing every SKU on every scan doesn't scale (each folder is a round trip through Google).
 * Logged either way, so a failed scan shows in the activity log and server logs.
 */
export async function scanDrive(actor: string, force: string[] = [], driveApi?: DriveApi) {
  try {
    const drive = driveApi ?? (await getDrive());
    const idx = await refreshDriveIndex(actor, drive);
    const work = await mediaWork();
    const todo = [...new Set([...work.stale, ...force.filter((s) => !work.noFolder.includes(s))])];
    const listed = await refreshMedia(todo, drive);
    const after = await mediaWork();
    const result = { ...idx, listed: listed.found, withPhotos: after.withPhotos, missing: after.noFolder };
    await logEvent(actor, "drive_scan", null, { shoots: idx.shoots, folders: idx.folders, listed: result.listed, withPhotos: result.withPhotos, missing: result.missing.length });
    return result;
  } catch (e) {
    console.error("[drive-scan] failed:", e);
    await logEvent(actor, "drive_scan_failed", null, { error: (e as Error).message }).catch(() => {});
    throw e;
  }
}
