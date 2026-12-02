"use client";

import { useState, useTransition } from "react";
import { saveBridgeAction, type ActionResult } from "@/app/actions";

function randomToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** One click: fetch the bridge script and put it on the clipboard. */
export function CopyScriptButton() {
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  return (
    <button
      type="button"
      className="btn-secondary-sm ml-1 align-middle"
      onClick={async () => {
        try {
          const res = await fetch("/api/bridge-script");
          if (!res.ok) throw new Error();
          await navigator.clipboard.writeText(await res.text());
          setState("copied");
        } catch {
          setState("error");
        }
        setTimeout(() => setState("idle"), 1600);
      }}
    >
      {state === "copied" ? "✓ Script copied" : state === "error" ? "Copy failed" : "Copy script"}
    </button>
  );
}

/** Paste the Apps Script URL + token; the server tests them against Google before saving. */
export function BridgeForm() {
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setResult(null);
        const fd = new FormData();
        fd.set("url", url);
        fd.set("token", token);
        start(async () => setResult(await saveBridgeAction(null, fd)));
      }}
    >
      <label className="block text-sm">
        <span className="text-zinc-700">Token</span>
        <span className="mt-1 flex gap-2">
          <input
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="input flex-1 font-mono text-xs"
            placeholder="the same text you put in TOKEN in the script"
            autoComplete="off"
            spellCheck={false}
            required
          />
          <button type="button" className="btn-secondary-sm" onClick={() => { setToken(randomToken()); setCopied(false); }}>
            Generate
          </button>
          <button
            type="button"
            className="btn-secondary-sm min-w-16"
            disabled={!token}
            onClick={async () => { await navigator.clipboard.writeText(token); setCopied(true); setTimeout(() => setCopied(false), 1400); }}
          >
            {copied ? "✓ Copied" : "Copy"}
          </button>
        </span>
        <span className="mt-1 block text-xs text-zinc-500">Press Generate, copy it, and paste it into the script in place of PASTE_TOKEN_HERE.</span>
      </label>
      <label className="block text-sm">
        <span className="text-zinc-700">Web app URL</span>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          type="url"
          className="input mt-1 w-full font-mono text-xs"
          placeholder="https://script.google.com/macros/s/…/exec"
          required
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending || !url || !token} className="btn-primary">{pending ? "Testing with Google…" : "Test & save"}</button>
        {result && (
          <p role="status" className={`text-sm motion-safe:animate-[rise-in_180ms_ease-out] ${result.ok ? "text-emerald-700" : "text-red-700"}`}>{result.message}</p>
        )}
      </div>
    </form>
  );
}
