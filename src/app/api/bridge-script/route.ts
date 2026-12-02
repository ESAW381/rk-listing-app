import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";

/** The Apps Script source, so Settings can offer one-click "Copy script". Contains no secrets (token is a placeholder). */
export async function GET() {
  if (!(await currentMember())) return new NextResponse("Unauthorized", { status: 401 });
  const src = await readFile(path.join(process.cwd(), "drive-bridge", "Code.gs"), "utf8");
  return new NextResponse(src, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
