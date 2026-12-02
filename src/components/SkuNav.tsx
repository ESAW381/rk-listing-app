"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/**
 * Prev / next SKU within the batch, keeping the selected platform.
 * J / K (or [ / ]) jump between SKUs; 1–5 switch the platform tab.
 */
export function SkuNav({
  prev,
  next,
  position,
  total,
  platform,
  platforms,
}: {
  prev: string | null;
  next: string | null;
  position: number;
  total: number;
  platform: string;
  platforms: string[];
}) {
  const router = useRouter();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement)?.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.key === "j" || e.key === "]") && next) router.push(`/skus/${next}?p=${platform}`);
      else if ((e.key === "k" || e.key === "[") && prev) router.push(`/skus/${prev}?p=${platform}`);
      else if (/^[1-9]$/.test(e.key) && platforms[Number(e.key) - 1]) router.push(`?p=${platforms[Number(e.key) - 1]}`, { scroll: false });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, platform, platforms, router]);

  // warm the neighbours so J/K is instant
  useEffect(() => {
    if (next) router.prefetch(`/skus/${next}?p=${platform}`);
    if (prev) router.prefetch(`/skus/${prev}?p=${platform}`);
  }, [prev, next, platform, router]);

  const btn = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ring-1 ring-inset ring-zinc-300 bg-white transition-colors duration-150 hover:bg-zinc-50";
  return (
    <div className="flex items-center gap-2 text-xs text-zinc-500">
      {prev ? (
        <Link href={`/skus/${prev}?p=${platform}`} className={btn} title="Previous SKU (K)">← {prev}</Link>
      ) : (
        <span className={`${btn} opacity-40`} aria-disabled>←</span>
      )}
      <span className="tabular-nums">{position} / {total}</span>
      {next ? (
        <Link href={`/skus/${next}?p=${platform}`} className={btn} title="Next SKU (J)">{next} →</Link>
      ) : (
        <span className={`${btn} opacity-40`} aria-disabled>→</span>
      )}
      <span className="hidden md:inline">
        <kbd className="rounded border border-zinc-200 px-1">J</kbd>/<kbd className="rounded border border-zinc-200 px-1">K</kbd> SKUs ·{" "}
        <kbd className="rounded border border-zinc-200 px-1">1</kbd>–<kbd className="rounded border border-zinc-200 px-1">{platforms.length}</kbd> platforms
      </span>
    </div>
  );
}
