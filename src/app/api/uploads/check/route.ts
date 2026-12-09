import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentMember } from "@/lib/session";
import { checkNextDoc } from "@/lib/doc-uploads";

// one batch doc per call (a big doc takes a minute or two); the page calls again until all are done
export const maxDuration = 300;

export async function POST(req: Request) {
  const me = await currentMember();
  if (!me) return NextResponse.json({ ok: false, message: "Signed out" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { skip?: unknown };
  const skip = Array.isArray(body.skip) ? body.skip.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
  try {
    const r = await checkNextDoc(me, skip);
    if (r.done) revalidatePath("/uploads");
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ ok: false, message: (e as Error).message }, { status: 500 });
  }
}
