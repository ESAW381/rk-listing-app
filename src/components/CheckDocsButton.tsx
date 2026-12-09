"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Step = { name: string | null; newMarks: number; error: string | null };

/** Re-reads every linked batch doc, one per request (big docs take a minute or two each), and reports new marks. */
export function CheckDocsButton({ linked }: { linked: number }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    setSteps([]);
    const skip: string[] = [];
    setProgress({ done: 0, total: linked });
    try {
      for (let i = 0; i < 200; i++) {
        const res = await fetch("/api/uploads/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ skip }) });
        const j = await res.json().catch(() => ({ ok: false, message: `The app answered ${res.status}.` }));
        if (!j.ok) throw new Error(j.message);
        if (j.done) break;
        skip.push(j.driveId);
        setSteps((s) => [...s, { name: j.name, newMarks: j.newMarks, error: j.error }]);
        setProgress({ done: skip.length, total: j.total });
        router.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
      router.refresh();
    }
  }

  const fresh = steps.reduce((a, s) => a + s.newMarks, 0);
  return (
    <div className="space-y-2">
      <button type="button" className="btn-primary" disabled={running || !linked} onClick={run}>
        {running ? "Checking docs…" : "Check docs now"}
      </button>
      {running && progress && (
        <div className="w-64 space-y-1" role="status">
          <p className="text-xs text-zinc-600">
            Reading doc {Math.min(progress.done + 1, progress.total)} of {progress.total} from Drive. A big doc takes a minute or two.
          </p>
          <div className="h-1 overflow-hidden rounded-full bg-zinc-200">
            <div className="h-full rounded-full bg-indigo-500 transition-[width] duration-300" style={{ width: `${Math.max(8, (progress.done / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
        </div>
      )}
      {!running && steps.length > 0 && (
        <p className="text-sm text-zinc-700 motion-safe:animate-[fade-in_180ms_ease-out]" role="status">
          Checked {steps.filter((s) => !s.error).length} doc{steps.length === 1 ? "" : "s"}: {fresh ? `${fresh} new upload mark${fresh === 1 ? "" : "s"}` : "no new upload marks"}.
        </p>
      )}
      {steps.filter((s) => s.error).map((s, i) => (
        <p key={i} className="text-xs text-red-700">A doc couldn&apos;t be read: {s.error}</p>
      ))}
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    </div>
  );
}
