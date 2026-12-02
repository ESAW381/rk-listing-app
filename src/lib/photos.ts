import sharp from "sharp";
import type { DriveApi } from "./drive/client";
import type { MediaFile, SkuMedia } from "./drive/indexer";
import { PLATFORM_INFO, type Platform } from "@/config/business";

/** The photos a platform gets: masters in display order (web copies if there are no masters), capped at the platform's limit. */
export function platformPhotos(media: SkuMedia | null, platform: Platform): MediaFile[] {
  if (!media) return [];
  const source = media.photos.length ? media.photos : media.webp;
  const max = PLATFORM_INFO[platform].maxPhotos ?? source.length;
  return source.slice(0, max);
}

/** A JPEG no larger than `max` px on the long edge, fetched pre-resized from Drive when the bridge allows it. */
export async function photoJpeg(drive: DriveApi, fileId: string, max = 3000): Promise<Buffer> {
  const resized = drive.image ? await drive.image(fileId, max) : null;
  const buf = resized?.data ?? (await drive.download(fileId));
  return sharp(buf).rotate().resize({ width: max, height: max, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
}
