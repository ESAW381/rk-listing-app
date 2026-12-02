import { googleDrive, type DriveApi } from "./client";
import { bridgeDrive } from "./bridge";
import { appState } from "@/lib/repo";

export type DriveMode = "bridge" | "service-account" | "none";
type BridgeCfg = { url: string; token: string; source: "env" | "settings" };

let cache: { at: number; cfg: BridgeCfg | null } | null = null;

/** Bridge settings: env vars win; otherwise what was saved on the Settings page (cached 60 s). */
export async function bridgeConfig(): Promise<BridgeCfg | null> {
  if (process.env.DRIVE_BRIDGE_URL && process.env.DRIVE_BRIDGE_TOKEN)
    return { url: process.env.DRIVE_BRIDGE_URL, token: process.env.DRIVE_BRIDGE_TOKEN, source: "env" };
  if (cache && Date.now() - cache.at < 60_000) return cache.cfg;
  let cfg: BridgeCfg | null = null;
  try {
    const s = await appState("drive_bridge");
    if (s?.url && s?.token) cfg = { url: String(s.url), token: String(s.token), source: "settings" };
  } catch {
    cfg = null; // no DB (e.g. unit tests): just means "not configured"
  }
  // only remember a working config: right after someone connects Drive, every server instance should see it
  cache = cfg ? { at: Date.now(), cfg } : null;
  return cfg;
}

export function clearDriveCache() {
  cache = null;
}

/** Which Drive access is configured: the Apps Script bridge (preferred, no key) or a service account. */
export async function driveMode(): Promise<DriveMode> {
  if (await bridgeConfig()) return "bridge";
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) return "service-account";
  return "none";
}

export async function getDrive(): Promise<DriveApi> {
  const b = await bridgeConfig();
  if (b) return bridgeDrive(b.url, b.token);
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) return googleDrive;
  throw new Error("Drive is not connected yet. Connect the Drive bridge on the Settings page.");
}
