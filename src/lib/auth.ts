import crypto from "node:crypto";

/**
 * v0.1 sign-in: one shared team password + the member picks their name.
 * The name is what gets recorded as "uploaded by" / "approved by".
 * (Upgrade path: Supabase Auth with one login per member.)
 */

export const SESSION_COOKIE = "rk_session";

export function teamMembers(): string[] {
  return (process.env.TEAM_MEMBERS ?? "Josh,Sajid")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function priceApprovers(): string[] {
  return (process.env.PRICE_APPROVERS ?? "Josh")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function canApprovePrices(member: string) {
  return priceApprovers().includes(member.toLowerCase());
}

function secret() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 16) throw new Error("APP_SECRET must be set (16+ characters)");
  return s;
}

export function signSession(member: string): string {
  const payload = Buffer.from(JSON.stringify({ m: member, t: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySession(token: string | undefined): string | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const { m, t } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (Date.now() - t > 30 * 24 * 3600 * 1000) return null; // 30-day sessions
    return teamMembers().includes(m) ? m : null;
  } catch {
    return null;
  }
}

export function checkPassword(pw: string) {
  const expected = process.env.APP_PASSWORD;
  if (!expected) throw new Error("APP_PASSWORD is not set");
  const a = Buffer.from(pw);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Who may add or change marketplace API keys. ADMINS env (comma-separated names); everyone on the team if unset. */
export function canManageConnections(member: string) {
  const admins = (process.env.ADMINS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return admins.length === 0 || admins.includes(member.toLowerCase());
}
