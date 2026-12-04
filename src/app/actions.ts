"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { PLATFORMS, type Platform } from "@/config/business";
import { SESSION_COOKIE, canApprovePrices, canManageConnections, checkPassword, signSession, teamMembers } from "@/lib/auth";
import { requireMember } from "@/lib/session";
import { parseDocx, type ParsedDoc } from "@/lib/doc/parse";
import { z } from "zod";
import * as repo from "@/lib/repo";
import { refreshMedia, scanDrive } from "@/lib/drive/sync";
import { driveIdFromLink } from "@/lib/drive/client";
import { bridgeConfig, clearDriveCache, driveMode, getDrive } from "@/lib/drive/driver";
import { pingBridge } from "@/lib/drive/bridge";

export type ActionResult = { ok: boolean; message: string };

const asPlatform = (p: FormDataEntryValue | null): Platform => {
  if (!PLATFORMS.includes(String(p) as Platform)) throw new Error("Unknown platform");
  return String(p) as Platform;
};

// ---------- session ----------

export async function login(
  _: (ActionResult & { member?: string }) | null,
  form: FormData,
): Promise<ActionResult & { member?: string }> {
  const member = String(form.get("member") ?? "");
  if (!teamMembers().includes(member)) return { ok: false, message: "Pick your name." };
  if (!checkPassword(String(form.get("password") ?? ""))) return { ok: false, message: "Wrong team password.", member };
  const jar = await cookies();
  jar.set(SESSION_COOKIE, signSession(member), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 30 * 24 * 3600,
    path: "/",
  });
  redirect("/");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

// ---------- import + drive ----------

export async function importDocAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const me = await requireMember();
  const link = String(form.get("link") ?? "").trim();
  const file = form.get("doc");
  let bytes: Buffer;
  let name: string;
  let driveId: string | undefined;
  if (link) {
    const id = driveIdFromLink(link);
    if (!id) return { ok: false, message: "That doesn't look like a Google Drive or Docs link." };
    try {
      const got = await (await getDrive()).fetchDocx!(id);
      bytes = got.data;
      name = got.name;
      driveId = id;
    } catch (e) {
      return { ok: false, message: `Couldn't fetch the doc from Drive: ${(e as Error).message}` };
    }
  } else if (file instanceof File && file.size > 0) {
    if (!/\.docx$/i.test(file.name)) return { ok: false, message: "Only .docx files are supported. In Google Docs: File → Download → Microsoft Word." };
    bytes = Buffer.from(await file.arrayBuffer());
    name = file.name;
  } else {
    return { ok: false, message: "Paste the doc's Drive link or choose a .docx file." };
  }
  let doc;
  try {
    doc = await parseDocx(bytes);
  } catch (e) {
    const m = (e as Error).message;
    if (driveId && /corrupted zip|unexpected signature|end of central directory/i.test(m))
      return { ok: false, message: "The doc arrived from Drive damaged: your Drive bridge script has the first version of the big-doc fix, which can stitch two different exports together. Paste the updated script (Settings → Google Drive → Copy script, keep your TOKEN and ROOTS lines), deploy a new version, and import again." };
    return { ok: false, message: `Couldn't read that file: ${m}` };
  }
  return finishImport(doc, name, me, driveId);
}

async function finishImport(doc: ParsedDoc, name: string, me: string, driveId?: string): Promise<ActionResult> {
  if (!doc.skus.length) return { ok: false, message: "No SKUs found. Is this a batch doc?" };
  const s = await repo.importDoc(doc, name, me, { driveId });

  // Try to attach photos straight away; failures here don't undo the import.
  let photoNote = "";
  try {
    const r = await refreshMedia(doc.skus.map((x) => x.sku));
    photoNote = ` Photos found for ${r.found}; ${r.missing.length} waiting for photos.`;
  } catch (e) {
    photoNote = ` Photos not checked: ${(e as Error).message}`;
  }
  revalidatePath("/", "layout");
  const warn = s.warnings.length ? ` ${s.warnings.length} warning(s) logged.` : "";
  return { ok: true, message: `Imported ${s.skus} SKUs in ${s.batches} batch(es): ${s.created} new, ${s.updated} updated.${photoNote}${warn}` };
}

/** Shape of a doc parsed in the browser (thumbnails already shrunk, as base64). */
const ParsedPayload = z.object({
  fileName: z.string().max(300),
  batches: z.array(z.object({ header: z.string(), date: z.string().nullable(), count: z.number().nullable(), team: z.string().nullable() })).max(50),
  skus: z
    .array(
      z.object({
        sku: z.string().regex(/^\d{4,6}[A-Za-z]?$/),
        note: z.string(),
        batchHeader: z.string().nullable(),
        group: z.string().nullable(),
        fields: z.record(z.string(), z.string()),
        fieldOrder: z.array(z.string()),
        statusLine: z.string().nullable(),
        thumbnail: z.object({ mime: z.string(), b64: z.string().max(400_000) }).nullable(),
      }),
    )
    .max(500),
  warnings: z.array(z.string()).max(1000),
});

/** Upload path: the browser reads the .docx (often 30+ MB), the server only receives the parsed result (~1 MB). */
export async function importParsedAction(payload: unknown): Promise<ActionResult> {
  const me = await requireMember();
  const parsed = ParsedPayload.safeParse(payload);
  if (!parsed.success) return { ok: false, message: "The parsed doc was not in the expected format." };
  const p = parsed.data;
  const doc: ParsedDoc = {
    batches: p.batches,
    warnings: p.warnings,
    skus: p.skus.map((s) => ({
      ...s,
      thumbnail: s.thumbnail ? { mime: s.thumbnail.mime, data: Uint8Array.from(Buffer.from(s.thumbnail.b64, "base64")) } : null,
    })),
  };
  return finishImport(doc, p.fileName, me);
}

export async function removeBatchAction(id: number): Promise<ActionResult> {
  const me = await requireMember();
  if (!canManageConnections(me)) return { ok: false, message: "Only admins can remove batches." };
  try {
    const r = await repo.removeBatch(id, me);
    revalidatePath("/", "layout");
    return { ok: true, message: `Removed "${r.header}" and its ${r.skus} SKUs.` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function refreshDriveAction(): Promise<ActionResult> {
  const me = await requireMember();
  try {
    const r = await scanDrive(me);
    revalidatePath("/", "layout");
    return {
      ok: true,
      message: `Scanned ${r.shoots} shoot folders, ${r.folders} SKU folders${r.listed ? `; listed photos for ${r.listed} new or changed SKUs` : ""}. ${r.withPhotos} SKUs have photos; ${r.missing.length} still waiting.`,
    };
  } catch (e) {
    return { ok: false, message: `Drive scan failed: ${(e as Error).message}` };
  }
}

export async function recheckPhotosAction(sku: string): Promise<ActionResult> {
  const me = await requireMember();
  try {
    // known folder: just re-list it. Unknown (new photos, or Drive never scanned): scan Drive, then look again.
    let r = await refreshMedia([sku]);
    let scanned: { folders: number; missing: string[] } | null = null;
    if (!r.found) {
      scanned = await scanDrive(me, [sku]);
      r = { found: scanned.missing.includes(sku) ? 0 : 1, missing: [] };
    }
    revalidatePath("/", "layout");
    if (r.found) return { ok: true, message: scanned ? `Scanned Drive and found the photos (${scanned.folders} SKU folders indexed).` : "Photos updated." };
    return {
      ok: false,
      message: `Scanned Drive (${scanned!.folders} SKU folders) and found no folder named ${sku} inside a shoot's Done folder in Take Pictures LIC. If the photos are there, check the folder name.`,
    };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

// ---------- review ----------

export async function approvePriceAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const me = await requireMember();
  if (!canApprovePrices(me)) return { ok: false, message: "Only price approvers can confirm VWJ prices." };
  const sku = String(form.get("sku"));
  const usd = Number(String(form.get("usd") ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isFinite(usd) || usd <= 0) return { ok: false, message: "Enter a price above 0." };
  const view = await repo.getSkuView(sku);
  if (!view) return { ok: false, message: "SKU not found." };
  await repo.approvePrice(sku, usd, view.rec.priceUsd, me, String(form.get("note") ?? ""));
  revalidatePath("/", "layout");
  return { ok: true, message: `Price confirmed at $${usd.toLocaleString()}.` };
}

export async function resolveFlagAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const me = await requireMember();
  const note = String(form.get("note") ?? "").trim();
  if (!note) return { ok: false, message: "Add a short note saying why this is OK." };
  const sku = String(form.get("sku"));
  await repo.resolveFlag(sku, String(form.get("code")), me, note);
  revalidatePath(`/skus/${sku}`);
  return { ok: true, message: "Cleared." };
}

export async function reopenFlagAction(form: FormData) {
  const me = await requireMember();
  const sku = String(form.get("sku"));
  await repo.reopenFlag(sku, String(form.get("code")), me);
  revalidatePath(`/skus/${sku}`);
}

export async function markUploadedAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const me = await requireMember();
  const sku = String(form.get("sku"));
  const platform = asPlatform(form.get("platform"));
  const view = await repo.getSkuView(sku);
  if (!view) return { ok: false, message: "SKU not found." };
  const g = view.gates[platform];
  if (g.status !== "ready") return { ok: false, message: `Not ready: ${g.reasons.join("; ")}` };
  const url = String(form.get("url") ?? "").trim() || null;
  await repo.markUploaded(sku, platform, me, url);
  revalidatePath("/", "layout");
  return { ok: true, message: `Marked as uploaded by ${me}.` };
}

export async function undoUploadedAction(form: FormData) {
  const me = await requireMember();
  const sku = String(form.get("sku"));
  await repo.undoUploaded(sku, asPlatform(form.get("platform")), me);
  revalidatePath("/", "layout");
}

export async function saveFieldAction(sku: string, platform: Platform, key: string, value: string | null): Promise<ActionResult> {
  const me = await requireMember();
  asPlatform(platform);
  await repo.saveOverride(sku, platform, key, value, me);
  revalidatePath(`/skus/${sku}`);
  return { ok: true, message: value === null ? "Reset to generated text." : "Saved." };
}

export async function testDriveAction(): Promise<ActionResult> {
  await requireMember();
  const bridge = await bridgeConfig();
  if (bridge) return pingBridge(bridge.url, bridge.token);
  if ((await driveMode()) === "none") return { ok: false, message: "Drive is not connected yet. Paste the bridge URL and token above." };
  try {
    const kids = await (await getDrive()).listChildren(process.env.DRIVE_MASTER_FOLDER_ID ?? "", { foldersOnly: true });
    return { ok: true, message: `Connected with the service account: ${kids.length} folders in the master folder.` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

// ---------- Drive bridge settings ----------

const BRIDGE_URL_RE = /^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/;

/** Test the pasted bridge URL + token, and save them only if Google answers correctly. */
export async function saveBridgeAction(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const me = await requireMember();
  const url = String(form.get("url") ?? "").trim().replace(/\?.*$/, "");
  const token = String(form.get("token") ?? "").trim();
  if (!BRIDGE_URL_RE.test(url)) return { ok: false, message: "That isn't a bridge URL. It looks like https://script.google.com/macros/s/…/exec (use the one ending in /exec, not /dev)." };
  if (token.length < 16) return { ok: false, message: "The token should be at least 16 characters, the same as TOKEN in the script." };
  const ping = await pingBridge(url, token);
  if (!ping.ok) return ping;
  await repo.setAppState("drive_bridge", { url, token, by: me, at: new Date().toISOString() });
  await repo.logEvent(me, "drive_bridge_connected", null, {});
  clearDriveCache();
  // first scan straight away, so photos show up without a separate step
  try {
    const r = await scanDrive(me);
    revalidatePath("/", "layout");
    return { ok: true, message: `Connected. Scanned ${r.folders} SKU folders; ${r.withPhotos} SKUs have photos, ${r.missing.length} still waiting.` };
  } catch (e) {
    revalidatePath("/settings");
    return { ok: false, message: `Connected and saved, but the first scan failed: ${(e as Error).message}` };
  }
}

export async function disconnectBridgeAction(): Promise<ActionResult> {
  const me = await requireMember();
  await repo.setAppState("drive_bridge", null);
  await repo.logEvent(me, "drive_bridge_disconnected", null, {});
  clearDriveCache();
  revalidatePath("/settings");
  return { ok: true, message: "Disconnected." };
}
