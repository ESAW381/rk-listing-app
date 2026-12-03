// R&K Listing Uploader: fills a 1stDibs / Chairish new-listing form from the app's listing pack.
// Injected on demand by background.js. Finds fields by (1) exact selectors learned from the real form and saved
// in the app, then (2) the field's visible label, then (3) name / id / placeholder. Photos are attached once.
(() => {
  if (window.__RKFiller) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || "").replace(/\s+/g, " ").replace(/[*:]/g, "").trim().toLowerCase();
  const visible = (el) => !!el && (el.offsetParent !== null || el.getClientRects().length > 0 || el.type === "file");

  // Label words per listing field. First match wins; more specific words first.
  const LABELS = {
    "1stdibs": {
      title: ["title", "item title", "listing title"],
      description: ["description", "item description"],
      price: ["price", "list price", "retail price", "asking price"],
      width: ["width"],
      length: ["depth", "length"],
      origin: ["place of origin", "country of origin", "origin"],
      period: ["period", "date of manufacture", "creation date", "date"],
      materials: ["materials and techniques", "materials", "material"],
      color: ["color", "colour"],
      mainCategory: ["category"],
      sku: ["reference number", "dealer reference", "inventory number", "sku", "item number"],
    },
    chairish: {
      title: ["title of your listing", "title"],
      category: ["category"],
      description: ["description"],
      brand: ["brand", "maker", "designer"],
      style: ["style"],
      materials: ["materials", "material"],
      dominantColor: ["dominant color", "color"],
      accentColors: ["accent colors", "accent color"],
      width: ["width"],
      depth: ["depth", "length"],
      height: ["height"],
      period: ["period made", "period"],
      year: ["year made", "year"],
      condition: ["condition details", "condition notes", "condition"],
      price: ["asking price", "price"],
      sku: ["sku", "inventory number"],
    },
  };
  const NUMERIC = new Set(["price", "width", "length", "depth", "height", "year"]);

  // ---------- finding fields ----------

  function labelTextFor(el) {
    const parts = [];
    if (el.id) document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`).forEach((l) => parts.push(l.textContent));
    const wrap = el.closest("label");
    if (wrap) parts.push(wrap.textContent);
    if (el.getAttribute("aria-label")) parts.push(el.getAttribute("aria-label"));
    const by = el.getAttribute("aria-labelledby");
    if (by) by.split(/\s+/).forEach((id) => parts.push(document.getElementById(id)?.textContent || ""));
    // nearest heading-like text above the field inside its wrapper (React forms often have no <label for>)
    let node = el;
    for (let i = 0; i < 4 && node && !parts.length; i++) {
      node = node.parentElement;
      if (!node) break;
      const cand = Array.from(node.querySelectorAll("label, legend, h3, h4, h5, span, div, p")).find(
        (n) => n !== el && !n.contains(el) && n.children.length === 0 && norm(n.textContent).length > 0 && norm(n.textContent).length < 40 &&
          (n.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
      );
      if (cand) parts.push(cand.textContent);
    }
    return norm(parts.join(" "));
  }

  function controls() {
    return Array.from(document.querySelectorAll("input, textarea, select, [contenteditable='true'], [role='combobox']")).filter(
      (el) => !["hidden", "submit", "button", "file", "image", "reset"].includes(el.type) && !el.disabled && visible(el),
    );
  }

  /** Field for a listing key: learned selector, then label words, then name/id/placeholder. */
  function findField(platform, key, selectors) {
    if (selectors && selectors[key]) {
      const el = document.querySelector(selectors[key]);
      if (el) return el;
    }
    const words = (LABELS[platform] || {})[key];
    if (!words) return null;
    const all = controls();
    const labelled = all.map((el) => ({ el, label: labelTextFor(el) }));
    for (const w of words) {
      const exact = labelled.find((x) => x.label === w || x.label.startsWith(w + " ") || x.label.startsWith(w + "("));
      if (exact) return exact.el;
    }
    for (const w of words) {
      const loose = labelled.find((x) => x.label.includes(w));
      if (loose) return loose.el;
    }
    for (const w of words) {
      const token = w.replace(/\s+/g, "");
      const attr = all.find((el) => [el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("data-testid")].some((a) => a && norm(a).replace(/[\s_-]+/g, "").includes(token)));
      if (attr) return attr;
    }
    return null;
  }

  // ---------- setting values (React/Vue aware) ----------

  function setNative(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function chooseOption(value) {
    await sleep(500);
    const want = norm(value);
    const opts = Array.from(document.querySelectorAll("[role='option'], [role='listbox'] li, .autocomplete li, ul[class*='menu' i] li")).filter(visible);
    const opt = opts.find((o) => norm(o.textContent) === want) || opts.find((o) => norm(o.textContent).includes(want)) || opts.find((o) => want.includes(norm(o.textContent)) && norm(o.textContent).length > 2);
    if (opt) {
      opt.scrollIntoView?.({ block: "center" });
      opt.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      opt.click();
      return true;
    }
    return false;
  }

  async function setField(el, value, numeric) {
    let v = String(value ?? "").trim();
    if (!v) return false;
    if (numeric) v = (v.match(/[\d.,]+/) || [""])[0].replace(/,/g, "");
    el.scrollIntoView?.({ block: "center" });
    el.focus();
    if (el.tagName === "SELECT") {
      const want = norm(v);
      const o = Array.from(el.options).find((x) => norm(x.text) === want || norm(x.value) === want) || Array.from(el.options).find((x) => norm(x.text).includes(want) || (want.includes(norm(x.text)) && norm(x.text).length > 2));
      if (!o) return false;
      el.value = o.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
    if (el.isContentEditable) {
      el.textContent = v;
      el.dispatchEvent(new InputEvent("input", { bubbles: true }));
      return true;
    }
    setNative(el, v);
    // autocomplete inputs (category, color, material) want an option picked from their list
    if (el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") || el.getAttribute("list")) {
      if (!(await chooseOption(v.split(",")[0]))) return "typed";
    }
    el.dispatchEvent(new Event("blur", { bubbles: true }));
    return true;
  }

  function clickByText(selector, re) {
    const el = Array.from(document.querySelectorAll(selector)).find((n) => visible(n) && re.test(norm(n.textContent)));
    if (el) {
      el.scrollIntoView?.({ block: "center" });
      el.click();
    }
    return !!el;
  }

  // ---------- photos ----------

  async function attachPhotos(photos) {
    const input =
      Array.from(document.querySelectorAll("input[type='file']")).find((i) => /image/.test(i.accept || "") && i.multiple) ||
      Array.from(document.querySelectorAll("input[type='file']")).find((i) => /image/.test(i.accept || "")) ||
      document.querySelector("input[type='file']");
    if (!input) return { ok: false, message: "No photo upload field found." };
    const files = [];
    for (const p of photos) {
      const r = await chrome.runtime.sendMessage({ type: "RK_PHOTO", url: p.url });
      if (!r?.ok) return { ok: false, message: r?.message || "Photo download failed." };
      const bin = atob(r.b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      files.push(new File([bytes], p.name, { type: r.type }));
    }
    // one assignment for multi-file inputs; one file at a time otherwise (keeps the order, never twice)
    const batches = input.multiple ? [files] : files.map((f) => [f]);
    for (const b of batches) {
      const dt = new DataTransfer();
      b.forEach((f) => dt.items.add(f));
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(input.multiple ? 1500 : 1200);
    }
    return { ok: true, count: files.length };
  }

  // ---------- platform extras ----------

  async function chairishExtras() {
    // business rules carried over from the team's Chairish extension
    clickByText("label, [role='radio'], button", /^i don.?t know$/); // Prop 65
    await sleep(300);
    clickByText("label, [role='radio'], button", /arrange my own shipping/);
    await sleep(600);
    clickByText("label, [role='radio'], button", /i will offer free shipping/);
  }

  async function firstdibsExtras(listing) {
    if (listing.priceOnRequest) {
      const box = Array.from(document.querySelectorAll("input[type='checkbox']")).find((c) => /price (upon|on) request|por/.test(labelTextFor(c)));
      if (box && !box.checked) box.click();
    }
  }

  // ---------- banner ----------

  function banner(html, actions) {
    document.getElementById("__rk_banner")?.remove();
    const b = document.createElement("div");
    b.id = "__rk_banner";
    b.style.cssText =
      "position:fixed;top:16px;right:16px;z-index:2147483647;max-width:380px;background:#fff;color:#18181b;border:1px solid #c7d2fe;border-left:4px solid #4338ca;border-radius:10px;padding:12px 14px;font:13px/1.45 -apple-system,Segoe UI,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.15)";
    b.innerHTML = `<div style="font-weight:600;margin-bottom:4px">R&amp;K Uploader</div><div>${html}</div>`;
    if (actions?.length) {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:6px;margin-top:10px;flex-wrap:wrap";
      for (const a of actions) {
        const btn = document.createElement("button");
        btn.textContent = a.label;
        btn.style.cssText = `border:0;border-radius:6px;padding:6px 10px;font:600 12px sans-serif;cursor:pointer;${a.primary ? "background:#4338ca;color:#fff" : "background:#f4f4f5;color:#27272a"}`;
        btn.onclick = a.onClick;
        row.appendChild(btn);
      }
      b.appendChild(row);
    }
    document.body.appendChild(b);
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // ---------- main ----------

  async function fillListing({ job, listing, settings }) {
    const platform = job.platform;
    const filled = [];
    const missing = [];
    const typedOnly = [];
    banner(`Filling SKU <b>${esc(job.sku)}</b> for ${esc(job.label)}…`);
    await sleep(800);
    for (const f of listing.fields) {
      if (!(LABELS[platform] || {})[f.key] && !(settings.selectors || {})[f.key]) continue; // not a form field (e.g. notes)
      if (!String(f.value || "").trim()) continue;
      if (f.key === "price" && listing.priceOnRequest) continue;
      const el = findField(platform, f.key, settings.selectors);
      if (!el) {
        missing.push(f.label);
        continue;
      }
      const r = await setField(el, f.value, NUMERIC.has(f.key));
      if (r === true) filled.push(f.label);
      else if (r === "typed") typedOnly.push(f.label);
      else missing.push(f.label);
      await sleep(120);
    }
    if (platform === "chairish") await chairishExtras();
    if (platform === "1stdibs") await firstdibsExtras(listing);

    const ph = await attachPhotos(listing.photos);
    if (!ph.ok) missing.push(`Photos (${ph.message})`);

    const summary = `${filled.length} fields filled${ph.ok ? `, ${ph.count} photos attached` : ""}.` +
      (typedOnly.length ? ` Pick from the list: ${typedOnly.join(", ")}.` : "") +
      (missing.length ? ` Fill by hand: ${missing.join(", ")}.` : "");

    if (settings.autoSubmit && !missing.length && !typedOnly.length) {
      await sleep(ph.ok ? 4000 : 500); // let photo uploads finish
      const before = location.href;
      const re = settings.submitText ? new RegExp(`^${settings.submitText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") : /^(publish|submit|submit for review|list item|list it|save and publish)$/;
      if (!clickByText("button, [role='button'], input[type='submit']", re)) return { status: "filled", message: `${summary} Couldn't find the Publish button.` };
      for (let i = 0; i < 30; i++) {
        await sleep(1000);
        if (location.href !== before) return { status: "published", url: location.href, message: summary };
        if (document.querySelector("[role='alert'], .error, [class*='error' i]:not(:empty)")) break;
      }
      return { status: "filled", message: `${summary} Publish was pressed but the page didn't confirm it; check it.` };
    }

    banner(
      `SKU <b>${esc(job.sku)}</b>: ${esc(summary)}<br><br>Check everything, press the site's own <b>Publish</b>, then tell the app. The next listing is opening in another tab.`,
      [
        { label: "I published it", primary: true, onClick: () => chrome.runtime.sendMessage({ type: "RK_DECISION", decision: "published", continue: true }).then(() => banner("Recorded as published. You can close this tab.")) },
        { label: "Skip this one", onClick: () => chrome.runtime.sendMessage({ type: "RK_DECISION", decision: "skip", note: "Skipped after review", continue: true }).then(() => banner("Skipped.")) },
      ],
    );
    return { status: "filled", message: summary };
  }

  /** "Learn this form": describe every field (never its value) so exact selectors can be set in the app. */
  function learnForm() {
    const fields = Array.from(document.querySelectorAll("input, textarea, select, [contenteditable='true'], [role='combobox']"))
      .filter((el) => el.type !== "hidden" && (visible(el) || el.type === "file"))
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        type: el.type || null,
        name: el.name || null,
        id: el.id || null,
        label: labelTextFor(el).slice(0, 120),
        placeholder: el.getAttribute("placeholder"),
        role: el.getAttribute("role"),
        testid: el.getAttribute("data-testid"),
        required: !!el.required,
        multiple: !!el.multiple,
        accept: el.accept || null,
        options: el.tagName === "SELECT" ? Array.from(el.options).slice(0, 40).map((o) => o.text.trim()) : undefined,
      }));
    const buttons = Array.from(document.querySelectorAll("button, [role='button'], input[type='submit']"))
      .filter(visible)
      .map((b) => norm(b.textContent || b.value).slice(0, 60))
      .filter(Boolean);
    return { fields, buttons: [...new Set(buttons)] };
  }

  function confirmBanner(job) {
    banner(`Did SKU <b>${esc(job.sku)}</b> publish on ${esc(job.label)}?`, [
      { label: "Yes, it's live", primary: true, onClick: () => chrome.runtime.sendMessage({ type: "RK_DECISION", decision: "published", continue: true }).then(() => banner("Recorded as published. You can close this tab.")) },
      { label: "No, skip it", onClick: () => chrome.runtime.sendMessage({ type: "RK_DECISION", decision: "skip", note: "Not published", continue: true }).then(() => banner("Skipped.")) },
    ]);
  }

  window.__RKFiller = { fillListing, learnForm, findField, labelTextFor, confirmBanner };

  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _s, reply) => {
      if (msg.type === "RK_FILL") {
        fillListing(msg).then(reply, (e) => reply({ status: "error", message: e.message }));
        return true;
      }
      if (msg.type === "RK_CONFIRM") {
        confirmBanner(msg.job);
        reply({ ok: true });
        return false;
      }
      if (msg.type === "RK_LEARN") {
        reply(learnForm());
        return false;
      }
    });
  }
})();
