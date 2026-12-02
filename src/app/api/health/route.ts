import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { driveMode } from "@/lib/drive/driver";

export const dynamic = "force-dynamic";

/** Deployment check: can we reach the database and see the app's tables? No data or secrets are returned. */
export async function GET() {
  const out: Record<string, unknown> = {
    env: {
      database: !!process.env.DATABASE_URL,
      appPassword: !!process.env.APP_PASSWORD,
      appSecret: !!process.env.APP_SECRET,
      drive: await driveMode(),
      driveFolder: !!process.env.DRIVE_MASTER_FOLDER_ID,
    },
  };
  try {
    const [r] = await sql()`select current_schema() as schema, (select count(*)::int from batches) as batches`;
    out.db = "ok";
    out.schema = r.schema;
    out.batches = r.batches;
  } catch (e) {
    out.db = "error";
    out.dbError = (e as Error).message.slice(0, 200);
  }

  return NextResponse.json(out, { status: out.db === "ok" ? 200 : 503 });
}
