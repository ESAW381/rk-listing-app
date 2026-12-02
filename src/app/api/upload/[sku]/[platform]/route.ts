import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";
import { PLATFORMS, type Platform } from "@/config/business";
import { runUpload, type UploadMode } from "@/lib/upload";

// uploading 20 photos to Etsy can take a while
export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: Promise<{ sku: string; platform: string }> }) {
  const me = await currentMember();
  if (!me) return NextResponse.json({ ok: false, message: "Signed out. Sign in again." }, { status: 401 });
  const { sku, platform } = await params;
  if (!PLATFORMS.includes(platform as Platform)) return NextResponse.json({ ok: false, message: "Unknown platform" }, { status: 400 });
  const { mode } = (await req.json().catch(() => ({}))) as { mode?: UploadMode };
  if (mode !== "check" && mode !== "upload") return NextResponse.json({ ok: false, message: "mode must be check or upload" }, { status: 400 });
  const origin = process.env.APP_URL ?? new URL(req.url).origin;
  try {
    return NextResponse.json(await runUpload(sku, platform as Platform, mode, me, origin));
  } catch (e) {
    return NextResponse.json({ ok: false, message: (e as Error).message });
  }
}
