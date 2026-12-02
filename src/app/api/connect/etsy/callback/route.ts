import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getConnection, saveConnection } from "@/lib/connections";
import { etsyClient, etsyRedirectUri, exchangeCode } from "@/lib/platforms/etsy";
import { unseal } from "@/lib/secrets";
import { logEvent } from "@/lib/repo";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const back = (q: string) => {
    const r = NextResponse.redirect(new URL(`/settings?etsy=${q}`, req.url));
    r.cookies.delete({ name: "rk_etsy_oauth", path: "/api/connect/etsy" });
    return r;
  };
  if (u.searchParams.get("error")) return back("denied");
  const raw = (await cookies()).get("rk_etsy_oauth")?.value;
  if (!raw) return back("expired");
  let st: { verifier: string; state: string; by: string; at: number };
  try {
    st = unseal(Buffer.from(raw, "base64url"));
  } catch {
    return back("expired");
  }
  if (st.state !== u.searchParams.get("state") || Date.now() - st.at > 600_000) return back("expired");
  const c = await getConnection("etsy");
  if (!c.secret?.keystring) return back("nokeys");
  try {
    const tokens = await exchangeCode(c.secret.keystring, etsyRedirectUri(req), u.searchParams.get("code") ?? "", st.verifier);
    await saveConnection("etsy", st.by, { secret: tokens });
    const fresh = await getConnection("etsy");
    const client = etsyClient(fresh.secret!, (t) => saveConnection("etsy", st.by, { secret: t }));
    const me = await client.me();
    const shop = await client.shop(me.shop_id);
    await saveConnection("etsy", st.by, { meta: { shopId: me.shop_id, userId: me.user_id, shopName: shop.shop_name } });
    await logEvent(st.by, "etsy_connected", null, { shop: shop.shop_name });
    return back("connected");
  } catch (e) {
    await logEvent(st.by, "etsy_connect_failed", null, { error: (e as Error).message });
    return back("failed");
  }
}
