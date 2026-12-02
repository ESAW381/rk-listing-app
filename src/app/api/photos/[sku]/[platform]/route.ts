import { NextResponse } from "next/server";
import JSZip from "jszip";
import sharp from "sharp";
import { currentMember } from "@/lib/session";
import { getSkuView, logEvent } from "@/lib/repo";
import { getDrive } from "@/lib/drive/driver";
import { PLATFORMS, PLATFORM_INFO, type Platform } from "@/config/business";

export const maxDuration = 300;

/**
 * Photo pack for one platform: master JPGs from Drive, in display order,
 * resized to 3000px on the long edge (plenty for every platform, far smaller than the 16–22 MB originals),
 * named SKU_01.jpg, SKU_02.jpg …
 */
export async function GET(_: Request, { params }: { params: Promise<{ sku: string; platform: string }> }) {
  const me = await currentMember();
  if (!me) return new NextResponse("Unauthorized", { status: 401 });
  const { sku, platform } = await params;
  if (!PLATFORMS.includes(platform as Platform)) return new NextResponse("Unknown platform", { status: 400 });
  const view = await getSkuView(sku);
  const media = view?.state.media;
  if (!media) return new NextResponse("No photos for this SKU yet", { status: 404 });

  const source = media.photos.length ? media.photos : media.webp;
  const max = PLATFORM_INFO[platform as Platform].maxPhotos ?? source.length;
  const zip = new JSZip();
  const drive = await getDrive();
  let n = 0;
  for (const f of source.slice(0, max)) {
    // a 3000px copy straight from Drive when available, so the 16–22 MB originals never cross the wire
    const resized = drive.image ? await drive.image(f.id, 3000) : null;
    const buf = resized?.data ?? (await drive.download(f.id));
    const jpg = await sharp(buf).rotate().resize({ width: 3000, height: 3000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    n++;
    zip.file(`${sku}_${String(n).padStart(2, "0")}.jpg`, jpg);
  }
  const out = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
  await logEvent(me, "download_photos", sku, { platform, count: n });
  return new NextResponse(new Uint8Array(out), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${sku}_${platform}_photos.zip"`,
    },
  });
}
