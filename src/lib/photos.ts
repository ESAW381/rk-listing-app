import sharp from "sharp";
import type { DriveApi } from "./drive/client";
import type { MediaFile, SkuMedia } from "./drive/indexer";
import { PLATFORM_INFO, PHOTO_PROFILES, type PhotoProfile, type Platform } from "@/config/business";

/** The photos a platform gets: masters in display order (web copies if there are no masters), capped at the platform's limit. */
export function platformPhotos(media: SkuMedia | null, platform: Platform): MediaFile[] {
  if (!media) return [];
  const source = media.photos.length ? media.photos : media.webp;
  const max = PLATFORM_INFO[platform].maxPhotos ?? source.length;
  return source.slice(0, max);
}

/**
 * A JPEG that fits inside max × max px, proportions kept (no crop, no padding).
 * Default: fetched pre-resized from Drive when the bridge allows it (fast).
 * fromOriginal: the full master is downloaded and resized here with Lanczos, so nothing passes through Drive's
 * own thumbnail compression; saved at high quality with full colour detail (4:4:4) in sRGB.
 */
export async function photoJpeg(drive: DriveApi, fileId: string, profile: PhotoProfile | number = PHOTO_PROFILES.default): Promise<Buffer> {
  const p = typeof profile === "number" ? { ...PHOTO_PROFILES.default, maxPx: profile } : profile;
  let buf: Buffer | null = null;
  if (p.fromOriginal) buf = await drive.download(fileId).catch(() => null);
  if (!buf) buf = (drive.image ? (await drive.image(fileId, p.maxPx))?.data : null) ?? (await drive.download(fileId));
  return resizeJpeg(buf, p);
}

export function resizeJpeg(buf: Buffer, p: PhotoProfile): Promise<Buffer> {
  return sharp(buf, { failOn: "none" })
    .rotate() // honour the camera's orientation
    .resize({ width: p.maxPx, height: p.maxPx, fit: "inside", withoutEnlargement: true, kernel: "lanczos3" })
    .withIccProfile("srgb")
    .jpeg({ quality: p.quality, chromaSubsampling: p.quality >= 90 ? "4:4:4" : "4:2:0", mozjpeg: true })
    .toBuffer();
}
