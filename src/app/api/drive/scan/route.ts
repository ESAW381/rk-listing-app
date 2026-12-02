import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";
import { verifyLink } from "@/lib/secrets";
import { scanDrive } from "@/lib/drive/sync";
import { allSkuIds } from "@/lib/repo";

export const maxDuration = 300;

/**
 * Runs a full Drive scan. Signed-in team members, or a short-lived signed link
 * (for scheduled scans and remote diagnosis), only.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const me = (await currentMember()) ?? (verifyLink("drive-scan", u.searchParams.get("e"), u.searchParams.get("s")) ? "system" : null);
  if (!me) return NextResponse.json({ ok: false, message: "Not allowed" }, { status: 401 });
  const started = Date.now();
  try {
    const r = await scanDrive(me, await allSkuIds());
    return NextResponse.json({ ok: true, shoots: r.shoots, folders: r.folders, found: r.found, missing: r.missing, ms: Date.now() - started });
  } catch (e) {
    return NextResponse.json({ ok: false, message: (e as Error).message, ms: Date.now() - started });
  }
}
