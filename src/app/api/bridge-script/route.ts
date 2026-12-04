import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";

/** The Apps Script source, so Settings can offer one-click "Copy script". Contains no secrets (token is a placeholder). */
export async function GET(req: Request) {
  if (!(await currentMember())) return new NextResponse("Unauthorized", { status: 401 });
  let src = await readFile(path.join(process.cwd(), "drive-bridge", "Code.gs"), "utf8");
  // ?part=docx: just the docx_ function (and its helper), to paste over the old one without touching TOKEN or ROOTS
  if (new URL(req.url).searchParams.get("part") === "docx") {
    const start = src.lastIndexOf("/**", src.indexOf("function docx_("));
    const end = src.indexOf("\n}\n", src.indexOf("function dropTemp_(")) + 3; // docx_ and its helper
    src = src.slice(start, end);
  }
  return new NextResponse(src, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
