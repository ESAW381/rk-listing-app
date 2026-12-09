import { NextResponse } from "next/server";
import { checkNextDoc } from "@/lib/doc-uploads";

export const maxDuration = 300;

/** Daily, after the team's shift: re-read every linked batch doc so new upload marks get dated. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new NextResponse("Unauthorized", { status: 401 });
  const started = Date.now();
  const done: string[] = [];
  const results: unknown[] = [];
  while (Date.now() - started < 200_000) {
    const r = await checkNextDoc("Daily check", done);
    if (r.done) break;
    done.push(r.driveId);
    results.push(r.error ? { driveId: r.driveId, error: r.error } : { doc: r.name, newMarks: r.newMarks });
  }
  return NextResponse.json({ ok: true, checked: done.length, results });
}
