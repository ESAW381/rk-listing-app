import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { bridgeDrive } from "@/lib/drive/bridge";

// ---------- a fake Drive (REST v3) that mirrors the real "Take Pictures LIC" layout ----------
type Node = { id: string; name: string; mimeType: string; parents: string[]; size?: string };
const FOLDER = "application/vnd.google-apps.folder";
const nodes: Node[] = [
  { id: "master", name: "Take Pictures LIC", mimeType: FOLDER, parents: ["root"] },
  { id: "s1", name: "2026-10-07 (13) LIC", mimeType: FOLDER, parents: ["master"] },
  { id: "d1", name: "Done", mimeType: FOLDER, parents: ["s1"] },
  { id: "c1", name: "CR2", mimeType: FOLDER, parents: ["s1"] },
  { id: "k36518", name: "36518", mimeType: FOLDER, parents: ["d1"] },
  { id: "p1", name: "36518_7'5x9'11_1.JPG", mimeType: "image/jpeg", parents: ["k36518"], size: "17000000" },
  { id: "s2", name: "2026-10-09 (14) LIC ", mimeType: FOLDER, parents: ["master"] },
  { id: "k99999", name: "99999", mimeType: FOLDER, parents: ["s2"] },
  { id: "v", name: "VIDEO DaVinci", mimeType: FOLDER, parents: ["master"] },
  { id: "secret", name: "Payroll.xlsx", mimeType: "application/vnd.ms-excel", parents: ["root"] },
  { id: "docsF", name: "1stDibs Copy", mimeType: FOLDER, parents: ["root"] },
  { id: "doc1", name: "1stDibs Copy -100826", mimeType: "application/vnd.google-apps.document", parents: ["docsF"] },
  { id: "bigdoc", name: "Big batch", mimeType: "application/vnd.google-apps.document", parents: ["master"] },
];

let exports = 0;
const temps = new Map<string, number[]>();
const trashed: string[] = [];
function fakeFetch(url: string, opts?: { headers?: Record<string, string> }) {
  const u = new URL(url);
  const resp = (code: number, body: unknown, bytes?: number[]) => ({
    getResponseCode: () => code,
    getContentText: () => (typeof body === "string" ? body : JSON.stringify(body)),
    getBlob: () => {
      const b = { getBytes: () => bytes ?? [1, 2, 3], getContentType: () => "image/jpeg", setName: () => b };
      return b;
    },
  });
  if (u.hostname === "lh3.example") return resp(200, "", [9, 9, 9]);
  // a Google Doc's own export link: no 10 MB limit (the API's /export answers 403 "too large").
  // Like the real thing, every export comes out slightly different (here: one byte longer each time).
  if (u.hostname === "docs.example") return resp(200, "", Array.from({ length: 25 + exports++ }, (_, i) => i));
  const temp = temps.get(u.pathname.split("/").pop()!);
  if (temp) {
    const m = String(opts?.headers?.Range ?? "").match(/bytes=(\d+)-(\d+)/);
    return resp(206, "", m ? temp.slice(Number(m[1]), Number(m[2]) + 1) : temp);
  }
  if (u.pathname.endsWith("/export")) return resp(403, { error: { code: 403, message: "This file is too large to be exported." } });
  const q = u.searchParams.get("q");
  if (q) {
    const parent = q.match(/'([^']+)' in parents/)![1];
    const foldersOnly = q.includes("mimeType");
    return resp(200, { files: nodes.filter((n) => n.parents.includes(parent) && (!foldersOnly || n.mimeType === FOLDER)) });
  }
  const id = u.pathname.split("/").pop()!;
  const n = nodes.find((x) => x.id === id);
  if (!n) return resp(404, { error: "notFound" });
  const fields = u.searchParams.get("fields") ?? "";
  if (fields === "parents") return resp(200, { parents: n.parents });
  if (fields.startsWith("thumbnailLink")) return resp(200, { thumbnailLink: "https://lh3.example/abc=s220", mimeType: n.mimeType });
  if (u.searchParams.get("alt") === "media") return resp(200, "", [4, 5, 6]);
  if (fields.includes("exportLinks"))
    return resp(200, { name: n.name, mimeType: n.mimeType, exportLinks: { "application/vnd.openxmlformats-officedocument.wordprocessingml.document": `https://docs.example/export?id=${n.id}` } });
  return resp(200, { name: n.name, mimeType: n.mimeType });
}

function loadScript(token = "tok123", opts: { noCreate?: boolean } = {}) {
  const code = fs.readFileSync(path.join(__dirname, "../drive-bridge/Code.gs"), "utf8").replace("PASTE_TOKEN_HERE", token);
  const cache = new Map<string, string>();
  const ctx = vm.createContext({
    UrlFetchApp: {
      fetch: (url: string, opts?: { headers?: Record<string, string> }) => fakeFetch(url, opts),
      fetchAll: (reqs: { url: string }[]) => reqs.map((r) => fakeFetch(r.url)),
    },
    ScriptApp: { getOAuthToken: () => "oauth" },
    ContentService: { createTextOutput: (s: string) => ({ setMimeType: () => s }), MimeType: { JSON: "json" } },
    CacheService: { getScriptCache: () => ({ get: (k: string) => cache.get(k) ?? null, put: (k: string, v: string) => void cache.set(k, v), remove: (k: string) => void cache.delete(k) }) },
    DriveApp: {
      getFolderById: (id: string) => ({ getName: () => nodes.find((n) => n.id === id)!.name }),
      createFile: (blob: { getBytes: () => number[] }) => {
        if (opts.noCreate) throw new Error("You do not have permission to call DriveApp.createFile.");
        const id = `tmp${temps.size + 1}`;
        temps.set(id, blob.getBytes());
        return { getId: () => id };
      },
      getFileById: (id: string) => ({ setTrashed: () => void trashed.push(id) }),
    },
    Utilities: { base64Encode: (b: number[]) => Buffer.from(b).toString("base64") },
    encodeURIComponent,
    JSON,
  });
  vm.runInContext(code, ctx);
  return (params: Record<string, string>) => JSON.parse((ctx as unknown as { doGet: (e: object) => string }).doGet({ parameter: params }));
}

describe("Apps Script bridge (Code.gs run against a fake Drive)", () => {
  const call = loadScript();
  const ROOT = "1m0SE89otJ3s7YIdRP0p5b-a246tCGO9m";
  // the script's ROOTS holds the real master ID; point our fake master at it
  nodes[0].id = ROOT;
  nodes.forEach((n) => (n.parents = n.parents.map((p) => (p === "master" ? ROOT : p))));

  it("rejects a wrong or missing token", () => {
    expect(call({ action: "ping", token: "nope" })).toEqual({ error: "unauthorized" });
    expect(loadScript("PASTE_TOKEN_HERE")({ action: "ping", token: "PASTE_TOKEN_HERE" })).toEqual({ error: "unauthorized" });
  });
  it("crawls shoot folders, Done subfolders and loose SKU folders", () => {
    const r = call({ action: "crawl", id: ROOT, token: "tok123" });
    expect(r.shoots).toBe(2);
    expect(r.hits.map((h: { path: string }) => h.path).sort()).toEqual(["2026-10-07 (13) LIC/Done/36518", "2026-10-09 (14) LIC/99999"]);
  });
  it("only crawls an allowed root", () => {
    expect(call({ action: "crawl", id: "s1", token: "tok123" }).error).toMatch(/allowed root/);
  });
  it("exports big Google Docs through the doc's own export link, whole or in slices of ONE export", () => {
    const whole = call({ action: "docx", id: "bigdoc", token: "tok123" });
    expect(whole).toMatchObject({ name: "Big batch.docx", offset: 0 });
    expect(Buffer.from(whole.b64, "base64")).toHaveLength(whole.size);
    // in slices: every slice comes from the same export (the temporary copy), so the pieces fit together
    const got: number[] = [];
    let size = Infinity;
    while (got.length < size) {
      const r = call({ action: "docx", id: "bigdoc", token: "tok123", offset: String(got.length), len: "10" });
      size = r.size;
      got.push(...Buffer.from(r.b64, "base64"));
    }
    expect(got).toEqual(Array.from({ length: size }, (_, i) => i));
    expect(trashed).toEqual(["tmp1"]); // the temporary copy is trashed after the last slice
    // a slice without the first one (expired / never started) is refused, not stitched from another export
    expect(call({ action: "docx", id: "bigdoc", token: "tok123", offset: "10", len: "10" }).error).toMatch(/expired/);
  });

  it("without permission to make the temporary copy, a big doc comes back whole in one answer", () => {
    const call2 = loadScript("tok123", { noCreate: true });
    const r = call2({ action: "docx", id: "bigdoc", token: "tok123", offset: "0", len: "10" });
    expect(Buffer.from(r.b64, "base64")).toHaveLength(r.size);
  });

  it("Drive errors come back as Google's plain message, not raw JSON", () => {
    expect(call({ action: "docx", id: "doc1", token: "tok123" }).error).not.toMatch(/\{/);
  });

  it("a refused doc names its folder, so the app can show the exact line to add to ROOTS", () => {
    expect(call({ action: "docx", id: "doc1", token: "tok123" }).error).toBe('file is outside the allowed folders (it is in "1stDibs Copy", folder ID docsF)');
  });

  it("serves files inside the master folder, refuses anything outside", () => {
    expect(call({ action: "list", id: "k36518", token: "tok123" }).files.map((f: { id: string }) => f.id)).toEqual(["p1"]);
    expect(call({ action: "image", id: "p1", w: "480", token: "tok123" })).toEqual({ mime: "image/jpeg", b64: Buffer.from([9, 9, 9]).toString("base64") });
    expect(call({ action: "download", id: "secret", token: "tok123" }).error).toMatch(/outside the allowed folders/);
  });
});

describe("app-side bridge driver", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }));

  it("lists and decodes images", async () => {
    const f = reply(JSON.stringify({ files: [{ id: "a", name: "36518", mimeType: FOLDER }] }));
    vi.stubGlobal("fetch", f);
    const d = bridgeDrive("https://script.google.com/macros/s/X/exec", "tok");
    expect(await d.listChildren("p", { foldersOnly: true })).toHaveLength(1);
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain("token=tok");
    vi.stubGlobal("fetch", reply(JSON.stringify({ mime: "image/jpeg", b64: Buffer.from([1, 2]).toString("base64") })));
    expect((await d.image!("x", 480))!.data).toEqual(Buffer.from([1, 2]));
  });
  it("explains a misconfigured deployment and a wrong token", async () => {
    const d = bridgeDrive("https://script.google.com/macros/s/X/exec", "tok");
    vi.stubGlobal("fetch", reply("<html>Sign in</html>"));
    await expect(d.listChildren("p")).rejects.toThrow(/Execute as "Me", access "Anyone"/);
    vi.stubGlobal("fetch", reply(JSON.stringify({ error: "unauthorized" })));
    await expect(d.listChildren("p")).rejects.toThrow(/must match TOKEN in the script/);
  });
});

describe("bridge ping messages", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("turns Google's HTML page and a bad token into plain instructions", async () => {
    const { pingBridge } = await import("@/lib/drive/bridge");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Sign in</html>")));
    expect((await pingBridge("https://x/exec", "t")).message).toMatch(/Who has access "Anyone"/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "unauthorized" }))));
    expect((await pingBridge("https://x/exec", "t")).message).toMatch(/must match TOKEN/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, roots: ["m"] }))));
    expect(await pingBridge("https://x/exec", "t")).toEqual({ ok: true, message: "Connected. The bridge can read 1 folder(s)." });
  });
});

