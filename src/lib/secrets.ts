import crypto from "node:crypto";

/**
 * Encrypts marketplace credentials before they touch the database.
 * AES-256-GCM, key derived from APP_SECRET, so a database dump alone can't reveal API keys.
 * Rotating APP_SECRET means re-entering the keys in Settings.
 */
function key() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 16) throw new Error("APP_SECRET must be set (16+ characters)");
  return crypto.createHash("sha256").update(`${s}:rk-connections:v1`).digest();
}

export function seal(value: unknown): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
}

export function unseal<T>(blob: Buffer | Uint8Array): T {
  const b = Buffer.from(blob);
  if (b[0] !== 1) throw new Error("Unknown secret format");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(1, 13));
  d.setAuthTag(b.subarray(13, 29));
  return JSON.parse(Buffer.concat([d.update(b.subarray(29)), d.final()]).toString("utf8")) as T;
}

/** Short-lived signed links (used to hand Amazon public image URLs without opening the image route to everyone). */
export function signLink(data: string, ttlSeconds: number): { e: string; s: string } {
  const e = String(Math.floor(Date.now() / 1000) + ttlSeconds);
  const s = crypto.createHmac("sha256", key()).update(`${data}.${e}`).digest("base64url").slice(0, 32);
  return { e, s };
}

export function verifyLink(data: string, e: string | null, s: string | null): boolean {
  if (!e || !s || Number(e) < Date.now() / 1000) return false;
  const want = crypto.createHmac("sha256", key()).update(`${data}.${e}`).digest("base64url").slice(0, 32);
  return want.length === s.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(s));
}

/** "abcd…wxyz" so Settings can show which key is saved without showing the key. */
export function hint(v: string | undefined | null): string | null {
  if (!v) return null;
  return v.length <= 8 ? "••••" : `${v.slice(0, 4)}…${v.slice(-4)}`;
}

/**
 * Chrome extension pairing token: who the VA is, signed by the app. Lives in the extension's storage.
 * Tokens issued before `revokedBefore` (Settings → Disconnect all extensions) stop working.
 */
export function signExtToken(member: string): string {
  const payload = Buffer.from(JSON.stringify({ m: member, iat: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", key()).update(`ext.${payload}`).digest("base64url");
  return `rkx1.${payload}.${sig}`;
}

export function readExtToken(token: string | null | undefined): { member: string; iat: number } | null {
  const m = token?.match(/^rkx1\.([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  const want = crypto.createHmac("sha256", key()).update(`ext.${m[1]}`).digest("base64url");
  if (want.length !== m[2].length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2]))) return null;
  try {
    const { m: member, iat } = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    return typeof member === "string" && typeof iat === "number" ? { member, iat } : null;
  } catch {
    return null;
  }
}
