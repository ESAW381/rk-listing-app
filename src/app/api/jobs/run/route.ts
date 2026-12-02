import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";
import { runNextServerJob } from "@/lib/jobs";

// one Etsy upload with 20 photos can take a minute; each request runs exactly one job
export const maxDuration = 300;

/** Runs the next queued Etsy/Amazon job. The page calls this in a loop while jobs are waiting. */
export async function POST(req: Request) {
  const me = await currentMember();
  if (!me) return NextResponse.json({ ok: false, message: "Signed out" }, { status: 401 });
  const origin = process.env.APP_URL ?? new URL(req.url).origin;
  const r = await runNextServerJob(me, origin);
  return NextResponse.json({ ok: true, ran: r ? { id: r.job.id, sku: r.job.sku, platform: r.job.platform, ok: r.result.ok, message: r.job.message } : null });
}
