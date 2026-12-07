import { NextResponse } from "next/server";
import { verifyLink } from "@/lib/secrets";
import { getDrive } from "@/lib/drive/driver";
import { photoJpeg } from "@/lib/photos";
import { photoProfile } from "@/config/business";

export const maxDuration = 120;

/**
 * Public, signed, expiring photo links for marketplaces that fetch images themselves (Amazon).
 * Only links the app signed for a specific file work, and only until they expire.
 */
export async function GET(req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  const u = new URL(req.url);
  if (!verifyLink(fileId, u.searchParams.get("e"), u.searchParams.get("s"))) return new NextResponse("Link expired or invalid", { status: 403 });
  // ?p=1stdibs: that marketplace's size and quality (only changes how the signed photo is prepared)
  const jpg = await photoJpeg(await getDrive(), fileId, photoProfile(u.searchParams.get("p") ?? ""));
  return new NextResponse(new Uint8Array(jpg), {
    headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400", "content-disposition": `inline; filename="${fileId}.jpg"` },
  });
}
