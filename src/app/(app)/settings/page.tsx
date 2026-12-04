import { bridgeConfig, driveMode } from "@/lib/drive/driver";
import { appState } from "@/lib/repo";
import { ActionButton } from "@/components/ActionButton";
import { BridgeForm, CopyScriptButton } from "@/components/BridgeForm";
import { disconnectBridgeAction, testDriveAction } from "@/app/actions";
import { headers } from "next/headers";
import { connectionSummary } from "@/lib/connections";
import { Connections } from "@/components/Connections";
import { requireMember } from "@/lib/session";
import { DocFolderHelp } from "@/components/DocFolderHelp";
import { canManageConnections } from "@/lib/auth";

const code = "rounded bg-zinc-100 px-1 font-mono text-[12px]";

// Drive scans run from this page (server actions) and can take a minute on a large photo folder
export const maxDuration = 300;

export default async function Settings({ searchParams }: { searchParams: Promise<{ etsy?: string }> }) {
  const me = await requireMember();
  const flash = (await searchParams).etsy ?? null;
  const h = await headers();
  const origin = process.env.APP_URL ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const fm = async (p: string) => {
    const v = await appState(`formmap:${p}`);
    return v ? { at: String(v.at), by: String(v.by), fields: Array.isArray(v.fields) ? v.fields.length : 0, url: String(v.url) } : null;
  };
  const learned = { "1stdibs": await fm("1stdibs"), chairish: await fm("chairish") };
  const [etsy, amazon, wayfair, firstdibs, chairish] = await Promise.all(
    (["etsy", "amazon", "wayfair", "1stdibs", "chairish"] as const).map((p) => connectionSummary(p)),
  );
  const [mode, bridge, idx, saved] = await Promise.all([driveMode(), bridgeConfig(), appState("drive_index"), appState("drive_bridge")]);
  const label = { bridge: "Drive bridge (Apps Script)", "service-account": "Service account", none: "Not connected" }[mode];

  return (
    <div className="max-w-3xl space-y-8">
      <h1 className="text-[1.7rem] font-semibold">Settings</h1>

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Google Drive</h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-sm text-zinc-600">
              <span aria-hidden className={`h-2 w-2 rounded-full ${mode === "none" ? "bg-red-500" : "bg-emerald-500"}`} />
              <strong className={mode === "none" ? "font-medium text-red-700" : "font-medium text-emerald-700"}>{label}</strong>
              {bridge?.source === "settings" && saved && <span>· connected by {String(saved.by)} on {new Date(String(saved.at)).toLocaleDateString()}</span>}
              {bridge?.source === "env" && <span>· from environment variables</span>}
            </p>
            {idx && <p className="text-xs text-zinc-500">Last scan {new Date(String(idx.at)).toLocaleString()} · {String(idx.folders)} SKU folders</p>}
          </div>
          {mode !== "none" && (
            <div className="flex gap-2">
              <ActionButton run={testDriveAction} label="Test connection" pendingLabel="Testing…" className="btn-secondary-sm" />
              {bridge?.source === "settings" && <ActionButton run={disconnectBridgeAction} label="Disconnect" pendingLabel="…" className="btn-ghost-sm" />}
            </div>
          )}
        </div>

        {mode !== "bridge" && (
          <>
            <h3 className="mt-6 text-sm font-semibold">Connect in about 3 minutes (no Google Cloud project, no JSON key)</h3>
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-zinc-700">
              <li>
                Open <a className="text-indigo-700 underline" href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">script.google.com → New project</a> signed in to the Google account that can open <em>Take Pictures LIC</em>.
              </li>
              <li>
                Delete the sample code and paste the bridge script: <CopyScriptButton />
              </li>
              <li>Press <strong className="font-medium">Generate</strong> below, copy the token, and paste it in the script where it says <code className={code}>PASTE_TOKEN_HERE</code>. Save (Ctrl+S).</li>
              <li>
                <strong className="font-medium">Deploy → New deployment</strong> → gear icon → <strong className="font-medium">Web app</strong>. Execute as <strong className="font-medium">Me</strong>, Who has access <strong className="font-medium">Anyone</strong> → Deploy → Authorize (Advanced → Go to project, if Google warns).
              </li>
              <li>Copy the <strong className="font-medium">Web app URL</strong> (ends in <code className={code}>/exec</code>) into the box below and press Test &amp; save.</li>
            </ol>
            <BridgeForm />
          </>
        )}

        <p className="mt-5 border-t border-zinc-100 pt-4 text-xs text-zinc-500">
          The bridge runs in your own Google account. It only reads, only inside the folders listed in the script, and refuses any request without the token.
        </p>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-indigo-700">Allow a folder of batch docs (for import by Drive link and Refresh data)</summary>
          <DocFolderHelp />
        </details>
      </section>
      <section>
        <h2 className="font-semibold">Marketplace connections</h2>
        <p className="mt-1 text-sm text-zinc-600">
          API keys are stored encrypted in the app&apos;s database and are never shown again after saving. Don&apos;t put them in Drive, docs, chat or GitHub.
        </p>
        {canManageConnections(me) ? (
          <div className="mt-3">
            <Connections etsy={etsy} amazon={amazon} wayfair={wayfair} firstdibs={firstdibs} chairish={chairish} redirectUri={`${origin}/api/connect/etsy/callback`} flash={flash} learned={learned} />
          </div>
        ) : (
          <p className="mt-3 text-sm text-zinc-600">Only admins can change marketplace connections.</p>
        )}
      </section>
    </div>
  );
}
