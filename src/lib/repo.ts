import { sql } from "./db";
import type postgres from "postgres";
import type { ParsedDoc } from "./doc/parse";
import { normalizeSku, type SkuRecord } from "./doc/normalize";
import type { SkuMedia, SkuFolderHit } from "./drive/indexer";
import { gate, allFlags, effectivePrice, type GateResult, type SkuState } from "./listing/gate";
import { PLATFORMS, type Platform } from "@/config/business";
import type { Overrides } from "./listing/builders";

export async function logEvent(actor: string, action: string, sku: string | null, detail: object = {}) {
  await sql()`insert into events (sku, actor, action, detail) values (${sku}, ${actor}, ${action}, ${sql().json(detail as never)})`;
}

// ---------------- import ----------------

export type ImportSummary = { batches: number; skus: number; created: number; updated: number; warnings: string[]; newMarks: number };

export async function importDoc(doc: ParsedDoc, fileName: string, actor: string, opts: { driveId?: string } = {}): Promise<ImportSummary> {
  const driveId = opts.driveId ?? null;
  const db = sql();
  let created = 0;
  let updated = 0;
  let newMarks = 0;
  await db.begin(async (tx) => {
    const batchIds = new Map<string, number>();
    for (const b of doc.batches) {
      const [row] = await tx`
        insert into batches (header, shoot_date, photo_count, team, source_file, imported_by, source_drive_id)
        values (${b.header}, ${b.date}, ${b.count}, ${b.team}, ${fileName}, ${actor}, ${driveId})
        on conflict (header) do update set shoot_date = excluded.shoot_date, photo_count = excluded.photo_count,
          team = excluded.team, source_file = excluded.source_file, imported_by = excluded.imported_by, imported_at = now(),
          source_drive_id = coalesce(excluded.source_drive_id, batches.source_drive_id)
        returning id`;
      batchIds.set(b.header, Number(row.id));
    }
    for (const [i, p] of doc.skus.entries()) {
      const rec = normalizeSku(p);
      const batchId = p.batchHeader ? (batchIds.get(p.batchHeader) ?? null) : null;
      const [r] = await tx`
        insert into skus (sku, batch_id, doc_index, record, thumbnail, thumbnail_mime)
        values (${rec.sku}, ${batchId}, ${i}, ${tx.json(rec as never)}, ${p.thumbnail ? Buffer.from(p.thumbnail.data) : null}, ${p.thumbnail?.mime ?? null})
        on conflict (sku) do update set
          batch_id = excluded.batch_id, doc_index = excluded.doc_index, record = excluded.record,
          thumbnail = coalesce(excluded.thumbnail, skus.thumbnail),
          thumbnail_mime = coalesce(excluded.thumbnail_mime, skus.thumbnail_mime),
          updated_at = now()
        returning (xmax = 0) as inserted`;
      if (r.inserted) created++;
      else updated++;
      // status line in the doc ("1stdibs(S), Website(S)") = already uploaded there
      for (const s of rec.statusHistory) {
        await tx`
          insert into platform_status (sku, platform, status, uploaded_by, source)
          values (${rec.sku}, ${s.platform}, 'uploaded', ${s.member || "?"}, 'doc')
          on conflict (sku, platform) do nothing`;
      }
      newMarks += await syncDocUploads(tx, rec.sku, rec.statusHistory);
    }
    await tx`insert into events (sku, actor, action, detail) values (null, ${actor}, 'import_doc', ${tx.json({ fileName, skus: doc.skus.length } as never)})`;
  });
  return { batches: doc.batches.length, skus: doc.skus.length, created, updated, warnings: doc.warnings, newMarks };
}

/**
 * Keep doc_uploads in step with one SKU's status line: new marks get today's date, marks still there are
 * touched, marks taken out of the doc are flagged removed (and come back, with their first date, if re-added).
 * Returns how many marks are new.
 */
async function syncDocUploads(tx: postgres.TransactionSql, sku: string, marks: { platform: string; member: string }[]): Promise<number> {
  let fresh = 0;
  const keep = [...new Set(marks.map((m) => m.platform))];
  if (keep.length) {
    const members = keep.map((p) => marks.find((m) => m.platform === p)?.member || null);
    const rows = await tx`
      insert into doc_uploads (sku, platform, member)
      select ${sku}, p, m from unnest(${keep}::text[], ${members as string[]}::text[]) as t(p, m)
      on conflict (sku, platform) do update set last_seen = now(), removed_at = null, member = coalesce(excluded.member, doc_uploads.member)
      returning (xmax = 0) as inserted`;
    fresh = rows.filter((r) => r.inserted).length;
  }
  await tx`
    update doc_uploads set removed_at = now()
    where sku = ${sku} and removed_at is null ${keep.length ? tx`and platform not in ${tx(keep)}` : tx``}`;
  return fresh;
}

// ---------------- drive ----------------

export async function saveDriveIndex(hits: SkuFolderHit[]) {
  const db = sql();
  await db.begin(async (tx) => {
    await tx`delete from drive_index`;
    for (let i = 0; i < hits.length; i += 500) {
      const chunk = hits.slice(i, i + 500).map((h) => ({
        sku: h.sku,
        folder_id: h.folderId,
        path: h.path,
        shoot_folder: h.shootFolder,
      }));
      await tx`insert into drive_index ${tx(chunk, "sku", "folder_id", "path", "shoot_folder")} on conflict do nothing`;
    }
    await tx`insert into app_state (key, value) values ('drive_index', ${tx.json({ at: new Date().toISOString(), folders: hits.length } as never)})
             on conflict (key) do update set value = excluded.value`;
  });
}

/** Latest shoot wins when a SKU was photographed more than once (shoot folders start with yyyy-mm-dd). */
export async function driveFolderFor(sku: string): Promise<{ folder_id: string; path: string; others: number } | null> {
  const rows = await sql()`select folder_id, path, shoot_folder from drive_index where sku = ${sku} order by shoot_folder desc`;
  if (!rows.length) return null;
  return { folder_id: rows[0].folder_id, path: rows[0].path, others: rows.length - 1 };
}

/**
 * After a Drive scan: SKUs whose photos need listing (never listed, or the newest shoot folder changed),
 * and SKUs with no folder in Drive at all.
 */
export async function mediaWork(): Promise<{ stale: string[]; noFolder: string[]; withPhotos: number }> {
  const rows = await sql()`
    select s.sku, m.folder_id as listed, d.folder_id as latest
    from skus s
    left join sku_media m using (sku)
    left join lateral (select folder_id from drive_index di where di.sku = s.sku order by shoot_folder desc limit 1) d on true`;
  const stale = rows.filter((r) => r.latest && r.listed !== r.latest).map((r) => String(r.sku));
  const noFolder = rows.filter((r) => !r.latest).map((r) => String(r.sku));
  const withPhotos = rows.filter((r) => r.latest && r.listed === r.latest).length;
  return { stale, noFolder, withPhotos };
}

export async function saveMedia(sku: string, folderId: string, path: string, media: SkuMedia) {
  await sql()`
    insert into sku_media (sku, folder_id, path, media) values (${sku}, ${folderId}, ${path}, ${sql().json(media as never)})
    on conflict (sku) do update set folder_id = excluded.folder_id, path = excluded.path, media = excluded.media, checked_at = now()`;
}

export async function appState(key: string): Promise<Record<string, unknown> | null> {
  const [r] = await sql()`select value from app_state where key = ${key}`;
  return (r?.value as Record<string, unknown>) ?? null;
}

export async function setAppState(key: string, value: Record<string, unknown> | null) {
  if (value === null) await sql()`delete from app_state where key = ${key}`;
  else await sql()`insert into app_state (key, value) values (${key}, ${sql().json(value as never)}) on conflict (key) do update set value = excluded.value`;
}

// ---------------- reads ----------------

export type SkuView = {
  rec: SkuRecord;
  batchId: number | null;
  state: SkuState;
  mediaPath: string | null;
  mediaCheckedAt: string | null;
  gates: Record<Platform, GateResult>;
  price: number | null;
  openFlags: number;
};

type Row = Record<string, unknown>;

function toView(row: Row, media: Row | undefined, approval: Row | undefined, resolutions: Row[], statuses: Row[]): SkuView {
  const rec = row.record as SkuRecord;
  const state: SkuState = {
    media: (media?.media as SkuMedia) ?? null,
    priceApproval: approval
      ? { usd: Number(approval.usd), by: String(approval.approved_by), at: String(approval.approved_at) }
      : null,
    resolvedFlags: Object.fromEntries(resolutions.map((r) => [String(r.code), { by: String(r.resolved_by), note: String(r.note) }])),
    platformStatus: Object.fromEntries(
      statuses
        .filter((s) => (PLATFORMS as readonly string[]).includes(String(s.platform)))
        .map((s) => [
          s.platform,
          {
            status: s.status === "uploading" ? ("uploading" as const) : ("uploaded" as const),
            by: String(s.uploaded_by),
            at: s.uploaded_at ? new Date(String(s.uploaded_at)).toISOString() : null,
            url: (s.external_url as string | null) ?? null,
            externalId: (s.external_id as string | null) ?? null,
            externalState: (s.external_state as string | null) ?? null,
            source: String(s.source),
          },
        ]),
    ),
  };
  const gates = Object.fromEntries(PLATFORMS.map((p) => [p, gate(rec, state, p)])) as Record<Platform, GateResult>;
  const openFlags = allFlags(rec, state).filter((f) => f.severity === "block" && !state.resolvedFlags[f.code]).length;
  return {
    rec,
    batchId: row.batch_id === null ? null : Number(row.batch_id),
    state,
    mediaPath: media ? String(media.path) : null,
    mediaCheckedAt: media ? String(media.checked_at) : null,
    gates,
    price: effectivePrice(rec, state),
    openFlags,
  };
}

async function loadViews(skuRows: Row[]): Promise<SkuView[]> {
  if (!skuRows.length) return [];
  const db = sql();
  const ids = skuRows.map((r) => String(r.sku));
  const [media, approvals, resolutions, statuses] = await Promise.all([
    db`select * from sku_media where sku in ${db(ids)}`,
    db`select * from price_approvals where sku in ${db(ids)}`,
    db`select * from flag_resolutions where sku in ${db(ids)}`,
    db`select * from platform_status where sku in ${db(ids)}`,
  ]);
  return skuRows.map((r) =>
    toView(
      r,
      media.find((m) => m.sku === r.sku),
      approvals.find((a) => a.sku === r.sku),
      resolutions.filter((x) => x.sku === r.sku),
      statuses.filter((x) => x.sku === r.sku),
    ),
  );
}

export async function listBatches() {
  return sql()`
    select b.*, count(s.sku)::int as sku_count
    from batches b left join skus s on s.batch_id = b.id
    group by b.id having count(s.sku) > 0 order by b.imported_at desc, b.id desc limit 100`;
}

/** Link a batch to its doc in Drive and/or stamp the last "Refresh data". */
export async function updateBatchSource(id: number, patch: { driveId?: string; checked?: boolean }) {
  await sql()`
    update batches set source_drive_id = coalesce(${patch.driveId ?? null}, source_drive_id),
      checked_at = case when ${!!patch.checked} then now() else checked_at end
    where id = ${id}`;
}

/**
 * Remove a batch and its SKUs from the app. Drive and the marketplaces are untouched. Upload history
 * (platform_status) and the event log stay, so a later re-import still knows what is already live.
 */
export async function removeBatch(id: number, actor: string): Promise<{ header: string; skus: number }> {
  const db = sql();
  return db.begin(async (tx) => {
    const [b] = await tx`select id, header from batches where id = ${id} for update`;
    if (!b) throw new Error("That batch no longer exists.");
    const skus = (await tx`select sku from skus where batch_id = ${id}`).map((r) => String(r.sku));
    if (skus.length) {
      const busy = await tx`select sku, platform from upload_jobs where sku in ${tx(skus)} and status in ('running','needs_review')`;
      if (busy.length)
        throw new Error(`${busy.length} upload${busy.length === 1 ? " is" : "s are"} in progress (e.g. SKU ${busy[0].sku} on ${busy[0].platform}). Finish or skip ${busy.length === 1 ? "it" : "them"} first.`);
      await tx`delete from sku_media where sku in ${tx(skus)}`;
      await tx`delete from price_approvals where sku in ${tx(skus)}`;
      await tx`delete from flag_resolutions where sku in ${tx(skus)}`;
      await tx`delete from overrides where sku in ${tx(skus)}`;
      await tx`delete from skus where batch_id = ${id}`; // queued uploads go with them (cascade)
    }
    await tx`delete from batches where id = ${id}`;
    await tx`insert into events (sku, actor, action, detail) values (null, ${actor}, 'batch_removed', ${tx.json({ header: b.header, skus: skus.length } as never)})`;
    return { header: String(b.header), skus: skus.length };
  });
}

export async function getBatch(id: number) {
  const [b] = await sql()`select * from batches where id = ${id}`;
  if (!b) return null;
  const rows = await sql()`select sku, batch_id, record from skus where batch_id = ${id} order by doc_index`;
  return { batch: b, views: await loadViews(rows as Row[]) };
}

export async function getSkuView(sku: string): Promise<SkuView | null> {
  const rows = await sql()`select sku, batch_id, record from skus where sku = ${sku}`;
  if (!rows.length) return null;
  return (await loadViews(rows as Row[]))[0];
}

/** Previous/next SKU in the same batch (doc order), for keyboard navigation on the SKU page. */
export async function batchNeighbors(sku: string, batchId: number | null) {
  if (batchId === null) return { prev: null, next: null, position: 1, total: 1 };
  const ids = (await sql()`select sku from skus where batch_id = ${batchId} order by doc_index`).map((r) => String(r.sku));
  const i = ids.indexOf(sku);
  return { prev: i > 0 ? ids[i - 1] : null, next: i >= 0 && i < ids.length - 1 ? ids[i + 1] : null, position: i + 1, total: ids.length };
}

export async function allSkuIds(): Promise<string[]> {
  return (await sql()`select sku from skus order by sku`).map((r) => String(r.sku));
}

export async function pendingPriceApprovals(): Promise<SkuView[]> {
  const rows = await sql()`
    select s.sku, s.batch_id, s.record from skus s
    left join price_approvals a on a.sku = s.sku
    where (s.record->>'priceNeedsApproval')::boolean = true and a.sku is null
    order by s.updated_at desc`;
  return loadViews(rows as Row[]);
}

export async function getOverrides(sku: string, platform: Platform): Promise<Overrides> {
  const rows = await sql()`select field_key, value from overrides where sku = ${sku} and platform = ${platform}`;
  return Object.fromEntries(rows.map((r) => [String(r.field_key), String(r.value)]));
}

export async function getThumbnail(sku: string) {
  const [r] = await sql()`select thumbnail, thumbnail_mime from skus where sku = ${sku}`;
  return r?.thumbnail ? { data: r.thumbnail as Buffer, mime: String(r.thumbnail_mime) } : null;
}

export async function recentEvents(sku: string) {
  return sql()`select * from events where sku = ${sku} order by at desc limit 30`;
}

// ---------------- writes ----------------

export async function approvePrice(sku: string, usd: number, docPrice: number | null, by: string, note: string) {
  await sql()`
    insert into price_approvals (sku, usd, doc_price, approved_by, note) values (${sku}, ${usd}, ${docPrice}, ${by}, ${note})
    on conflict (sku) do update set usd = excluded.usd, approved_by = excluded.approved_by, approved_at = now(), note = excluded.note`;
  await logEvent(by, "approve_price", sku, { usd, docPrice, note });
}

export async function resolveFlag(sku: string, code: string, by: string, note: string) {
  await sql()`
    insert into flag_resolutions (sku, code, resolved_by, note) values (${sku}, ${code}, ${by}, ${note})
    on conflict (sku, code) do update set resolved_by = excluded.resolved_by, note = excluded.note, resolved_at = now()`;
  await logEvent(by, "resolve_flag", sku, { code, note });
}

export async function reopenFlag(sku: string, code: string, by: string) {
  await sql()`delete from flag_resolutions where sku = ${sku} and code = ${code}`;
  await logEvent(by, "reopen_flag", sku, { code });
}

export async function markUploaded(sku: string, platform: Platform, by: string, url: string | null) {
  await sql()`
    insert into platform_status (sku, platform, status, uploaded_by, uploaded_at, external_url, source)
    values (${sku}, ${platform}, 'uploaded', ${by}, now(), ${url}, 'app')
    on conflict (sku, platform) do update set uploaded_by = excluded.uploaded_by, uploaded_at = now(),
      external_url = excluded.external_url, source = 'app', status = 'uploaded'`;
  await logEvent(by, "mark_uploaded", sku, { platform, url });
}

/**
 * Takes the per-SKU, per-platform upload lock so two people (or a double click) can't create two listings.
 * Returns false if it's already uploaded or someone else is uploading right now.
 */
export async function claimUpload(sku: string, platform: Platform, by: string): Promise<boolean> {
  const rows = await sql()`
    insert into platform_status (sku, platform, status, uploaded_by, uploaded_at, source)
    values (${sku}, ${platform}, 'uploading', ${by}, now(), 'api')
    on conflict (sku, platform) do update set status = 'uploading', uploaded_by = excluded.uploaded_by, uploaded_at = now()
      where platform_status.status = 'uploading' and platform_status.uploaded_at < now() - interval '10 minutes'
    returning sku`;
  return rows.length > 0;
}

export async function releaseUpload(sku: string, platform: Platform) {
  await sql()`delete from platform_status where sku = ${sku} and platform = ${platform} and status = 'uploading'`;
}

export async function recordApiUpload(
  sku: string,
  platform: Platform,
  by: string,
  r: { id: string; url: string | null; state: "draft" | "active" | "submitted" },
) {
  await sql()`
    insert into platform_status (sku, platform, status, uploaded_by, uploaded_at, external_url, external_id, external_state, source)
    values (${sku}, ${platform}, 'uploaded', ${by}, now(), ${r.url}, ${r.id}, ${r.state}, 'api')
    on conflict (sku, platform) do update set status = 'uploaded', uploaded_by = excluded.uploaded_by, uploaded_at = now(),
      external_url = excluded.external_url, external_id = excluded.external_id, external_state = excluded.external_state, source = 'api'`;
  await logEvent(by, "api_upload", sku, { platform, ...r });
}

export async function undoUploaded(sku: string, platform: Platform, by: string) {
  await sql()`delete from platform_status where sku = ${sku} and platform = ${platform}`;
  await logEvent(by, "undo_uploaded", sku, { platform });
}

export async function saveOverride(sku: string, platform: Platform, key: string, value: string | null, by: string) {
  if (value === null) await sql()`delete from overrides where sku = ${sku} and platform = ${platform} and field_key = ${key}`;
  else
    await sql()`
      insert into overrides (sku, platform, field_key, value, updated_by) values (${sku}, ${platform}, ${key}, ${value}, ${by})
      on conflict (sku, platform, field_key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
  await logEvent(by, value === null ? "reset_field" : "edit_field", sku, { platform, key });
}
