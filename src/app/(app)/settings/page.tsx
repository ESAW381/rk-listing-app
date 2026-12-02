import { bridgeConfig, driveMode } from "@/lib/drive/driver";
import { appState } from "@/lib/repo";
import { ActionButton } from "@/components/ActionButton";
import { BridgeForm, CopyScriptButton } from "@/components/BridgeForm";
import { disconnectBridgeAction, testDriveAction } from "@/app/actions";

const code = "rounded bg-zinc-100 px-1 font-mono text-[12px]";

export default async function Settings() {
  const [mode, bridge, idx, saved] = await Promise.all([driveMode(), bridgeConfig(), appState("drive_index"), appState("drive_bridge")]);
  const label = { bridge: "Drive bridge (Apps Script)", "service-account": "Service account", none: "Not connected" }[mode];

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-xl font-semibold">Settings</h1>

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
          To import batch docs by Drive link too, add the batch-doc folder&apos;s ID to <code className={code}>ROOTS</code> in the script, then Deploy → Manage deployments → Edit → New version (the URL stays the same).
        </p>
      </section>
    </div>
  );
}
