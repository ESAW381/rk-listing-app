import { sql } from "./db";
import * as repo from "./repo";
import { parseDocx } from "./doc/parse";
import { getDrive } from "./drive/driver";

/** Days are counted in US Eastern time: the team's shift runs 9–5 there, which spans two dates in Pakistan. */
export const UPLOAD_TZ = "America/New_York";

export const DOC_PLATFORM_LABELS: Record<string, string> = {
  website: "Website",
  "1stdibs": "1stDibs",
  chairish: "Chairish",
  etsy: "Etsy",
  pamono: "Pamono",
  amazon: "Amazon",
  wayfair: "Wayfair",
};
const ORDER = Object.keys(DOC_PLATFORM_LABELS);
const rank = (p: string) => (ORDER.includes(p) ? ORDER.indexOf(p) : 99);
export const sortPlatforms = (ps: Iterable<string>) => [...new Set(ps)].sort((a, b) => rank(a) - rank(b));

export type UploadStats = {
  platforms: string[];
  totals: Record<string, number>; // marked uploaded in the docs right now
  recent: Record<string, number>; // first seen in the last 7 days
  before: Record<string, number>; // already marked when tracking started (no real date)
  trackingSince: string | null;
  days: { day: string; counts: Record<string, number>; total: number }[];
  docs: { linked: number; unlinkedBatches: number; lastChecked: string | null };
};

export async function uploadStats(sinceDays = 30): Promise<UploadStats> {
  const db = sql();
  const totalsRows = await db`select platform, count(*)::int n from doc_uploads where removed_at is null group by platform`;
  const recentRows = await db`
    select platform, count(*)::int n from doc_uploads
    where removed_at is null and not backfilled and first_seen > now() - interval '7 days' group by platform`;
  const beforeRows = await db`select platform, count(*)::int n from doc_uploads where removed_at is null and backfilled group by platform`;
  const dayRows = await db`
    select to_char((first_seen at time zone ${UPLOAD_TZ})::date, 'YYYY-MM-DD') as day, platform, count(*)::int n
    from doc_uploads
    where removed_at is null and not backfilled and first_seen > now() - make_interval(days => ${sinceDays})
    group by 1, 2 order by 1 desc`;
  const [since] = await db`select value->>'at' as t from app_state where key = 'doc_uploads_since'`;
  const [docs] = await db`
    select count(distinct source_drive_id)::int linked,
           count(*) filter (where source_drive_id is null)::int unlinked,
           max(checked_at) last_checked
    from batches`;
  const map = (rows: { platform: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.platform, r.n]));
  const byDay = new Map<string, Record<string, number>>();
  for (const r of dayRows) byDay.set(String(r.day), { ...(byDay.get(String(r.day)) ?? {}), [String(r.platform)]: Number(r.n) });
  const totals = map(totalsRows as never);
  return {
    platforms: sortPlatforms([...Object.keys(totals), ...dayRows.map((r) => String(r.platform))]),
    totals,
    recent: map(recentRows as never),
    before: map(beforeRows as never),
    trackingSince: since?.t ? new Date(since.t).toISOString() : null,
    days: [...byDay.entries()].map(([day, counts]) => ({ day, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) })),
    docs: { linked: Number(docs.linked), unlinkedBatches: Number(docs.unlinked), lastChecked: docs.last_checked ? new Date(docs.last_checked).toISOString() : null },
  };
}

/** The linked batch docs, least recently checked first. */
export async function linkedDocs(): Promise<{ driveId: string; checkedAt: string | null }[]> {
  const rows = await sql()`
    select source_drive_id, min(checked_at) as checked from batches
    where source_drive_id is not null group by source_drive_id order by min(checked_at) nulls first`;
  return rows.map((r) => ({ driveId: String(r.source_drive_id), checkedAt: r.checked ? new Date(r.checked).toISOString() : null }));
}

/**
 * Re-read one linked batch doc from Drive and import it, which refreshes the SKUs and the upload marks.
 * `skip`: docs already checked in this run.
 */
export async function checkNextDoc(actor: string, skip: string[] = []) {
  const all = await linkedDocs();
  const todo = all.filter((d) => !skip.includes(d.driveId));
  if (!todo.length) return { done: true as const, remaining: 0, total: all.length };
  const next = todo[0];
  const base = { done: false as const, driveId: next.driveId, remaining: todo.length - 1, total: all.length };
  try {
    const drive = await getDrive();
    if (!drive.fetchDocx) throw new Error("this Drive connection can't read docs");
    const got = await drive.fetchDocx(next.driveId);
    const doc = await parseDocx(got.data);
    const s = await repo.importDoc(doc, got.name, actor, { driveId: next.driveId });
    await sql()`update batches set checked_at = now() where source_drive_id = ${next.driveId}`;
    await repo.logEvent(actor, "doc_uploads_checked", null, { doc: got.name, newMarks: s.newMarks });
    return { ...base, name: got.name, newMarks: s.newMarks, error: null };
  } catch (e) {
    // one unreadable doc must not stop the others
    return { ...base, name: null, newMarks: 0, error: (e as Error).message };
  }
}
