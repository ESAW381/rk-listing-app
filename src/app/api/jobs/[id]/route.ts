import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";
import { cancelJob, retryJob } from "@/lib/jobs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await currentMember();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const { id } = await params;
  const { action } = (await req.json().catch(() => ({}))) as { action?: string };
  const ok = action === "cancel" ? await cancelJob(Number(id), me) : action === "retry" ? await retryJob(Number(id)) : false;
  return NextResponse.json({ ok });
}
