"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Photo = { id: string; order: number | null; name?: string };

/**
 * Grid of SKU photos; click opens a full-screen viewer.
 * ← → move between photos, Esc closes. The reference photo from the doc sits
 * beside the current photo so the VA can confirm it's the right rug.
 */
export function PhotoGallery({ photos, sku }: { photos: Photo[]; sku: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const lastTrigger = useRef<HTMLButtonElement | null>(null);

  const go = useCallback(
    (d: number) => {
      setLoaded(false);
      setOpen((i) => (i === null ? i : (i + d + photos.length) % photos.length));
    },
    [photos.length],
  );

  const close = useCallback(() => {
    setOpen(null);
    lastTrigger.current?.focus(); // return focus where the user was
  }, []);

  useEffect(() => {
    if (open === null) return;
    closeBtn.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else return;
      e.preventDefault();
      e.stopPropagation(); // don't let the page-level SKU shortcuts fire
    }
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prev;
    };
  }, [open, go, close]);

  // preload neighbours so arrowing feels instant
  useEffect(() => {
    if (open === null) return;
    for (const d of [1, -1]) {
      const p = photos[(open + d + photos.length) % photos.length];
      const img = new Image();
      img.src = `/api/drive-image/${p.id}?w=1600`;
    }
  }, [open, photos]);

  const cur = open === null ? null : photos[open];

  return (
    <>
      <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
        {photos.map((ph, i) => (
          <button
            key={ph.id}
            type="button"
            onClick={(e) => { lastTrigger.current = e.currentTarget; setLoaded(false); setOpen(i); }}
            className="group relative overflow-hidden rounded-md ring-1 ring-zinc-200 transition-[box-shadow] duration-150 hover:ring-2 hover:ring-zinc-900 focus-visible:ring-2 focus-visible:ring-indigo-600"
            aria-label={`Open photo ${ph.order ?? i + 1} of ${photos.length}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/drive-image/${ph.id}?w=320`}
              alt=""
              loading="lazy"
              className="aspect-[3/4] w-full bg-zinc-100 object-cover text-[0px] transition-transform duration-150 ease-out group-hover:scale-[1.03]"
            />
            <span className="absolute left-1 top-1 rounded bg-white/90 px-1 text-[11px] tabular-nums text-zinc-700">{ph.order ?? i + 1}</span>
          </button>
        ))}
      </div>

      {cur && open !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Photo ${open + 1} of ${photos.length}, SKU ${sku}`}
          className="fixed inset-0 z-50 flex flex-col bg-zinc-950/[0.97] text-white motion-safe:animate-[fade-in_180ms_ease-out]"
          onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <div className="tabular-nums text-zinc-300">
              SKU {sku} · photo <span className="text-white">{cur.order ?? open + 1}</span> of {photos.length}
              {cur.name && <span className="ml-2 hidden text-zinc-500 sm:inline">{cur.name}</span>}
            </div>
            <div className="flex items-center gap-2">
              <a href={`/api/drive-image/${cur.id}?w=4000`} target="_blank" rel="noreferrer" className="rounded-md px-2.5 py-1 text-xs text-zinc-300 ring-1 ring-zinc-700 transition-colors duration-150 hover:bg-zinc-800 hover:text-white">
                Full size
              </a>
              <button ref={closeBtn} type="button" onClick={close} className="rounded-md px-2.5 py-1 text-xs text-zinc-300 ring-1 ring-zinc-700 transition-colors duration-150 hover:bg-zinc-800 hover:text-white">
                Close <kbd className="ml-1 text-zinc-500">Esc</kbd>
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center gap-4 px-14 pb-4" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={cur.id}
              src={`/api/drive-image/${cur.id}?w=1600`}
              alt={`Photo ${cur.order ?? open + 1} of ${sku}`}
              onLoad={() => setLoaded(true)}
              className={`max-h-full max-w-full rounded object-contain transition-opacity duration-200 ease-out ${loaded ? "opacity-100" : "opacity-0"}`}
            />
            {!loaded && <div className="absolute inset-0 m-auto h-6 w-6 animate-spin rounded-full border-2 border-zinc-600 border-t-white" aria-label="Loading" />}

            {/* reference photo from the doc for side-by-side checking */}
            <figure className="hidden w-40 flex-none self-start lg:block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/thumb/${sku}?w=480`} alt="Reference photo from the batch doc" className="w-full rounded ring-1 ring-zinc-700" />
              <figcaption className="mt-1 text-[11px] text-zinc-400">Reference from the doc. Same rug?</figcaption>
            </figure>

            {photos.length > 1 && (
              <>
                <button type="button" onClick={() => go(-1)} aria-label="Previous photo" className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-zinc-800/80 p-2.5 transition-colors duration-150 hover:bg-zinc-700">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
                </button>
                <button type="button" onClick={() => go(1)} aria-label="Next photo" className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-zinc-800/80 p-2.5 transition-colors duration-150 hover:bg-zinc-700">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M9 18l6-6-6-6" /></svg>
                </button>
              </>
            )}
          </div>

          {/* filmstrip */}
          <div className="flex gap-1.5 overflow-x-auto px-4 pb-4" role="tablist" aria-label="All photos">
            {photos.map((ph, i) => (
              <button
                key={ph.id}
                type="button"
                role="tab"
                aria-selected={i === open}
                onClick={() => { setLoaded(false); setOpen(i); }}
                className={`h-16 w-12 flex-none overflow-hidden rounded transition-[opacity,box-shadow] duration-150 ${i === open ? "opacity-100 ring-2 ring-white" : "opacity-50 hover:opacity-90"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/drive-image/${ph.id}?w=160`} alt={`Photo ${ph.order ?? i + 1}`} className="h-full w-full object-cover" loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
