import postgres from "postgres";

declare global {
  var __sql: ReturnType<typeof postgres> | undefined;
}

/** One pooled connection per server process. DATABASE_URL = Supabase connection string (or any Postgres). */
export function sql() {
  if (!globalThis.__sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalThis.__sql = postgres(url, {
      max: 5,
      onnotice: () => {},
      prepare: false, // required for Supabase's transaction pooler
      ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require",
    });
  }
  return globalThis.__sql;
}
