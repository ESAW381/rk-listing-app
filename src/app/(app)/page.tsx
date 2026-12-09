import Link from "next/link";
import { ImportForm } from "@/components/ImportForm";
import { ActionButton } from "@/components/ActionButton";
import { refreshDriveAction } from "@/app/actions";
import { appState, listBatches } from "@/lib/repo";
import { driveMode } from "@/lib/drive/driver";

// Drive scans run from this page (server actions) and can take a minute on a large photo folder
export const maxDuration = 300;

export default async function Home() {
  const [batches, idx, mode] = await Promise.all([listBatches(), appState("drive_index"), driveMode()]);
  return (
    <div className="space-y-8">
      <section className="grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <h2 className="font-semibold">1. Import batch docs</h2>
          <p className="mt-1 text-sm text-zinc-600">Import one doc or several at once. Every SKU is read, checked and matched to its photos in Drive; re-importing a doc updates it.</p>
          <ImportForm />
        </div>
        <div className="card p-5">
          <h2 className="font-semibold">2. Scan Drive for photos</h2>
          <p className="mt-1 text-sm text-zinc-600">
            Walks the photo master folder (shoot folders → Done → SKU) and attaches photos to every SKU. Run it after new photos are uploaded.
          </p>
          <p className="mt-2 text-xs text-zinc-500">
            {idx ? <>Last scan {new Date(String(idx.at)).toLocaleString()}: {String(idx.folders)} SKU folders.</> : "Not scanned yet."}
          </p>
          <div className="mt-4">
            {mode === "none" ? (
              <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                Drive isn&apos;t connected yet, so photos can&apos;t be found.{" "}
                <Link href="/settings" className="font-medium underline">Connect Drive in Settings</Link> (about 3 minutes, no JSON key).
              </div>
            ) : (
              <ActionButton run={refreshDriveAction} label="Scan Drive" pendingLabel="Scanning Drive… (about a minute)" />
            )}
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Batches</h2>
        {batches.length === 0 ? (
          <div className="card p-8 text-center text-sm text-zinc-600">No batches yet. Import a batch doc to start.</div>
        ) : (
          <div className="card divide-y divide-zinc-100">
            {batches.map((b) => (
              <Link key={b.id} href={`/batches/${b.id}`} className="flex items-center gap-4 px-5 py-3 transition-colors duration-150 hover:bg-zinc-50">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{b.shoot_date ? new Date(b.shoot_date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : b.header}</div>
                  <div className="truncate text-xs text-zinc-500">{b.header} · {b.source_file} · imported by {b.imported_by}</div>
                </div>
                <div className="text-sm text-zinc-600">{b.sku_count} SKUs</div>
                <span aria-hidden className="text-zinc-400">→</span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
