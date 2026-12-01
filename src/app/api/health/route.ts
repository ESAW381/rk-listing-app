import { NextResponse } from "next/server";
import postgres from "postgres";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Deployment check: can we reach the database and see the app's tables? No data or secrets are returned. */
export async function GET(req: Request) {
  const out: Record<string, unknown> = {
    env: {
      database: !!process.env.DATABASE_URL,
      appPassword: !!process.env.APP_PASSWORD,
      appSecret: !!process.env.APP_SECRET,
      driveKey: !!process.env.GOOGLE_SERVICE_ACCOUNT_JSON,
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

  // ?diag=1 : try the usual Supabase connection routes and report which ones answer (host + error only)
  if (new URL(req.url).searchParams.get("diag") === "1" && process.env.DATABASE_URL) {
    const base = new URL(process.env.DATABASE_URL);
    const ref = base.username.split(".")[1] ?? "";
    const role = base.username.split(".")[0];
    const region = base.hostname.match(/(?:aws-\d-)?([a-z]+-[a-z]+-\d)\.pooler/)?.[1] ?? "us-east-1";
    const candidates = [
      { host: `aws-0-${region}.pooler.supabase.com`, port: 6543, user: `${role}.${ref}` },
      { host: `aws-1-${region}.pooler.supabase.com`, port: 6543, user: `${role}.${ref}` },
      { host: `aws-0-${region}.pooler.supabase.com`, port: 5432, user: `${role}.${ref}` },
      { host: `aws-1-${region}.pooler.supabase.com`, port: 5432, user: `${role}.${ref}` },
      { host: `db.${ref}.supabase.co`, port: 5432, user: role },
    ];
    out.diag = await Promise.all(
      candidates.map(async (c) => {
        const db = postgres({
          host: c.host,
          port: c.port,
          user: c.user,
          password: decodeURIComponent(base.password),
          database: "postgres",
          ssl: "require",
          prepare: false,
          connect_timeout: 6,
          max: 1,
          onnotice: () => {},
        });
        try {
          const [r] = await db`select current_schema() as schema`;
          return { route: `${c.host}:${c.port}`, ok: true, schema: r.schema };
        } catch (e) {
          return { route: `${c.host}:${c.port}`, ok: false, error: (e as Error).message.slice(0, 120) };
        } finally {
          await db.end({ timeout: 1 }).catch(() => {});
        }
      }),
    );
  }
  return NextResponse.json(out, { status: out.db === "ok" ? 200 : 503 });
}
