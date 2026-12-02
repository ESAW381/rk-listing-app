import { NextResponse } from "next/server";
import { extMember, unauthorized } from "@/lib/ext/auth";
import { reportExtensionResult } from "@/lib/jobs";

/** The extension reports what happened: done (published), needs_review (filled, waiting for the VA), failed. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await extMember(req);
  if (!me) return unauthorized();
  const { id } = await params;
  const b = (await req.json().catch(() => ({}))) as { status?: string; url?: string; message?: string };
  if (!["done", "failed", "needs_review"].includes(b.status ?? "")) return NextResponse.json({ ok: false, message: "status must be done, failed or needs_review" }, { status: 400 });
  const url = b.url && /^https:\/\/([a-z0-9-]+\.)*(1stdibs|chairish)\.com\//i.test(b.url) ? b.url : null;
  try {
    await reportExtensionResult(Number(id), me, b.status as "done" | "failed" | "needs_review", url, (b.message ?? "").slice(0, 1000) || null);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, message: (e as Error).message }, { status: 409 });
  }
}
