import { NextResponse } from "next/server";
import { extMember, unauthorized } from "@/lib/ext/auth";
import { sql } from "@/lib/db";

export async function GET(req: Request) {
  const me = await extMember(req);
  if (!me) return unauthorized();
  const [q] = await sql()`select count(*)::int as n from upload_jobs where runner = 'extension' and status = 'queued'`;
  return NextResponse.json({ ok: true, member: me, queued: q.n });
}
