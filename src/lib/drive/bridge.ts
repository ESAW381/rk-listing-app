import type { CrawlHit, DriveApi, DriveFile } from "./client";

/**
 * Drive access through the Apps Script bridge (drive-bridge/Code.gs) deployed under the
 * team's own Google account. No service account or JSON key needed.
 */
export function bridgeDrive(url: string, token: string): DriveApi {
  async function call<T>(params: Record<string, string>, attempt = 0): Promise<T> {
    const qs = new URLSearchParams({ ...params, token });
    const res = await fetch(`${url}?${qs}`, { redirect: "follow", cache: "no-store" });
    const text = await res.text();
    let body: T & { error?: string };
    try {
      body = JSON.parse(text);
    } catch {
      // Apps Script answers with an HTML page when the deployment is wrong (e.g. access not set to "Anyone")
      if (attempt < 2 && res.status >= 500) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        return call<T>(params, attempt + 1);
      }
      throw new Error(`Drive bridge did not return JSON (HTTP ${res.status}). Check the deployment: Execute as "Me", access "Anyone".`);
    }
    if (body.error) {
      if (body.error === "unauthorized") throw new Error("Drive bridge rejected the token: the token saved in Settings must match TOKEN in the script.");
      if (/do not have permission to call/i.test(body.error))
        throw new Error("the bridge script needs one more Google permission. Paste the latest script (Settings → Google Drive → Copy script, keep your TOKEN and ROOTS lines), pick authorizeDrive in the function list at the top of the editor, press Run, then Review permissions → your account → Advanced → Go to project → Allow (allow pop-ups for script.google.com if nothing opens). Then Deploy → Manage deployments → ✎ Edit → New version → Deploy, and try again.");
      throw new Error(`Drive bridge: ${body.error}`);
    }
    return body;
  }

  return {
    async listChildren(parentId, opts) {
      const r = await call<{ files: DriveFile[] }>({ action: "list", id: parentId, foldersOnly: opts?.foldersOnly ? "1" : "0" });
      return r.files;
    },
    async download(fileId) {
      const r = await call<{ b64: string }>({ action: "download", id: fileId });
      return Buffer.from(r.b64, "base64");
    },
    async fetchDocx(fileId) {
      // big docs arrive in slices; an older bridge ignores offset/len and sends the whole file (no "size")
      const CHUNK = 12 * 1024 * 1024;
      const parts: Buffer[] = [];
      let name = "";
      let got = 0;
      for (let i = 0; i < 40; i++) {
        const r = await call<{ name: string; b64: string; size?: number; offset?: number }>({ action: "docx", id: fileId, offset: String(got), len: String(CHUNK) });
        name = r.name;
        const buf = Buffer.from(r.b64, "base64");
        if (r.size === undefined) return { name, data: buf };
        parts.push(buf);
        got += buf.length;
        if (got >= r.size || !buf.length) break;
      }
      return { name, data: Buffer.concat(parts) };
    },
    async crawl(masterId) {
      return call<{ hits: CrawlHit[]; shoots: number }>({ action: "crawl", id: masterId });
    },
    async image(fileId, width) {
      try {
        const r = await call<{ mime: string; b64: string }>({ action: "image", id: fileId, w: String(width) });
        return { mime: r.mime, data: Buffer.from(r.b64, "base64") };
      } catch {
        return null;
      }
    },
  };
}

export async function pingBridge(url: string, token: string): Promise<{ ok: boolean; message: string }> {
  try {
    const qs = new URLSearchParams({ action: "ping", token });
    const res = await fetch(`${url}?${qs}`, { redirect: "follow", cache: "no-store" });
    const text = await res.text();
    let body: { ok?: boolean; roots?: string[]; error?: string };
    try {
      body = JSON.parse(text);
    } catch {
      return {
        ok: false,
        message: 'Google answered with a web page, not the bridge. Check the deployment: Web app, Execute as "Me", Who has access "Anyone", and use the URL ending in /exec.',
      };
    }
    if (body.ok) return { ok: true, message: `Connected. The bridge can read ${body.roots?.length ?? 0} folder(s).` };
    return { ok: false, message: body.error === "unauthorized" || /token/i.test(body.error ?? "") ? "The bridge rejected the token. It must match TOKEN in the script exactly." : (body.error ?? "No answer from the bridge.") };
  } catch (e) {
    return { ok: false, message: `Could not reach the bridge: ${(e as Error).message}` };
  }
}
