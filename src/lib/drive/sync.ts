import type { DriveApi } from "./client";
import { getDrive } from "./driver";
import { crawlMaster, listSkuMedia } from "./indexer";
import { driveFolderFor, saveDriveIndex, saveMedia, logEvent } from "../repo";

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
export async function refreshMedia(skus: string[], drive?: DriveApi) {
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
  await Promise.all(Array.from({ length: 4 }, worker));
  return { found, missing };
}
