import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { NextResponse } from "next/server";
import { currentMember } from "@/lib/session";

/** The Chrome extension as a zip, built from the repo's extension/ folder. Contains no secrets. */
export async function GET() {
  if (!(await currentMember())) return new NextResponse("Unauthorized", { status: 401 });
  const root = path.join(process.cwd(), "extension");
  const zip = new JSZip();
  const folder = zip.folder("rk-listing-uploader")!;
  async function add(dir: string, rel = "") {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await add(full, `${rel}${e.name}/`);
      else folder.file(`${rel}${e.name}`, await readFile(full));
    }
  }
  await add(root);
  const buf = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return new NextResponse(buf as unknown as BodyInit, {
    headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="rk-listing-uploader.zip"', "cache-control": "no-store" },
  });
}
