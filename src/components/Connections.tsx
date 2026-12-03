"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import {
  disconnectAction,
  etsyOptionsAction,
  saveAmazonAction,
  saveEtsyKeysAction,
  saveEtsySettingsAction,
  saveManualAction,
  saveWayfairAction,
  createExtTokenAction,
  revokeExtTokensAction,
  type ConnResult,
  type EtsyOptions,
} from "@/app/connection-actions";
import { FIRSTDIBS_CATEGORY_BY_COUNTRY, formatCategoryMap } from "@/config/business";

export type ConnSummary = {
  source: "env" | "settings" | null;
  meta: Record<string, unknown>;
  hints: Record<string, string | null>;
  hasToken: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
};

const code = "rounded bg-zinc-100 px-1 font-mono text-[12px]";

/** Form that keeps what was typed when the server says no (no React form reset), and shows the answer inline. */
function ConnForm({ action, children, submit, disabled }: { action: (f: FormData) => Promise<ConnResult>; children: ReactNode; submit: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<ConnResult | null>(null);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setRes(null);
        start(async () => {
          try {
            setRes(await action(fd));
          } catch (err) {
            setRes({ ok: false, message: (err as Error).message });
          }
        });
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary" disabled={pending || disabled}>{pending ? "Saving & testing…" : submit}</button>
        {res && <p role="status" className={`text-sm motion-safe:animate-[rise-in_180ms_ease-out] ${res.ok ? "text-emerald-700" : "text-red-700"}`}>{res.message}</p>}
      </div>
    </form>
  );
}

function Field({ name, label, hint, saved, secret, defaultValue, placeholder }: { name: string; label: string; hint?: ReactNode; saved?: string | null; secret?: boolean; defaultValue?: string; placeholder?: string }) {
  return (
    <label className="block text-sm">
      <span className="text-zinc-700">{label}</span>
      <input
        name={name}
        type={secret ? "password" : "text"}
        autoComplete="off"
        spellCheck={false}
        defaultValue={defaultValue}
        placeholder={saved ? `saved (${saved}): leave blank to keep` : placeholder}
        className="input mt-1 w-full font-mono text-xs"
      />
      {hint && <span className="mt-1 block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

function Status({ ok, label }: { ok: boolean | "partial"; label: string }) {
  const color = ok === true ? "bg-emerald-500" : ok === "partial" ? "bg-amber-500" : "bg-zinc-300";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-600">
      <span aria-hidden className={`h-2 w-2 rounded-full ${color}`} />
      {label}
    </span>
  );
}

function Card({ title, status, children, open }: { title: string; status: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="group card overflow-hidden" open={open}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 transition-colors duration-150 hover:bg-zinc-50">
        <span className="font-medium">{title}</span>
        <span className="flex items-center gap-3">
          {status}
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="text-zinc-400 transition-transform duration-200 group-open:rotate-180"><path d="M6 9l6 6 6-6" /></svg>
        </span>
      </summary>
      <div className="space-y-5 border-t border-zinc-100 px-5 py-4">{children}</div>
    </details>
  );
}

function Remove({ platform, label }: { platform: "etsy" | "amazon" | "wayfair" | "1stdibs" | "chairish"; label: string }) {
  const [pending, start] = useTransition();
  const [sure, setSure] = useState(false);
  return (
    <button
      type="button"
      className={`btn-ghost-sm ${sure ? "text-red-700" : ""}`}
      disabled={pending}
      onClick={() => (sure ? start(async () => void (await disconnectAction(platform))) : setSure(true))}
      onBlur={() => setSure(false)}
    >
      {pending ? "Removing…" : sure ? `Click again to remove ${label} keys` : `Remove ${label} keys`}
    </button>
  );
}

// ---------------- Etsy ----------------

function EtsySettings({ meta }: { meta: Record<string, unknown> }) {
  const [opts, setOpts] = useState<EtsyOptions | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cat, setCat] = useState<{ id: string; path: string }>({ id: String(meta.taxonomyId ?? ""), path: String(meta.taxonomyPath ?? "") });
  useEffect(() => {
    etsyOptionsAction().then((r) => (r.ok ? setOpts(r.options) : setErr(r.message)));
  }, []);
  if (err) return <p className="text-sm text-red-700">{err}</p>;
  if (!opts) return <p className="text-sm text-zinc-500">Loading your shipping and processing profiles from Etsy…</p>;
  const sel = "input mt-1 w-full";
  return (
    <ConnForm action={saveEtsySettingsAction} submit="Save listing settings">
      <label className="block text-sm">
        <span className="text-zinc-700">Category</span>
        <select name="taxonomyId" className={sel} value={cat.id} onChange={(e) => setCat({ id: e.target.value, path: opts.categories.find((c) => String(c.id) === e.target.value)?.path ?? "" })}>
          <option value="">Choose…</option>
          {opts.categories.map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
        </select>
        <input type="hidden" name="taxonomyPath" value={cat.path} />
      </label>
      <label className="block text-sm">
        <span className="text-zinc-700">Shipping profile</span>
        <select name="shippingProfileId" className={sel} defaultValue={String(meta.shippingProfileId ?? "")}>
          <option value="">Choose…</option>
          {opts.shipping.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
        {opts.shipping.length === 0 && <span className="mt-1 block text-xs text-amber-700">No shipping profiles in the shop yet. Create one in Etsy (Settings → Delivery), then reload.</span>}
      </label>
      <label className="block text-sm">
        <span className="text-zinc-700">Processing profile</span>
        <select name="readinessStateId" className={sel} defaultValue={String(meta.readinessStateId ?? "")}>
          <option value="">Choose…</option>
          {opts.readiness.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </label>
      <fieldset className="text-sm">
        <legend className="text-zinc-700">When the team presses Upload</legend>
        <label className="mt-1 flex items-center gap-2"><input type="radio" name="publish" value="draft" defaultChecked={meta.publish !== "active"} /> Create a draft (someone reviews and publishes in Etsy; recommended)</label>
        <label className="mt-1 flex items-center gap-2"><input type="radio" name="publish" value="active" defaultChecked={meta.publish === "active"} /> Publish live straight away (Etsy charges the $0.20 listing fee)</label>
      </fieldset>
    </ConnForm>
  );
}

function EtsyCard({ s, redirectUri, flash }: { s: ConnSummary; redirectUri: string; flash: string | null }) {
  const connected = Boolean(s.meta.shopId) && s.hasToken;
  const keys = Boolean(s.hints.keystring);
  const ready = connected && s.meta.shippingProfileId && s.meta.readinessStateId && s.meta.taxonomyId;
  const flashMsg: Record<string, [boolean, string]> = {
    connected: [true, `Connected to ${String(s.meta.shopName ?? "your shop")}.`],
    denied: [false, "Etsy sign-in was cancelled."],
    expired: [false, "The Etsy sign-in took too long. Try again."],
    failed: [false, "Etsy didn't accept the sign-in. Check the keystring, shared secret and callback URL."],
    nokeys: [false, "Save the Etsy keys first."],
    forbidden: [false, "Only admins can connect Etsy."],
  };
  return (
    <Card
      title="Etsy"
      open={Boolean(flash)}
      status={<Status ok={ready ? true : keys ? "partial" : false} label={ready ? `Ready · ${String(s.meta.shopName)}` : connected ? "Connected, settings needed" : keys ? "Keys saved, shop not connected" : "Not set up"} />}
    >
      {flash && flashMsg[flash] && <p className={`text-sm ${flashMsg[flash][0] ? "text-emerald-700" : "text-red-700"}`}>{flashMsg[flash][1]}</p>}
      <div>
        <h4 className="text-sm font-semibold">1. Etsy app keys</h4>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-zinc-600">
          <li>Open <a className="text-indigo-700 underline" href="https://www.etsy.com/developers/your-apps" target="_blank" rel="noreferrer">etsy.com/developers/your-apps</a> → <strong className="font-medium">Create a seller app</strong> (signed in as the shop owner; approved within minutes, for your own shop only).</li>
          <li>Add this <strong className="font-medium">Callback URL</strong>: <code className={code}>{redirectUri}</code></li>
          <li>Open <strong className="font-medium">See API key details</strong> and copy the <strong className="font-medium">Keystring</strong> and <strong className="font-medium">Shared secret</strong> here.</li>
        </ol>
        <div className="mt-3">
          <ConnForm action={saveEtsyKeysAction} submit="Save keys">
            <Field name="keystring" label="Keystring" saved={s.hints.keystring} secret />
            <Field name="sharedSecret" label="Shared secret" saved={s.hints.sharedSecret} secret />
          </ConnForm>
        </div>
      </div>
      <div>
        <h4 className="text-sm font-semibold">2. Connect the shop</h4>
        <p className="mt-1 text-sm text-zinc-600">Etsy asks the shop owner to approve the app. The app can then create listings; it can&apos;t see payments or messages.</p>
        <a href="/api/connect/etsy/start" className={`btn-secondary-sm mt-2 inline-flex ${keys ? "" : "pointer-events-none opacity-40"}`} aria-disabled={!keys}>
          {connected ? `Reconnect (${String(s.meta.shopName)})` : "Connect Etsy shop"}
        </a>
      </div>
      {connected && (
        <div>
          <h4 className="text-sm font-semibold">3. Listing settings</h4>
          <div className="mt-2"><EtsySettings meta={s.meta} /></div>
        </div>
      )}
      {s.source === "settings" && <Remove platform="etsy" label="Etsy" />}
    </Card>
  );
}

// ---------------- Amazon ----------------

function AmazonCard({ s }: { s: ConnSummary }) {
  const keys = Boolean(s.hints.clientId) && s.hasToken;
  return (
    <Card title="Amazon" status={<Status ok={keys && s.meta.sellerId ? (s.meta.gtinExempt ? true : "partial") : false} label={keys ? (s.meta.gtinExempt ? "Connected" : "Connected, GTIN exemption needed") : "Not set up"} />}>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-600">
        <li>Seller Central → <strong className="font-medium">Apps and Services → Develop Apps</strong> → add a private app with the <em>Product Listing</em> role.</li>
        <li>Open the app&apos;s <strong className="font-medium">LWA credentials</strong> (Client ID + Client secret) and press <strong className="font-medium">Authorize</strong> to get a refresh token for your own account.</li>
        <li>Seller ID: Settings → Account Info → <em>Merchant Token</em>.</li>
        <li>Rugs without a UPC need a <strong className="font-medium">GTIN exemption</strong> for the brand (Seller Central → Add a product → I don&apos;t have a product ID). Tick the box once Amazon approves it.</li>
      </ol>
      <ConnForm action={saveAmazonAction} submit="Save & test">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field name="clientId" label="LWA Client ID" saved={s.hints.clientId} secret />
          <Field name="clientSecret" label="LWA Client secret" saved={s.hints.clientSecret} secret />
          <Field name="refreshToken" label="Refresh token" saved={s.hasToken ? "saved" : null} secret />
          <Field name="sellerId" label="Seller ID (Merchant Token)" defaultValue={String(s.meta.sellerId ?? "")} />
          <Field name="productType" label="Product type" defaultValue={String(s.meta.productType ?? "RUG")} hint="Amazon's category code; the test checks it exists." />
          <Field name="brand" label="Brand" defaultValue={String(s.meta.brand ?? "Rug & Kilim")} hint="Must match the brand on the GTIN exemption." />
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="gtinExempt" defaultChecked={Boolean(s.meta.gtinExempt)} /> GTIN exemption approved for this brand</label>
      </ConnForm>
      {s.source === "settings" && <Remove platform="amazon" label="Amazon" />}
    </Card>
  );
}

// ---------------- Wayfair ----------------

function WayfairCard({ s }: { s: ConnSummary }) {
  const keys = Boolean(s.hints.clientId);
  return (
    <Card title="Wayfair" status={<Status ok={keys ? "partial" : false} label={keys ? `Keys saved (${String(s.meta.env ?? "sandbox")})` : "Not set up"} />}>
      <p className="text-sm text-zinc-600">
        Wayfair creates products through its Product Addition API, which Wayfair switches on per supplier. Save the keys now to test the connection;
        the Upload button for Wayfair turns on once product addition is enabled for your account.
      </p>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-600">
        <li>Partner Home → <strong className="font-medium">Developer → Application management</strong> → create an application (sandbox first).</li>
        <li>Ask Wayfair support for API access and product addition (Partner Home → Support → Inventory &amp; EDI).</li>
      </ol>
      <ConnForm action={saveWayfairAction} submit="Save & test">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field name="clientId" label="Client ID" saved={s.hints.clientId} secret />
          <Field name="clientSecret" label="Client secret" saved={s.hints.clientSecret} secret />
          <Field name="supplierId" label="Supplier ID" defaultValue={String(s.meta.supplierId ?? "")} />
          <label className="block text-sm">
            <span className="text-zinc-700">Environment</span>
            <select name="env" className="input mt-1 w-full" defaultValue={String(s.meta.env ?? "sandbox")}>
              <option value="sandbox">Sandbox (testing)</option>
              <option value="production">Production</option>
            </select>
          </label>
        </div>
      </ConnForm>
      {s.source === "settings" && <Remove platform="wayfair" label="Wayfair" />}
    </Card>
  );
}

// ---------------- 1stDibs / Chairish ----------------

export type FormMapInfo = { at: string; by: string; fields: number; url: string } | null;

function ManualCard({ platform, label, s, note, learned }: { platform: "1stdibs" | "chairish"; label: string; s: ConnSummary; note: string; learned: FormMapInfo }) {
  const url = String(s.meta.newListingUrl ?? "");
  const wrongSite = Boolean(url) && !new RegExp(`^https://([a-z0-9-]+\\.)*${platform === "1stdibs" ? "1stdibs" : "chairish"}\\.com/`, "i").test(url);
  const ready = Boolean(url) && !wrongSite;
  return (
    <Card title={label} open={wrongSite} status={<Status ok={ready ? true : "partial"} label={wrongSite ? "Wrong site saved" : ready ? (s.meta.autoSubmit ? "Extension · auto-publish" : "Extension · review before publish") : "Set the new-listing page"} />}>
      <p className="text-sm text-zinc-600">{note}</p>
      {wrongSite && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
          The saved page ({url}) isn&apos;t on {label}. Start a new listing on {platform === "1stdibs" ? "1stdibs.com" : "chairish.com"}, copy that tab&apos;s address, paste it below and save.
        </p>
      )}
      <ConnForm action={(f) => saveManualAction(platform, f)} submit="Save">
        <Field
          name="newListingUrl"
          label={`${label} "new listing" page`}
          defaultValue={String(s.meta.newListingUrl ?? "")}
          placeholder={`https://… (start a new listing in ${label} and copy the address)`}
          hint="The extension opens this page for every upload."
        />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="autoSubmit" defaultChecked={Boolean(s.meta.autoSubmit)} className="mt-1" />
          <span>
            Publish automatically
            <span className="block text-xs text-zinc-500">Off: the extension fills the form and attaches photos, the VA checks and presses Publish (recommended until a few listings came out right). On: it presses Publish itself when every field was found.</span>
          </span>
        </label>
        {platform === "1stdibs" && (
          <label className="block text-sm">
            <span className="text-zinc-700">Category by country (one per line: Country = category to search)</span>
            <textarea
              name="categoryMap"
              rows={8}
              defaultValue={formatCategoryMap((s.meta.categoryMap as Record<string, string> | undefined) ?? FIRSTDIBS_CATEGORY_BY_COUNTRY)}
              className="input mt-1 w-full font-mono text-xs"
              spellCheck={false}
            />
            <span className="mt-1 block text-xs text-zinc-500">Used in 1stDibs&apos; first &ldquo;Create Listing&rdquo; box. The extension types it, picks the matching rug category, keeps quantity 1 and &ldquo;An individual item&rdquo;, then presses Continue. Countries not listed are left for the VA.</span>
          </label>
        )}
        <Field name="submitText" label="Publish button text (optional)" defaultValue={String(s.meta.submitText ?? "")} placeholder="e.g. Submit for review" hint="Only if the extension can't find the button by itself." />
      </ConnForm>
      <p className="text-xs text-zinc-500">
        {learned
          ? `Form learned from ${label} by ${learned.by} on ${new Date(learned.at).toLocaleDateString()} (${learned.fields} fields).`
          : `Form not learned yet: open the ${label} new-listing page, then press "Learn this form" in the extension. That lets me pin every field exactly.`}
      </p>
    </Card>
  );
}

function ExtensionCard() {
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<ConnResult | null>(null);
  return (
    <Card title="Chrome extension (1stDibs and Chairish)" status={<Status ok="partial" label="Install per VA" />} open={false}>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-600">
        <li><a className="text-indigo-700 underline" href="/api/ext/download">Download the extension</a> and unzip it.</li>
        <li>In Chrome open <code className={code}>chrome://extensions</code>, switch on <strong className="font-medium">Developer mode</strong>, press <strong className="font-medium">Load unpacked</strong> and pick the unzipped <code className={code}>rk-listing-uploader</code> folder.</li>
        <li>Press <strong className="font-medium">Create pairing code</strong> below (signed in as the VA who will use that Chrome), paste it into the extension, press Pair.</li>
        <li>Stay signed in to 1stDibs and Chairish in that Chrome. In the extension press <strong className="font-medium">Run queue</strong>, or tick &ldquo;Check every minute&rdquo;.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" disabled={pending} onClick={() => start(async () => { const r = await createExtTokenAction(); if (r.ok) { setToken(r.token); setCopied(false); } else setMsg(r); })}>
          {pending ? "Creating…" : "Create pairing code"}
        </button>
        {token && (
          <>
            <code className="max-w-xs truncate rounded bg-zinc-100 px-2 py-1 font-mono text-xs" title="Pairing code">{token.slice(0, 18)}…</code>
            <button type="button" className="btn-secondary-sm" onClick={async () => { await navigator.clipboard.writeText(token); setCopied(true); }}>{copied ? "✓ Copied" : "Copy code"}</button>
            <span className="text-xs text-zinc-500">Treat it like a password: it lets that browser upload as you.</span>
          </>
        )}
      </div>
      <div>
        <button type="button" className="btn-ghost-sm text-red-700" onClick={() => start(async () => setMsg(await revokeExtTokensAction()))}>Disconnect all paired extensions</button>
        {msg && <p role="status" className={`mt-1 text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.message}</p>}
      </div>
    </Card>
  );
}

export function Connections({ etsy, amazon, wayfair, firstdibs, chairish, redirectUri, flash, learned }: {
  etsy: ConnSummary;
  amazon: ConnSummary;
  wayfair: ConnSummary;
  firstdibs: ConnSummary;
  chairish: ConnSummary;
  redirectUri: string;
  flash: string | null;
  learned: { "1stdibs": FormMapInfo; chairish: FormMapInfo };
}) {
  return (
    <div className="space-y-3">
      <EtsyCard s={etsy} redirectUri={redirectUri} flash={flash} />
      <AmazonCard s={amazon} />
      <WayfairCard s={wayfair} />
      <div id="extension"><ExtensionCard /></div>
      <ManualCard platform="1stdibs" label="1stDibs" s={firstdibs} learned={learned["1stdibs"]} note="1stDibs has no listing API for sellers, so the Chrome extension fills the 1stDibs form in a signed-in browser." />
      <ManualCard platform="chairish" label="Chairish" s={chairish} learned={learned.chairish} note="Chairish has no listing API, so the Chrome extension fills the Chairish form in a signed-in browser (Prop 65: I don't know; shipping: arrange my own, free shipping)." />
    </div>
  );
}
