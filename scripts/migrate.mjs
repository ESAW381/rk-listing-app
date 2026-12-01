// Usage: DATABASE_URL=... node scripts/migrate.mjs
import postgres from "postgres";
import fs from "node:fs";
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is not set"); process.exit(1); }
const sql = postgres(url, { onnotice: () => {}, prepare: false, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require" });
await sql.unsafe(fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
console.log("Schema is up to date.");
await sql.end();
