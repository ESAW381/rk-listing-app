import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";
import { enqueue, jobsFor } from "@/lib/jobs";
import { PLATFORMS, type Platform } from "@/config/business";

/** Queue "Upload all" for some SKUs. */
export async function POST(req: Request) {
  const me = await currentMember();
  if (!me) return NextResponse.json({ ok: false, message: "Signed out" }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { skus?: string[]; platforms?: string[] };
  const skus = (b.skus ?? []).filter((s) => /^\d{3,7}$/.test(s)).slice(0, 500);
  if (!skus.length) return NextResponse.json({ ok: false, message: "No SKUs" }, { status: 400 });
  const only = b.platforms?.filter((p): p is Platform => PLATFORMS.includes(p as Platform));
  return NextResponse.json({ ok: true, ...(await enqueue(skus, me, only?.length ? only : undefined)) });
}

/** Latest job per SKU+platform, for the progress view. */
export async function GET(req: Request) {
  const me = await currentMember();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const skus = (new URL(req.url).searchParams.get("skus") ?? "").split(",").filter(Boolean).slice(0, 500);
  return NextResponse.json({ ok: true, jobs: await jobsFor(skus) });
}
