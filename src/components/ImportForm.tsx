"use client";

import { useRef, useState, useTransition } from "react";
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

export function ImportForm() {
  const [pending, start] = useTransition();
  const [step, setStep] = useState<string | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  function pick(f: File | null | undefined) {
    if (!f) return;
    setResult(null);
    if (!/\.docx$/i.test(f.name)) {
      setResult({ ok: false, message: "Only .docx files are supported. In Google Docs: File → Download → Microsoft Word." });
      return;
    }
    setFile(f);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const link = String(form.get("link") ?? "").trim();
    setResult(null);
    setProgress(null);
    start(async () => {
      try {
        if (link) {
          setStep("Fetching the doc from Drive…");
          setResult(await importDocAction(null, form));
          return;
        }
        if (!(file instanceof File) || file.size === 0) {
          setResult({ ok: false, message: "Paste the doc's Drive link or choose a .docx file." });
          return;
        }
        if (!/\.docx$/i.test(file.name)) {
          setResult({ ok: false, message: "Only .docx files are supported. In Google Docs: File → Download → Microsoft Word." });
          return;
        }
        setStep(`Reading ${file.name}…`);
        setProgress(0.05);
        const doc = await parseDocx(await file.arrayBuffer());
        if (!doc.skus.length) {
          setResult({ ok: false, message: "No SKUs found. Is this a batch doc?" });
          return;
        }
        setStep(`Preparing ${doc.skus.length} SKUs…`);
        const skus = [];
        for (const s of doc.skus) {
          setProgress(0.1 + 0.3 * (skus.length / doc.skus.length));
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
          setStep(`Saving SKUs ${i + 1}–${Math.min(i + CHUNK, skus.length)} of ${skus.length}…`);
          setProgress(0.4 + 0.6 * (i / skus.length));
          last = await importParsedAction({
            fileName: file.name,
            batches: doc.batches,
            skus: skus.slice(i, i + CHUNK),
            warnings: i === 0 ? doc.warnings : [],
          });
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
        setResult(last);
        if (last?.ok) setFile(null);
      } catch (err) {
        setResult({ ok: false, message: `Import failed: ${(err as Error).message}` });
      } finally {
        setStep(null);
        setProgress(null);
      }
    });
  }

  const outside = !!result && !result.ok && /outside the allowed folders/.test(result.message);
  const tooLarge = !!result && !result.ok && /too large to be exported/i.test(result.message);

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-3">
      <label className="block text-sm">
        <span className="text-zinc-700">Drive link to the batch doc</span>
        <input name="link" type="url" placeholder="https://docs.google.com/document/d/…" className="input mt-1 w-full" disabled={!!file} />
      </label>
      <div className="text-xs text-zinc-500">or drop the .docx here (read in your browser, any size)</div>

      <div
        role="button"
        tabIndex={0}
        aria-label={file ? `Selected ${file.name}. Press to choose a different file.` : "Choose or drop a .docx file"}
        onClick={() => fileInput.current?.click()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.current?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
        className={`flex cursor-pointer items-center gap-3 rounded-lg border-2 border-dashed px-4 py-5 text-sm transition-[border-color,background-color] duration-150 ${
          drag ? "border-indigo-500 bg-indigo-50" : file ? "border-emerald-300 bg-emerald-50/50" : "border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50"
        }`}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden className={drag ? "text-indigo-600" : "text-zinc-400"}>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M12 17v-6m-3 3l3-3 3 3" />
        </svg>
        {file ? (
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium text-zinc-900">{file.name}</div>
            <div className="text-xs text-zinc-500">{(file.size / 1024 / 1024).toFixed(1)} MB · ready to import</div>
          </div>
        ) : (
          <div className="flex-1 text-zinc-600">{drag ? "Drop to select" : <>Drag the batch .docx here, or <span className="text-indigo-700 underline">browse</span></>}</div>
        )}
        {file && !pending && (
          <button type="button" className="btn-ghost-sm" onClick={(e) => { e.stopPropagation(); setFile(null); if (fileInput.current) fileInput.current.value = ""; }}>
            Remove
          </button>
        )}
        <input ref={fileInput} name="doc" type="file" accept=".docx" className="sr-only" tabIndex={-1} onChange={(e) => pick(e.target.files?.[0])} />
      </div>

      {progress !== null && (
        <div className="h-1 overflow-hidden rounded-full bg-zinc-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          <div className="h-full bg-indigo-500 transition-[width] duration-300 ease-out" style={{ width: `${Math.max(4, progress * 100)}%` }} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="btn-primary">{pending ? "Importing…" : "Import doc"}</button>
        {pending && step && <p role="status" className="text-sm text-zinc-600">{step}</p>}
        {!pending && result && !outside && !tooLarge && <p role="status" className={`text-sm motion-safe:animate-[rise-in_180ms_ease-out] ${result.ok ? "text-emerald-700" : "text-red-700"}`}>{result.message}</p>}
      </div>
      {!pending && outside && <DocFolderHelp hint={result?.message} />}
      {!pending && tooLarge && <BridgeUpdateHelp />}
    </form>
  );
}
