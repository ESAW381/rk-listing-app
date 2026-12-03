import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentMember } from "@/lib/session";
import { refreshBatch } from "@/lib/batch-refresh";

// re-reading a large doc plus a Drive photo scan can take a minute or two
export const maxDuration = 300;

/** "Refresh data": re-check the batch doc in Drive for edits, and the batch's photos. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await currentMember();
  if (!me) return NextResponse.json({ ok: false, message: "Signed out" }, { status: 401 });
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ ok: false, message: "Bad batch" }, { status: 400 });
  const b = (await req.json().catch(() => ({}))) as { link?: string };
  try {
    const report = await refreshBatch(id, me, typeof b.link === "string" ? b.link.slice(0, 500) : undefined);
    revalidatePath("/", "layout");
    return NextResponse.json({ ok: true, report });
  } catch (e) {
    return NextResponse.json({ ok: false, message: (e as Error).message }, { status: 500 });
  }
}
