import { sql } from "./db";
import * as repo from "./repo";
import { parseDocx } from "./doc/parse";
import { normalizeSku, type SkuRecord } from "./doc/normalize";
import { driveIdFromLink, type DriveApi } from "./drive/client";
import { driveMode, getDrive } from "./drive/driver";
import { scanDrive } from "./drive/sync";

export type DocCheck = {
  status: "unchanged" | "changed" | "no_link" | "error";
  message: string;
  changed: { sku: string; fields: string[] }[];
  added: string[];
  /** In the app's batch but no longer in the doc. Reported only: nothing is deleted. */
  missing: string[];
};

export type PhotoCheck = { status: "ok" | "error"; message: string; updated: string[]; waiting: string[] };

export type RefreshReport = { doc: DocCheck; photos: PhotoCheck; checkedAt: string };

/** What a person edits in the doc: its fields (by the doc's own labels), the SKU line note and the status line. */
export function docEdits(before: SkuRecord, after: SkuRecord): string[] {
  const out: string[] = [];
  const keys = new Set([...Object.keys(before.fields ?? {}), ...Object.keys(after.fields ?? {})]);
  for (const k of keys) if ((before.fields?.[k] ?? "").trim() !== (after.fields?.[k] ?? "").trim()) out.push(k);
  if ((before.note ?? "").trim() !== (after.note ?? "").trim()) out.push("Note");
  const st = (r: SkuRecord) => JSON.stringify((r.statusHistory ?? []).map((s) => [s.platform, s.member]));
  if (st(before) !== st(after)) out.push("Status line");
  return out;
}

async function checkDoc(batch: { id: number; header: string; source_drive_id: string | null }, link: string | undefined, actor: string, driveApi?: DriveApi): Promise<DocCheck> {
  const empty = { changed: [], added: [], missing: [] };
  let driveId = batch.source_drive_id;
  if (link) {
    driveId = driveIdFromLink(link);
    if (!driveId) return { status: "error", message: "That doesn't look like a Google Drive or Docs link.", ...empty };
  }
  if (!driveId) {
    return { status: "no_link", message: "This batch was imported from an uploaded file, so there is no Drive doc to check. Paste the doc's Drive link to check it for edits.", ...empty };
  }
  let got: { name: string; data: Buffer };
  try {
    const drive = driveApi ?? (await getDrive());
    if (!drive.fetchDocx) throw new Error("this Drive connection can't read docs");
    got = await drive.fetchDocx(driveId);
  } catch (e) {
    const m = (e as Error).message;
    return {
      status: "error",
      message: /outside the allowed folders/.test(m)
        ? "The Drive bridge isn't allowed to read that doc. Add the batch-doc folder's ID to ROOTS in the bridge script (Settings → Google Drive explains how), then try again."
        : `Couldn't fetch the doc from Drive: ${m}`,
      ...empty,
    };
  }
  const doc = await parseDocx(got.data);
  // a doc can hold several batches: compare only this batch's SKUs (all of them if the doc has no headers)
  const mine = doc.skus.filter((s) => !s.batchHeader || s.batchHeader === batch.header);
  if (!mine.length) return { status: "error", message: `The doc (${got.name}) has no SKUs under "${batch.header}". Is this the right doc?`, ...empty };

  const db = sql();
  const current = new Map(
    (await db`select sku, record from skus where sku in ${db(mine.map((s) => s.sku))}`).map((r) => [String(r.sku), r.record as SkuRecord]),
  );
  const inBatch = (await db`select sku from skus where batch_id = ${batch.id}`).map((r) => String(r.sku));
  const changed: DocCheck["changed"] = [];
  const added: string[] = [];
  for (const p of mine) {
    const before = current.get(p.sku);
    if (!before) added.push(p.sku);
    else {
      const fields = docEdits(before, normalizeSku(p));
      if (fields.length) changed.push({ sku: p.sku, fields });
    }
  }
  const docSkus = new Set(mine.map((s) => s.sku));
  const missing = inBatch.filter((s) => !docSkus.has(s));

  if (changed.length || added.length) await repo.importDoc(doc, got.name, actor, { driveId });
  else await repo.updateBatchSource(batch.id, { driveId });

  const parts = [];
  if (changed.length) parts.push(`${changed.length} SKU${changed.length === 1 ? "" : "s"} edited`);
  if (added.length) parts.push(`${added.length} new SKU${added.length === 1 ? "" : "s"}`);
  if (missing.length) parts.push(`${missing.length} no longer in the doc (kept in the app)`);
  return {
    status: changed.length || added.length ? "changed" : "unchanged",
    message: changed.length || added.length
      ? `Edited in Drive: ${parts.join(", ")}. The app now has the doc's latest version.`
      : `No edits in Drive since the last import.${missing.length ? ` ${parts.join("")}.` : ""}`,
    changed,
    added,
    missing,
  };
}

async function checkPhotos(skus: string[], actor: string, driveApi?: DriveApi): Promise<PhotoCheck> {
  if (!driveApi && (await driveMode()) === "none") return { status: "error", message: "Drive isn't connected, so photos weren't checked.", updated: [], waiting: [] };
  const db = sql();
  const sig = async () =>
    new Map(
      (await db`select sku, folder_id, media from sku_media where sku in ${db(skus)}`).map((r) => {
        const m = r.media as { photos?: { id: string }[] };
        return [String(r.sku), `${r.folder_id}:${(m.photos ?? []).map((p) => p.id).join(",")}`];
      }),
    );
  try {
    const before = await sig();
    const r = await scanDrive(actor, skus, driveApi);
    const after = await sig();
    const updated = skus.filter((s) => after.has(s) && after.get(s) !== before.get(s));
    const waiting = skus.filter((s) => !after.has(s) || r.missing.includes(s));
    return {
      status: "ok",
      message: `${updated.length ? `New or changed photos for ${updated.length} SKU${updated.length === 1 ? "" : "s"}` : "No photo changes in Drive"}${waiting.length ? `; ${waiting.length} still waiting for photos` : ""}.`,
      updated,
      waiting,
    };
  } catch (e) {
    const m = (e as Error).message;
    return { status: "error", message: m === "fetch failed" ? "Photo check failed: the Drive bridge didn't answer. Try again in a minute." : `Photo check failed: ${m}`, updated: [], waiting: [] };
  }
}

/** "Refresh data" on a batch: re-read its doc from Drive (when linked) and re-check its photos. */
export async function refreshBatch(id: number, actor: string, link?: string, driveApi?: DriveApi): Promise<RefreshReport> {
  const [b] = await sql()`select id, header, source_drive_id from batches where id = ${id}`;
  if (!b) throw new Error("That batch no longer exists.");
  const batch = { id: Number(b.id), header: String(b.header), source_drive_id: (b.source_drive_id as string | null) ?? null };
  let doc: DocCheck;
  try {
    doc = await checkDoc(batch, link?.trim() || undefined, actor, driveApi);
  } catch (e) {
    doc = { status: "error", message: `Couldn't read the doc: ${(e as Error).message}`, changed: [], added: [], missing: [] };
  }
  const skus = (await sql()`select sku from skus where batch_id = ${id}`).map((r) => String(r.sku));
  const photos = skus.length ? await checkPhotos(skus, actor, driveApi) : { status: "ok" as const, message: "No SKUs to check.", updated: [], waiting: [] };
  await repo.updateBatchSource(id, { checked: true });
  await repo.logEvent(actor, "batch_refreshed", null, { batch: id, doc: doc.status, edited: doc.changed.length, added: doc.added.length, photos: photos.updated.length });
  return { doc, photos, checkedAt: new Date().toISOString() };
}
