import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";
import { canManageConnections } from "@/lib/auth";
import { getConnection } from "@/lib/connections";
import { authorizeUrl, etsyRedirectUri, pkcePair } from "@/lib/platforms/etsy";
import { seal } from "@/lib/secrets";

/** Sends the admin to Etsy to approve the app for the shop (OAuth with PKCE). */
export async function GET(req: Request) {
  const me = await currentMember();
  if (!me || !canManageConnections(me)) return NextResponse.redirect(new URL("/settings?etsy=forbidden", req.url));
  const c = await getConnection("etsy");
  if (!c.secret?.keystring) return NextResponse.redirect(new URL("/settings?etsy=nokeys", req.url));
  const { verifier, challenge, state } = pkcePair();
  const res = NextResponse.redirect(authorizeUrl(c.secret.keystring, etsyRedirectUri(req), challenge, state));
  res.cookies.set("rk_etsy_oauth", seal({ verifier, state, by: me, at: Date.now() }).toString("base64url"), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/connect/etsy",
    maxAge: 600,
  });
  return res;
}
