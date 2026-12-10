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
      creationDate: ["date of manufacture", "creation date"],
      period: ["period"],
      materials: ["materials and techniques", "materials", "material"],
      unit: ["measurement units"],
      shape: ["measurement type"],
      weight: ["weight"],
      newOrUsed: ["new or pre-owned", "is this a new or pre-owned item"],
      condition: ["item condition"],
      wear: ["wear"],
      conditionDetails: ["provide more details about the condition", "condition details"],
      productionType: ["production type"],
      leadTime: ["production lead time"],
      discount: ["discount (off list price)", "discount"],
      handlingTime: ["handling time"],
      techniques: ["techniques"],
      sku: ["rug & kilim's reference", "reference number", "dealer reference", "inventory number", "sku", "item number"],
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
  // Exact fields on Chairish's form, from "Learn this form" on the real page. Selectors saved in the app still win.
  const DEFAULT_SELECTORS = {
    "1stdibs": {
      title: "input[name='title']", description: "textarea[name='description']", creationDate: "input[name='creationDate']",
      period: "input[name='periods']", materials: "input[name='materials']", length: "input[name='measurements.length']",
      width: "input[name='measurements.width']", unit: "input[name='measurements.unit']", shape: "input[name='measurements.shape']",
      weight: "input[name='estimatedWeights']", condition: "input[name='condition.state']", wear: "input[name='wear']",
      conditionDetails: "textarea[name='condition.description']", origin: "input[name='origins']", techniques: "input[name='techniques']",
      price: "input[name='skus.0.listPrice.amount']", discount: "input[name='skus.0.netPrice.amount-percent-dropdown']",
      handlingTime: "input[name='handlingTime']", sku: "input[name='skus.0.dealerReference']",
    },
    chairish: {
      title: "#id_title", category: "#id_categories", description: "#id_description", brand: "#id_brands", style: "#id_styles",
      materials: "#id_materials", dominantColor: "#id_primary_color_code", accentColors: "#id_colors", width: "#id_dimension_width",
      depth: "#id_dimension_depth", height: "#id_dimension_height", period: "#id_period_made", year: "#id_year_made",
      condition: "#id_condition_notes", price: "#id_price", sku: "#id_sku",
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
    for (const sel of [selectors?.[key], DEFAULT_SELECTORS[platform]?.[key]]) {
      if (!sel) continue;
      const el = document.querySelector(sel);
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
      const o = Array.from(el.options).find((x) => norm(x.text) === want || norm(x.value) === want) || Array.from(el.options).find((x) => norm(x.text).includes(want) || (want.includes(norm(x.text)) && norm(x.text).length > 2)) || periodOption(el.options, v);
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
    const typeahead = /select from list|start typing|please select|type to search|search for|^select\b/i.test(el.getAttribute("placeholder") || "");
    if (el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") || el.getAttribute("list") || typeahead) {
      if (!(await chooseOption(v.split(",")[0]))) {
        if (typeahead) setNative(el, ""); // typed text alone isn't a value here; don't leave it looking filled
        return "typed";
      }
    }
    el.dispatchEvent(new Event("blur", { bubbles: true }));
    return true;
  }

  /** "1950s" → an option like "1950-1959", "1950s", "Mid-20th Century" or "20th Century". */
  function periodOption(options, v) {
    const m = String(v).match(/(\d{4})/);
    if (!m) return null;
    const year = Number(m[1]);
    const list = Array.from(options);
    const byRange = list.find((o) => {
      const r = o.text.match(/(\d{4})\s*[-–]\s*(\d{4})/);
      return r && Number(r[1]) <= year && year <= Number(r[2]);
    });
    if (byRange) return byRange;
    const dec = list.find((o) => new RegExp(`\\b${Math.floor(year / 10) * 10}s\\b`).test(o.text));
    if (dec) return dec;
    // centuries: a year's century is (year / 100) + 1 here, as Chairish counts 1850 as "Mid 19th Century"
    const c = Math.floor(year / 100) + 1;
    const ord = c % 10 === 1 && c !== 11 ? `${c}st` : c % 10 === 2 && c !== 12 ? `${c}nd` : c % 10 === 3 && c !== 13 ? `${c}rd` : `${c}th`;
    const part = year % 100 < 34 ? "early" : year % 100 < 67 ? "mid" : "late";
    return (
      list.find((o) => new RegExp(`^${part}[- ]${ord} century`, "i").test(o.text.trim())) ||
      list.find((o) => new RegExp(`^${ord} century`, "i").test(o.text.trim())) ||
      // very old pieces: an "…and earlier" / "pre-1800" style option
      list.find((o) => /earlier|^pre[- ]?\d|^before/i.test(o.text.trim()) && Number((o.text.match(/(\d{4})/) || [0, 9999])[1]) >= year) ||
      null
    );
  }

  // ---------- pick-from-list fields (Chairish's category / brand / styles / materials / colors) ----------

  const canon = (s) => norm(s).replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  const choiceGroup = (el) => el.closest(".js-form-group, .form-group, [role='group']") || el.parentElement;
  const choiceBox = (item) => item.querySelector(":scope > .js-menu-choice-content input[type='checkbox']");
  function ownText(item) {
    const t = item.querySelector(":scope > .js-menu-choice-content .js-menu-choice-text");
    return canon((t || item).textContent);
  }
  function choiceItems(group, el) {
    // Chairish lists every choice in a tree (leaves have a checkbox); typed searches show suggestions
    const tree = Array.from(group.querySelectorAll(".js-menu-choice")).filter((li) => choiceBox(li));
    const opts = Array.from(group.querySelectorAll("[role='option'], .js-menu-suggestion-list li"));
    // 1stDibs' dropdowns (downshift) may render their list elsewhere: follow aria-controls / aria-owns
    if (el && !opts.length) {
      const id = el.getAttribute("aria-controls") || el.closest("[role='combobox']")?.getAttribute("aria-owns") || el.getAttribute("aria-owns");
      const menu = id && document.getElementById(id);
      if (menu) opts.push(...menu.querySelectorAll("[role='option']"));
      else opts.push(...Array.from(document.querySelectorAll("[role='listbox'] [role='option']")).filter(visible));
    }
    return [...tree, ...opts];
  }
  const chosen = (group) => Array.from(group.querySelectorAll(".js-pill-container > *, [class*='pill' i]:not([class*='container' i]), [class*='chip' i]")).map((p) => canon(p.textContent));

  async function clickChoice(item) {
    const cb = choiceBox(item);
    if (cb && cb.checked) return true;
    const target = item.querySelector(":scope > .js-menu-choice-content label") || cb || item;
    target.scrollIntoView?.({ block: "nearest" });
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    target.click();
    await sleep(250);
    if (cb && !cb.checked) {
      cb.click();
      await sleep(250);
    }
    return cb ? cb.checked : true;
  }

  async function typeSlowly(el, text) {
    el.focus();
    setNative(el, "");
    let v = "";
    for (const ch of text) {
      v += ch;
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: ch }));
      setNative(el, v);
      el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: ch }));
      await sleep(60);
    }
  }

  const matches = (it, c, fuzzy) => {
    const t = ownText(it);
    return t === canon(c) || (fuzzy && t.startsWith(canon(c)));
  };

  /** A weight-range option ("Less than 40 lbs (18 kilos)", "40 - 150 lbs …", "More than 300 lbs") containing lbs. */
  function weightOption(items, lbs) {
    for (const it of items) {
      const t = it.textContent.toLowerCase().replace(/,/g, "");
      let m;
      if ((m = t.match(/(?:less than|under|up to|below)\s*(\d+)/)) && lbs < Number(m[1])) return it;
      if ((m = t.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/)) && lbs >= Number(m[1]) && lbs <= Number(m[2])) return it;
      if ((m = t.match(/(?:more than|over|greater than|above)\s*(\d+)|(\d+)\s*\+/)) && lbs >= Number(m[1] || m[2])) return it;
    }
    return null;
  }

  /** Picks up to pick.max values; each value is a list of candidates, first one found on the page wins. */
  async function pickChoices(el, pick) {
    const group = choiceGroup(el);
    for (let i = 0; i < 20 && el.disabled; i++) await sleep(250); // unlocks once a category is chosen
    if (el.disabled) return { picked: [], missed: pick.options.map((o) => o[0]), locked: true };
    el.scrollIntoView?.({ block: "center" });
    el.focus();
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.click();
    await sleep(200);
    if (!choiceItems(group, el).length) {
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })); // dropdowns that open by keyboard
      await sleep(250);
    }
    if (pick.weightLbs !== undefined) {
      const it = weightOption(choiceItems(group, el), pick.weightLbs);
      const ok = it ? await clickChoice(it) : false;
      el.blur();
      return ok ? { picked: [it.textContent.trim()], missed: [] } : { picked: [], missed: [`about ${pick.weightLbs} lbs`] };
    }
    const picked = [];
    const missed = [];
    for (const cands of pick.options) {
      if (picked.length >= pick.max) break;
      const already = cands.find((c) => chosen(group).includes(canon(c)));
      if (already) {
        picked.push(already);
        continue;
      }
      let done = null;
      for (const c of cands) {
        const item = choiceItems(group, el).find((it) => matches(it, c, pick.fuzzy));
        if (item && (await clickChoice(item))) {
          done = c;
          break;
        }
      }
      // typing to search is slow; only needed when the full list isn't on the page (e.g. brands come from a server search)
      const fullList = !pick.search && group.querySelector(".js-menu-choice");
      if (!done && !fullList) {
        for (const c of cands) {
          await typeSlowly(el, c);
          for (let i = 0; i < 12 && !done; i++) {
            await sleep(250);
            const item = choiceItems(group, el).find((it) => visible(it) && matches(it, c, pick.fuzzy));
            if (item && (await clickChoice(item))) done = c;
          }
          if (done) break;
        }
      }
      // leftover search text (a single-choice dropdown may show the picked value in the box: keep that)
      // (one picked into a pill/chip shouldn't stay typed in the box too)
      const shownInBox = done && canon(el.value) === canon(done) && !chosen(group).includes(canon(done));
      if (el.value && !shownInBox) setNative(el, "");
      if (done) picked.push(done);
      else missed.push(cands[0]);
    }
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    el.blur();
    return { picked, missed };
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

  /** Tick a radio by its id on Chairish's form, else by its label text. True when it ends up ticked. */
  async function tick(id, re) {
    const el = document.getElementById(id) || controls().find((c) => c.type === "radio" && re.test(labelTextFor(c)));
    if (el) {
      if (!el.checked) {
        el.scrollIntoView?.({ block: "center" });
        el.click();
        await sleep(300);
      }
      if (el.checked) return true;
    }
    return clickByText("label, [role='radio'], button", re);
  }

  /** Pick an option like "10%" in a percentage dropdown (Reserve Discount, Trade Discount). */
  function pickPct(id, labelRe, pct) {
    const el = document.getElementById(id) || controls().find((c) => c.tagName === "SELECT" && labelRe.test(labelTextFor(c)));
    if (!el || el.tagName !== "SELECT") return false;
    const o = Array.from(el.options).find((x) => x.text.replace(/\s/g, "") === `${pct}%` || Number(x.value) === pct || x.value === `${pct}%`);
    if (!o) return false;
    if (el.value !== o.value) {
      el.value = o.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return true;
  }

  async function chairishExtras(listing, filled, missing) {
    const c = listing.chairish || { reservePct: 10, tradePct: 20, fitsInBox: true };
    const step = async (ok, label) => (ok ? filled : missing).push(label);
    // condition: vintage/antique rugs (years in Circa, or Antique/Vintage in the title) vs new ones
    if (typeof c.used === "boolean") {
      await step(await tick("", c.used ? /^vintage\s*\/\s*antique/ : /^not used/), c.used ? "Type: Vintage / Antique / Used" : "Type: Not Used");
      if (c.used) {
        await sleep(300); // the condition questions appear after the type
        await step(await tick("", /^original condition unaltered/), "Original condition unaltered");
        await step(await tick("", /^some imperfections/), "Some imperfections");
      }
    }
    await step(await tick("id_requires_prop_65_warning_2", /^i don.?t know/), "Prop 65: I don't know");
    await step(await tick("id_should_chairish_handle_shipping_1", /arrange my own shipping/), "Shipping: arrange my own");
    await sleep(500); // the size and charge questions appear after the shipping choice
    await step(
      c.fitsInBox ? await tick("id_does_fit_in_box_0", /^fits into a box/) : await tick("id_does_fit_in_box_1", /^too big to fit into a box/),
      c.fitsInBox ? "Size: fits into a box" : "Size: too big to fit into a box",
    );
    await sleep(300);
    await step(await tick("", /^i will offer free shipping/), "Free shipping");
    // discounts last: Chairish works them out from the asking price
    await step(pickPct("id_reserve_price_pct_off_select", /reserve/, c.reservePct), `Reserve discount ${c.reservePct}%`);
    await step(pickPct("id_trade_discount_percent_select", /trade|net/, c.tradePct), `Trade discount ${c.tradePct}%`);
  }

  async function firstdibsExtras(listing, filled, missing) {
    // Packing: "Are you able to pack the item yourself?" Yes
    const yes = document.getElementById("packingQuestionnaire-seller");
    if (yes) ((await tick("packingQuestionnaire-seller", /^yes$/)) ? filled : missing).push("Pack it yourself: Yes");
    if (listing.priceOnRequest) {
      const box = Array.from(document.querySelectorAll("input[type='checkbox']")).find((c) => /price (upon|on) request|por/.test(labelTextFor(c)));
      if (box && !box.checked) box.click();
    }
  }

  // ---------- 1stDibs "Create Listing" box ----------

  // "Europe" → European, "Africa" → African, "North America" → North American, "Turkey"/"Turkish" → Turkish
  function categoryQueries(term) {
    const t = String(term || "").trim();
    if (/^turk/i.test(t)) return ["Turkish", "Turkey"];
    const out = [];
    if (/e$/i.test(t)) out.push(t + "an");
    else if (/a$/i.test(t)) out.push(t + "n");
    out.push(t);
    return [...new Set(out)];
  }

  async function pickCategory(input, term) {
    for (const q of categoryQueries(term)) {
      setNative(input, "");
      await sleep(150);
      input.focus();
      setNative(input, q);
      input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: q.slice(-1) }));
      const want = q.toLowerCase();
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        const opts = Array.from(document.querySelectorAll("[role='option'], [role='listbox'] *, li, button, a, [class*='option' i], [class*='result' i], [class*='suggest' i]"))
          .filter((o) => o !== input && visible(o) && o.textContent.length < 140 && !o.querySelector("input"))
          .filter((o) => { const t = norm(o.textContent); return t.includes(want) && /rug|carpet/.test(t); });
        if (opts.length) {
          // the most specific match: shortest text, e.g. "European Rugs" over a long breadcrumb
          const o = opts.sort((a, b) => a.textContent.length - b.textContent.length)[0];
          o.scrollIntoView?.({ block: "center" });
          o.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          o.click();
          await sleep(400);
          return norm(o.textContent);
        }
      }
    }
    return null;
  }

  function controlByLabel(re) {
    return controls().find((el) => re.test(labelTextFor(el))) || null;
  }

  /** Step 1 of a 1stDibs listing. Never publishes anything: Continue only opens the full form. */
  async function firstdibsCreateStep(listing) {
    const search = Array.from(document.querySelectorAll("input")).find((i) => visible(i) && /search category/i.test(i.getAttribute("placeholder") || ""));
    if (!search) return { status: "no_create" };
    const notes = [];
    let picked = null;
    if (listing.category) {
      picked = await pickCategory(search, listing.category);
      if (!picked) notes.push(`Category (${listing.country} → ${listing.category}: no matching rug category found)`);
    } else notes.push(`Category (no rule for ${listing.country})`);

    const unlimited = Array.from(document.querySelectorAll("input[type='checkbox']")).find((c) => /unlimited quantity/.test(labelTextFor(c)));
    if (unlimited && unlimited.checked) unlimited.click();
    const qty = controlByLabel(/quantity available/);
    if (qty && qty.value !== String(listing.quantity || 1)) setNative(qty, String(listing.quantity || 1));

    // "Sell as": keep / choose "An individual item"
    const sellSelect = controlByLabel(/sell as/);
    if (sellSelect && sellSelect.tagName === "SELECT") await setField(sellSelect, "An individual item");
    else {
      const shown = Array.from(document.querySelectorAll("button, [role='button'], [role='combobox'], div, span")).find((n) => visible(n) && n.children.length <= 2 && /^an? (individual item|set|lot)/.test(norm(n.textContent)));
      if (shown && !/individual item/.test(norm(shown.textContent))) {
        shown.click();
        await sleep(300);
        clickByText("[role='option'], li, button, div", /^an individual item$/);
      }
    }

    if (!picked) {
      banner(`1stDibs: pick the category${listing.category ? ` (${esc(listing.country)} → ${esc(listing.category)})` : ` for ${esc(listing.country)}`} in the box and press <b>Continue</b>. The rest fills in by itself; if it doesn't, press:`, [
        { label: "Continue filling", primary: true, onClick: () => chrome.runtime.sendMessage({ type: "RK_RESUME" }).then(() => banner("Filling the rest of the form…")) },
      ]);
      return { status: "create_needs_va", notes };
    }
    // wait for Continue to switch on, press it
    for (let i = 0; i < 20; i++) {
      const btn = Array.from(document.querySelectorAll("button, [role='button'], input[type='submit']")).find((b) => visible(b) && /^continue$/.test(norm(b.textContent || b.value)));
      if (btn && !btn.disabled && btn.getAttribute("aria-disabled") !== "true") {
        btn.click();
        return { status: "create_done", notes, category: picked };
      }
      await sleep(250);
    }
    banner(`1stDibs: the box is filled (category: ${esc(picked)}) but Continue didn't switch on. Check it and press <b>Continue</b>. The rest fills in by itself; if it doesn't, press:`, [
      { label: "Continue filling", primary: true, onClick: () => chrome.runtime.sendMessage({ type: "RK_RESUME" }).then(() => banner("Filling the rest of the form…")) },
    ]);
    return { status: "create_needs_va", notes };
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

  async function fillListing({ job, listing, settings, notes }) {
    const platform = job.platform;
    const filled = [];
    const missing = [...(notes || [])];
    const typedOnly = [];
    banner(`Filling SKU <b>${esc(job.sku)}</b> for ${esc(job.label)}…`);
    await sleep(800);
    for (const f of listing.fields) {
      if (!(LABELS[platform] || {})[f.key] && !(settings.selectors || {})[f.key]) continue; // not a form field (e.g. notes)
      if (!String(f.value || "").trim() && !f.pick?.options?.length) continue;
      if (f.key === "price" && listing.priceOnRequest) continue;
      const el = findField(platform, f.key, settings.selectors);
      if (!el) {
        missing.push(f.label);
        continue;
      }
      if (f.pick) {
        if (!f.pick.options.length) continue;
        let p = await pickChoices(el, f.pick);
        if (!p.picked.length && f.key === "category") p = await waitForCategory(el, job, f);
        if (p.picked.length) filled.push(f.label);
        if (p.missed.length)
          typedOnly.push(p.locked ? `${f.label} (locked until the category is chosen)` : p.picked.length ? `${f.label} (no "${p.missed.join('", "')}" in Chairish's list)` : `${f.label} (wanted ${p.missed.join(", ")})`);
        await sleep(150);
        continue;
      }
      const r = await setField(el, f.value, NUMERIC.has(f.key));
      if (r === true) filled.push(f.label);
      else if (r === "typed") typedOnly.push(f.label);
      else missing.push(f.label);
      await sleep(120);
    }
    if (platform === "chairish") await chairishExtras(listing, filled, missing);
    if (platform === "1stdibs") await firstdibsExtras(listing, filled, missing);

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

  /** The category isn't in this account's list: the VA picks it; the dependent fields fill in once they unlock. */
  async function waitForCategory(el, job, f) {
    const group = choiceGroup(el);
    banner(`SKU <b>${esc(job.sku)}</b>: pick the <b>Category</b> (wanted ${esc(f.pick.options[0].join(" / "))}). The other fields fill in by themselves once you do.`);
    for (let i = 0; i < 600; i++) {
      await sleep(500);
      const got = chosen(group).filter(Boolean);
      if (got.length) {
        banner(`Category chosen. Filling the rest of SKU <b>${esc(job.sku)}</b>…`);
        await sleep(800);
        return { picked: got, missed: [] };
      }
    }
    return { picked: [], missed: [f.pick.options[0][0]] };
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

  window.__RKFiller = { fillListing, learnForm, findField, labelTextFor, confirmBanner, firstdibsCreateStep, categoryQueries, pickChoices, periodOption };

  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _s, reply) => {
      if (msg.type === "RK_FILL") {
        fillListing(msg).then(reply, (e) => reply({ status: "error", message: e.message }));
        return true;
      }
      if (msg.type === "RK_CREATE") {
        firstdibsCreateStep(msg.listing).then(reply, (e) => reply({ status: "error", message: e.message }));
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
