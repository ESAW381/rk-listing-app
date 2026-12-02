import { JWT } from "google-auth-library";

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
};

export const FOLDER_MIME = "application/vnd.google-apps.folder";

export type CrawlHit = { sku: string; folderId: string; shootFolder: string; shootFolderId: string; path: string };

/** Minimal surface the indexer needs, so it can be tested without Google. */
export interface DriveApi {
  listChildren(parentId: string, opts?: { foldersOnly?: boolean }): Promise<DriveFile[]>;
  download(fileId: string): Promise<Buffer>;
  /** Batch doc as .docx bytes: Google Docs are exported, uploaded .docx files are downloaded as-is. */
  fetchDocx?(fileId: string): Promise<{ name: string; data: Buffer }>;
  /** Whole-folder walk done on the Drive side in one request (bridge). Falls back to listChildren when absent. */
  crawl?(masterId: string): Promise<{ hits: CrawlHit[]; shoots: number }>;
  /** Resized image (long edge = width) without downloading the full original. Null when unavailable. */
  image?(fileId: string, width: number): Promise<{ mime: string; data: Buffer } | null>;
}

let jwt: JWT | null = null;

function getAuth(): JWT {
  if (jwt) return jwt;
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not set");
  const json = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
  jwt = new JWT({
    email: json.client_email,
    key: json.private_key,
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });
  return jwt;
}

async function driveFetch(url: string, init?: RequestInit, attempt = 0): Promise<Response> {
  const { token } = await getAuth().getAccessToken();
  const res = await fetch(url, { ...init, headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}` } });
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    return driveFetch(url, init, attempt + 1);
  }
  if (!res.ok) throw new Error(`Drive API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res;
}

/** Real Google Drive implementation (read-only service account). */
export const googleDrive: DriveApi = {
  async listChildren(parentId, opts) {
    const out: DriveFile[] = [];
    let pageToken: string | undefined;
    const q = `'${parentId}' in parents and trashed = false${opts?.foldersOnly ? ` and mimeType = '${FOLDER_MIME}'` : ""}`;
    do {
      const params = new URLSearchParams({
        q,
        fields: "nextPageToken, files(id, name, mimeType, size, modifiedTime)",
        pageSize: "1000",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const res = await driveFetch(`https://www.googleapis.com/drive/v3/files?${params}`);
      const json = (await res.json()) as { files: DriveFile[]; nextPageToken?: string };
      out.push(...json.files);
      pageToken = json.nextPageToken;
    } while (pageToken);
    return out;
  },
  async download(fileId) {
    const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`);
    return Buffer.from(await res.arrayBuffer());
  },
  async fetchDocx(fileId) {
    const meta = (await (
      await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType&supportsAllDrives=true`)
    ).json()) as { name: string; mimeType: string };
    if (meta.mimeType === "application/vnd.google-apps.document") {
      const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=${encodeURIComponent(docx)}`);
      return { name: `${meta.name}.docx`, data: Buffer.from(await res.arrayBuffer()) };
    }
    return { name: meta.name, data: await googleDrive.download(fileId) };
  },
};

/** Pull the file ID out of any Drive/Docs link (or accept a bare ID). */
export function driveIdFromLink(link: string): string | null {
  const t = link.trim();
  const m = t.match(/\/d\/([A-Za-z0-9_-]{20,})/) ?? t.match(/[?&]id=([A-Za-z0-9_-]{20,})/) ?? t.match(/^([A-Za-z0-9_-]{20,})$/);
  return m ? m[1] : null;
}
