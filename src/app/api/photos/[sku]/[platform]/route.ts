import { NextResponse } from "next/server";
import JSZip from "jszip";
import { currentMember } from "@/lib/session";
import { getSkuView, logEvent } from "@/lib/repo";
import { getDrive } from "@/lib/drive/driver";
import { PLATFORMS, photoProfile, type Platform } from "@/config/business";
import { photoJpeg, platformPhotos } from "@/lib/photos";

export const maxDuration = 300;

/**
 * Photo pack for one platform: master JPGs from Drive, in display order, prepared to that platform's photo profile
 * (1stDibs: the masters resized to fit 2500 × 2500 px, high-quality JPEG; others: 3000 px), named SKU_01.jpg …
 */
export async function GET(_: Request, { params }: { params: Promise<{ sku: string; platform: string }> }) {
  const me = await currentMember();
  if (!me) return new NextResponse("Unauthorized", { status: 401 });
  const { sku, platform } = await params;
  if (!PLATFORMS.includes(platform as Platform)) return new NextResponse("Unknown platform", { status: 400 });
  const view = await getSkuView(sku);
  const media = view?.state.media;
  if (!media) return new NextResponse("No photos for this SKU yet", { status: 404 });

  const zip = new JSZip();
  const drive = await getDrive();
  const profile = photoProfile(platform);
  const files = platformPhotos(media, platform as Platform);
  // a few at a time: masters are 16–22 MB each
  const out_ = new Array<Buffer>(files.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, files.length) }, async () => {
      while (next < files.length) {
        const i = next++;
        out_[i] = await photoJpeg(drive, files[i].id, profile);
      }
    }),
  );
  out_.forEach((b, i) => zip.file(`${sku}_${String(i + 1).padStart(2, "0")}.jpg`, b));
  const n = files.length;
  const out = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
  await logEvent(me, "download_photos", sku, { platform, count: n });
  return new NextResponse(new Uint8Array(out), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${sku}_${platform}_photos.zip"`,
    },
  });
}
