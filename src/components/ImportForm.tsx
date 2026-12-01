"use client";

import { useState, useTransition } from "react";
import { importDocAction, importParsedAction, type ActionResult } from "@/app/actions";
import { parseDocx } from "@/lib/doc/parse";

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

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const link = String(form.get("link") ?? "").trim();
    const file = form.get("doc");
    setResult(null);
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
        const doc = await parseDocx(await file.arrayBuffer());
        if (!doc.skus.length) {
          setResult({ ok: false, message: "No SKUs found. Is this a batch doc?" });
          return;
        }
        setStep(`Preparing ${doc.skus.length} SKUs…`);
        const skus = [];
        for (const s of doc.skus) {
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
      } catch (err) {
        setResult({ ok: false, message: `Import failed: ${(err as Error).message}` });
      } finally {
        setStep(null);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-3">
      <label className="block text-sm">
        <span className="text-zinc-700">Drive link to the batch doc</span>
        <input name="link" type="url" placeholder="https://docs.google.com/document/d/…" className="input mt-1 w-full" />
      </label>
      <div className="text-xs text-zinc-500">or upload the .docx (read in your browser, any size)</div>
      <input
        name="doc"
        type="file"
        accept=".docx"
        className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-zinc-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-zinc-200"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="btn-primary">{pending ? "Importing…" : "Import doc"}</button>
        {pending && step && <p role="status" className="text-sm text-zinc-600">{step}</p>}
        {!pending && result && <p role="status" className={`text-sm ${result.ok ? "text-emerald-700" : "text-red-700"}`}>{result.message}</p>}
      </div>
    </form>
  );
}
