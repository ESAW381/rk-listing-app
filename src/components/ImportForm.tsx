"use client";

import { useRef, useState } from "react";
import { importDocAction, importParsedAction, type ActionResult } from "@/app/actions";
import { parseDocx } from "@/lib/doc/parse";
import { DocFolderHelp } from "./DocFolderHelp";
import { BridgeUpdateHelp } from "./BridgeUpdateHelp";

/** Shrink the doc's reference photo (often ~0.8 MB PNG) to a small JPEG before sending. */
async function shrink(data: Uint8Array, mime: string, max = 480): Promise<{ mime: string; b64: string }> {
  const bmp = await createImageBitmap(new Blob([data as BlobPart], { type: mime }));
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.82);
  return { mime: "image/jpeg", b64: url.slice(url.indexOf(",") + 1) };
}

type Item = {
  id: number;
  kind: "link" | "file";
  label: string;
  link?: string;
  file?: File;
  status: "queued" | "running" | "ok" | "error";
  step?: string;
  progress?: number;
  message?: string;
};

const linkName = (l: string) => {
  const id = l.match(/\/d\/([\w-]{10,})/)?.[1] ?? l;
  return `Drive doc …${id.slice(-8)}`;
};

/** Import one .docx in the browser (any size), sending the SKUs in small groups. */
async function importFile(file: File, report: (step: string, progress: number) => void): Promise<ActionResult> {
  report(`Reading ${file.name}…`, 0.05);
  const doc = await parseDocx(await file.arrayBuffer());
  if (!doc.skus.length) return { ok: false, message: "No SKUs found. Is this a batch doc?" };
  const skus = [];
  for (const s of doc.skus) {
    report(`Preparing ${doc.skus.length} SKUs…`, 0.1 + 0.3 * (skus.length / doc.skus.length));
    skus.push({ ...s, thumbnail: s.thumbnail ? await shrink(s.thumbnail.data, s.thumbnail.mime) : null });
  }
  // send in groups so any batch size stays under the host's request limit (Vercel: ~4.5 MB)
  const CHUNK = 20;
  let last: ActionResult | null = null;
  let created = 0;
  let updated = 0;
  let found = 0;
  let waiting = 0;
  let photoErr = "";
  for (let i = 0; i < skus.length; i += CHUNK) {
    report(`Saving SKUs ${i + 1}–${Math.min(i + CHUNK, skus.length)} of ${skus.length}…`, 0.4 + 0.6 * (i / skus.length));
    last = await importParsedAction({ fileName: file.name, batches: doc.batches, skus: skus.slice(i, i + CHUNK), warnings: i === 0 ? doc.warnings : [] });
    if (!last.ok) break;
    const m = last.message.match(/(\d+) new, (\d+) updated/);
    if (m) { created += Number(m[1]); updated += Number(m[2]); }
    const ph = last.message.match(/Photos found for (\d+); (\d+) waiting/);
    if (ph) { found += Number(ph[1]); waiting += Number(ph[2]); }
    else photoErr = last.message.match(/Photos not checked:[^]*$/)?.[0] ?? photoErr;
  }
  if (last && last.ok && skus.length > CHUNK) {
    const photos = photoErr || `Photos found for ${found}; ${waiting} waiting for photos.`;
    last = { ok: true, message: `Imported ${skus.length} SKUs in ${doc.batches.length} batch(es): ${created} new, ${updated} updated. ${photos}` };
  }
  return last ?? { ok: false, message: "Nothing was imported." };
}

/**
 * Import one or many batch docs: Drive links (one per line) and/or .docx files.
 * They run one after another, each with its own status, so one bad doc doesn't stop the rest.
 */
export function ImportForm() {
  const [items, setItems] = useState<Item[]>([]);
  const [links, setLinks] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);

  function pick(list: FileList | File[] | null | undefined) {
    if (!list) return;
    const all = Array.from(list);
    const ok = all.filter((f) => /\.docx$/i.test(f.name));
    setNote(ok.length < all.length ? "Only .docx files can be imported (in Google Docs: File → Download → Microsoft Word); the others were skipped." : null);
    setFiles((cur) => [...cur, ...ok.filter((f) => !cur.some((c) => c.name === f.name && c.size === f.size))]);
  }

  const parsedLinks = links.split(/[\s,]+/).map((l) => l.trim()).filter(Boolean);
  const count = parsedLinks.length + files.length;

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!count) {
      setNote("Paste a doc's Drive link or choose a .docx file.");
      return;
    }
    const queue: Item[] = [
      ...parsedLinks.map((link) => ({ id: nextId.current++, kind: "link" as const, label: linkName(link), link, status: "queued" as const })),
      ...files.map((file) => ({ id: nextId.current++, kind: "file" as const, label: file.name, file, status: "queued" as const })),
    ];
    setItems(queue);
    setNote(null);
    setRunning(true);
    const patch = (id: number, p: Partial<Item>) => setItems((cur) => cur.map((x) => (x.id === id ? { ...x, ...p } : x)));
    const failed: Item[] = [];
    for (const it of queue) {
      patch(it.id, { status: "running", step: it.kind === "link" ? "Fetching the doc from Drive (a big doc takes a minute or two)…" : "Starting…" });
      let r: ActionResult;
      try {
        if (it.kind === "link") {
          const fd = new FormData();
          fd.set("link", it.link!);
          r = await importDocAction(null, fd);
        } else {
          r = await importFile(it.file!, (step, progress) => patch(it.id, { step, progress }));
        }
      } catch (err) {
        r = { ok: false, message: `Import failed: ${(err as Error).message}` };
      }
      patch(it.id, { status: r.ok ? "ok" : "error", message: r.message, step: undefined, progress: undefined });
      if (!r.ok) failed.push(it);
    }
    setRunning(false);
    // keep what failed in the boxes so it can be fixed and retried
    setLinks(failed.filter((x) => x.kind === "link").map((x) => x.link).join("\n"));
    setFiles(failed.filter((x) => x.kind === "file").map((x) => x.file!));
    if (fileInput.current) fileInput.current.value = "";
  }

  const done = items.filter((x) => x.status === "ok").length;
  const helpOutside = items.find((x) => x.status === "error" && /outside the allowed folders/.test(x.message ?? ""));
  const helpLarge = items.some((x) => x.status === "error" && /too large to be exported/i.test(x.message ?? ""));

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-3">
      <label className="block text-sm">
        <span className="text-zinc-700">Drive links to batch docs <span className="text-zinc-500">(one per line, as many as you like)</span></span>
        <textarea
          name="links"
          value={links}
          onChange={(e) => setLinks(e.target.value)}
          rows={Math.min(6, Math.max(2, parsedLinks.length + 1))}
          placeholder={"https://docs.google.com/document/d/…\nhttps://docs.google.com/document/d/…"}
          className="input mt-1 w-full resize-y font-mono text-xs leading-5"
          disabled={running}
        />
      </label>
      <div className="text-xs text-zinc-500">and/or drop .docx files here (read in your browser, any size)</div>

      <div
        role="button"
        tabIndex={0}
        aria-label="Choose or drop .docx files"
        onClick={() => !running && fileInput.current?.click()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.current?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (!running) pick(e.dataTransfer.files); }}
        className={`flex cursor-pointer items-center gap-3 rounded-lg border-2 border-dashed px-4 py-5 text-sm transition-[border-color,background-color] duration-150 ${
          drag ? "border-indigo-500 bg-indigo-50" : files.length ? "border-emerald-300 bg-emerald-50/50" : "border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50"
        }`}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden className={drag ? "text-indigo-600" : "text-zinc-400"}>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M12 17v-6m-3 3l3-3 3 3" />
        </svg>
        <div className="flex-1 text-zinc-600">
          {drag ? "Drop to add" : files.length ? <>{files.length} file{files.length === 1 ? "" : "s"} ready · drop or <span className="text-indigo-700 underline">browse</span> to add more</> : <>Drag batch .docx files here, or <span className="text-indigo-700 underline">browse</span></>}
        </div>
        <input ref={fileInput} type="file" accept=".docx" multiple className="sr-only" tabIndex={-1} onChange={(e) => pick(e.target.files)} />
      </div>

      {files.length > 0 && !running && (
        <ul className="space-y-1 text-sm">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-xs text-zinc-500">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
              <button type="button" className="btn-ghost-sm" onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>Remove</button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={running || !count} className="btn-primary">
          {running ? `Importing ${Math.min(done + 1, items.length)} of ${items.length}…` : count > 1 ? `Import ${count} docs` : "Import doc"}
        </button>
        {note && <p className="text-sm text-amber-800">{note}</p>}
        {!running && items.length > 1 && (
          <p role="status" className="text-sm text-zinc-700">{done} of {items.length} imported{done < items.length ? "; the failed ones are back in the boxes above to retry" : ""}.</p>
        )}
      </div>

      {items.length > 0 && (
        <ul className="space-y-2" aria-live="polite">
          {items.map((it) => (
            <li key={it.id} className="rounded-lg bg-zinc-50 px-3 py-2 text-sm ring-1 ring-zinc-200/70">
              <div className="flex items-center gap-2">
                <span aria-hidden className={`inline-block h-2 w-2 flex-none rounded-full ${it.status === "ok" ? "bg-emerald-500" : it.status === "error" ? "bg-red-500" : it.status === "running" ? "animate-pulse bg-indigo-500" : "bg-zinc-300"}`} />
                <span className="min-w-0 flex-1 truncate font-medium">{it.label}</span>
                <span className="text-xs text-zinc-500">{it.status === "queued" ? "waiting" : it.status === "running" ? "importing" : it.status === "ok" ? "done" : "failed"}</span>
              </div>
              {it.status === "running" && it.step && <p className="mt-1 text-xs text-zinc-600">{it.step}</p>}
              {it.status === "running" && it.progress !== undefined && (
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-zinc-200">
                  <div className="h-full bg-indigo-500 transition-[width] duration-300 ease-out" style={{ width: `${Math.max(4, it.progress * 100)}%` }} />
                </div>
              )}
              {it.message && <p className={`mt-1 text-xs ${it.status === "ok" ? "text-emerald-700" : "text-red-700"}`}>{it.message}</p>}
            </li>
          ))}
        </ul>
      )}
      {!running && helpOutside && <DocFolderHelp hint={helpOutside.message} />}
      {!running && helpLarge && <BridgeUpdateHelp />}
    </form>
  );
}
