import { NextResponse } from "next/server";
import sharp from "sharp";
import { currentMember } from "@/lib/session";
import { getThumbnail } from "@/lib/repo";

const cache = new Map<string, Buffer>();

/** Reference photo embedded in the batch doc, resized (the originals are ~0.8 MB PNGs). */
export async function GET(req: Request, { params }: { params: Promise<{ sku: string }> }) {
  if (!(await currentMember())) return new NextResponse("Unauthorized", { status: 401 });
  const { sku } = await params;
  const w = Math.min(Number(new URL(req.url).searchParams.get("w")) || 240, 1200);
  const key = `${sku}:${w}`;
  let out = cache.get(key);
  if (!out) {
    const t = await getThumbnail(sku);
    if (!t) return new NextResponse("Not found", { status: 404 });
    out = await sharp(t.data).resize({ width: w, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    cache.set(key, out);
  }
  return new NextResponse(new Uint8Array(out), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" } });
}
