import { NextResponse } from "next/server";
import { readExtToken } from "@/lib/secrets";
import { teamMembers } from "@/lib/auth";
import { appState } from "@/lib/repo";

/** Resolve the VA behind an extension request (Authorization: Bearer rkx1…). */
export async function extMember(req: Request): Promise<string | null> {
  const t = readExtToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));
  if (!t || !teamMembers().includes(t.member)) return null;
  const rev = await appState("ext_revoked_before");
  if (rev && t.iat < Number(rev.at)) return null;
  return t.member;
}

export const unauthorized = () =>
  NextResponse.json({ ok: false, message: "The extension isn't paired, or its code was revoked. Pair it again from Settings → Chrome extension." }, { status: 401 });
