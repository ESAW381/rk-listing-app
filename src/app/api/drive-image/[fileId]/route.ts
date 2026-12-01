import { NextResponse } from "next/server";
import sharp from "sharp";
import { currentMember } from "@/lib/session";
import { googleDrive } from "@/lib/drive/client";

// Small in-process cache so scrolling a SKU page doesn't re-download from Drive.
const cache = new Map<string, Buffer>();

export async function GET(req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  if (!(await currentMember())) return new NextResponse("Unauthorized", { status: 401 });
  const { fileId } = await params;
  const w = Math.min(Number(new URL(req.url).searchParams.get("w")) || 480, 1600);
  const key = `${fileId}:${w}`;
  let out = cache.get(key);
  if (!out) {
    try {
      const src = await googleDrive.download(fileId);
      out = await sharp(src).rotate().resize({ width: w, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
      if (cache.size > 300) cache.delete(cache.keys().next().value!);
      cache.set(key, out);
    } catch (e) {
      return new NextResponse(`Drive error: ${(e as Error).message}`, { status: 502 });
    }
  }
  return new NextResponse(new Uint8Array(out), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400" },
  });
}
