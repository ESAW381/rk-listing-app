import { NextResponse } from "next/server";
import { extMember, unauthorized } from "@/lib/ext/auth";
import { logEvent, setAppState } from "@/lib/repo";

/**
 * "Learn this form": the extension sends the field list of the real 1stDibs / Chairish new-listing page
 * (labels, names, types, options; never values), so exact selectors can be set without guessing.
 */
export async function POST(req: Request) {
  const me = await extMember(req);
  if (!me) return unauthorized();
  const b = (await req.json().catch(() => ({}))) as { platform?: string; url?: string; fields?: unknown[]; buttons?: unknown[] };
  if (b.platform !== "1stdibs" && b.platform !== "chairish") return NextResponse.json({ ok: false, message: "Open a 1stDibs or Chairish new-listing page first." }, { status: 400 });
  const fields = (b.fields ?? []).slice(0, 400);
  await setAppState(`formmap:${b.platform}`, { url: String(b.url ?? "").slice(0, 500), fields, buttons: (b.buttons ?? []).slice(0, 60), by: me, at: new Date().toISOString() });
  await logEvent(me, "form_learned", null, { platform: b.platform, fields: fields.length });
  return NextResponse.json({ ok: true, message: `Saved ${fields.length} fields from the ${b.platform === "1stdibs" ? "1stDibs" : "Chairish"} form.` });
}
