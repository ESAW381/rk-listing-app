// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const src = fs.readFileSync(path.join(__dirname, "../extension/filler.js"), "utf8");

type FillerApi = {
  fillListing: (m: unknown) => Promise<{ status: string; message: string; url?: string }>;
  learnForm: () => { fields: { label: string; name: string | null }[]; buttons: string[] };
  findField: (p: string, k: string, s?: Record<string, string>) => HTMLElement | null;
};

let assigned: File[][] = [];

function load(html: string): FillerApi {
  document.body.innerHTML = html;
  delete (window as unknown as { __RKFiller?: unknown }).__RKFiller;
  // jsdom has no layout: treat attached elements as visible
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return this.parentNode; } });
  (globalThis as unknown as { CSS: unknown }).CSS = { escape: (s: string) => s.replace(/"/g, '\\"') };
  class DT { private list: File[] = []; items = { add: (f: File) => this.list.push(f) }; get files() { return this.list; } }
  (window as unknown as { DataTransfer: unknown }).DataTransfer = DT;
  document.querySelectorAll("input[type=file]").forEach((inp) =>
    Object.defineProperty(inp, "files", { configurable: true, set(v: File[]) { assigned.push([...v]); }, get() { return []; } }),
  );
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      sendMessage: vi.fn(async () => ({ ok: true, b64: btoa("jpegbytes"), type: "image/jpeg" })),
      onMessage: { addListener: () => {} },
    },
  };
  window.eval(src);
  return (window as unknown as { __RKFiller: FillerApi }).__RKFiller;
}

const job = (platform: string) => ({ id: 1, sku: "36077", platform, label: platform === "1stdibs" ? "1stDibs" : "Chairish" });
const photos = [{ name: "36077_01.jpg", url: "https://app/img/1" }, { name: "36077_02.jpg", url: "https://app/img/2" }];

beforeEach(() => {
  assigned = [];
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
});

// a React-style form: label text in a sibling div, no <label for>
const DIBS = `
  <form>
    <div class="f"><div class="t">Title</div><div><input name="a1"></div></div>
    <div class="f"><div class="t">Description</div><div><textarea name="a2"></textarea></div></div>
    <div class="f"><div class="t">Price</div><div><input name="a3"></div></div>
    <label><input type="checkbox" name="por"> Price Upon Request</label>
    <div class="f"><div class="t">Width</div><input name="w"></div>
    <div class="f"><div class="t">Depth</div><input name="d"></div>
    <div class="f"><div class="t">Place of Origin</div><select name="o"><option value="">Choose</option><option value="af">Afghanistan</option><option value="tr">Turkey</option></select></div>
    <div class="f"><div class="t">Materials and Techniques</div><input name="m" role="combobox"></div>
    <ul role="listbox"><li role="option">Wool</li><li role="option">Silk</li></ul>
    <input type="file" accept="image/*" multiple>
    <button type="button">Publish</button>
  </form>`;

const listing1stdibs = (por = false) => ({
  priceOnRequest: por,
  price: por ? null : 1600,
  fields: [
    { key: "title", label: "Title", value: "Vintage Afghan Kilim, 1950s" },
    { key: "description", label: "Description", value: "Hand-woven wool kilim." },
    { key: "price", label: "Price (USD)", value: "$1,600" },
    { key: "width", label: "Width (in)", value: "51 in" },
    { key: "length", label: "Length (in)", value: "63" },
    { key: "origin", label: "Place of origin", value: "Afghanistan" },
    { key: "materials", label: "Materials", value: "Wool" },
    { key: "period", label: "Date / period", value: "1950-1959" },
    { key: "altText", label: "Image alt text", value: "not a form field" },
  ],
  photos,
});

describe("extension form filler", () => {
  it("fills a label-less React form by visible labels, attaches photos once, and waits for the VA", async () => {
    const f = load(DIBS);
    const res = await f.fillListing({ job: job("1stdibs"), listing: listing1stdibs(), settings: { selectors: {}, autoSubmit: false } });
    const val = (n: string) => (document.querySelector(`[name=${n}]`) as HTMLInputElement).value;
    expect(val("a1")).toBe("Vintage Afghan Kilim, 1950s");
    expect(val("a2")).toBe("Hand-woven wool kilim.");
    expect(val("a3")).toBe("1600"); // numbers only
    expect(val("w")).toBe("51");
    expect(val("d")).toBe("63");
    expect(val("o")).toBe("af");
    expect(val("m")).toBe("Wool");
    expect(assigned).toHaveLength(1); // one assignment for a multi-file input
    expect(assigned[0].map((x) => x.name)).toEqual(["36077_01.jpg", "36077_02.jpg"]);
    expect(res.status).toBe("filled");
    expect(res.message).toMatch(/Fill by hand: Date \/ period/); // no period field on this form: reported, not guessed
    expect(document.getElementById("__rk_banner")?.textContent).toMatch(/I published it/);
  });

  it("ticks price-upon-request instead of typing a price", async () => {
    const f = load(DIBS);
    await f.fillListing({ job: job("1stdibs"), listing: listing1stdibs(true), settings: { selectors: {}, autoSubmit: false } });
    expect((document.querySelector("[name=por]") as HTMLInputElement).checked).toBe(true);
    expect((document.querySelector("[name=a3]") as HTMLInputElement).value).toBe("");
  });

  it("uses exact selectors learned from the real form before guessing", () => {
    const f = load(DIBS);
    expect(f.findField("1stdibs", "title", { title: "[name=a2]" })?.getAttribute("name")).toBe("a2");
    expect(f.findField("1stdibs", "title")?.getAttribute("name")).toBe("a1");
  });

  it("Chairish: label[for] form, business-rule radios, one-at-a-time photos, auto-publish when everything was found", async () => {
    const f = load(`
      <label for="t">Title of your listing</label><input id="t">
      <label for="p">Asking price</label><input id="p">
      <label for="w">Width</label><input id="w"><label for="d">Depth</label><input id="d"><label for="h">Height</label><input id="h">
      <label><input type="radio" name="p65" id="p65"> I don't know</label>
      <label><input type="radio" name="ship" id="own"> Arrange my own shipping</label>
      <label><input type="radio" name="free" id="free"> I will offer free shipping</label>
      <label><input type="radio" name="box" id="id_does_fit_in_box_0"> Fits into a box</label>
      <label>Set reserve <select id="id_reserve_price_pct_off_select"><option>0%</option><option>10%</option></select></label>
      <label>Set net <select id="id_trade_discount_percent_select"><option>0%</option><option>20%</option></select></label>
      <input type="file" accept="image/jpeg">
      <button type="button" id="pub">Publish</button>`);
    document.getElementById("pub")!.addEventListener("click", () => history.pushState({}, "", "/product/999"));
    const res = await f.fillListing({
      job: job("chairish"),
      listing: { priceOnRequest: false, price: 1600, photos, fields: [
        { key: "title", label: "Title", value: "Vintage Kilim" }, { key: "price", label: "Asking price", value: "1600" },
        { key: "width", label: "Width", value: "51" }, { key: "depth", label: "Depth", value: "63" }, { key: "height", label: "Height", value: "0.25" },
      ] },
      settings: { selectors: {}, autoSubmit: true },
    });
    expect((document.getElementById("t") as HTMLInputElement).value).toBe("Vintage Kilim");
    expect((document.getElementById("p65") as HTMLInputElement).checked).toBe(true);
    expect((document.getElementById("own") as HTMLInputElement).checked).toBe(true);
    expect((document.getElementById("free") as HTMLInputElement).checked).toBe(true);
    expect(assigned.map((a) => a.length)).toEqual([1, 1]); // single-file input: one by one, in order
    expect(res).toMatchObject({ status: "published" });
    expect(res.url).toMatch(/\/product\/999$/);
  }, 20000);

  it("never auto-publishes when a field couldn't be found", async () => {
    const f = load(`<label for="t">Title</label><input id="t"><input type="file" accept="image/*" multiple><button>Publish</button>`);
    const clicked = vi.fn();
    document.querySelector("button")!.addEventListener("click", clicked);
    const res = await f.fillListing({
      job: job("chairish"),
      listing: { priceOnRequest: false, price: 1, photos, fields: [{ key: "title", label: "Title", value: "X" }, { key: "price", label: "Asking price", value: "10" }] },
      settings: { selectors: {}, autoSubmit: true },
    });
    expect(res.status).toBe("filled");
    expect(clicked).not.toHaveBeenCalled();
  });

  it("Learn this form describes fields without their values", () => {
    const f = load(DIBS);
    (document.querySelector("[name=a1]") as HTMLInputElement).value = "secret draft text";
    const map = f.learnForm();
    expect(map.fields.find((x) => x.name === "a1")?.label).toBe("title");
    expect(JSON.stringify(map)).not.toContain("secret draft text");
    expect(map.buttons).toContain("publish");
  });
  it("1stDibs Create Listing box: category from the country, quantity 1, individual item, then Continue", async () => {
    const f = load(`
      <div role="dialog">
        <h2>Create Listing</h2>
        <div><div>Category</div><input id="cat" placeholder="Type to search category"></div>
        <ul id="results"></ul>
        <div><div>Quantity Available</div><input id="qty" value="3"></div>
        <label><input type="checkbox" id="unl" checked> Unlimited Quantity</label>
        <div><div>Sell as</div><button type="button" id="sell">A set</button></div>
        <ul id="sellopts" hidden><li role="option">An individual item</li><li role="option">A set</li></ul>
        <button type="button" id="cont" disabled>Continue</button>
      </div>`) as FillerApi & { firstdibsCreateStep: (l: unknown) => Promise<{ status: string; category?: string; notes: string[] }>; categoryQueries: (t: string) => string[] };
    expect(f.categoryQueries("Europe")).toEqual(["European", "Europe"]);
    expect(f.categoryQueries("North America")).toEqual(["North American", "North America"]);
    expect(f.categoryQueries("Turkish")).toEqual(["Turkish", "Turkey"]);
    expect(f.categoryQueries("India")).toEqual(["Indian", "India"]);
    const cat = document.getElementById("cat") as HTMLInputElement;
    const results = document.getElementById("results")!;
    cat.addEventListener("input", () => {
      const q = cat.value.toLowerCase();
      results.innerHTML = "";
      if (q.length < 3) return;
      for (const t of ["European Rugs", "European Tapestries", "Turkish Rugs"]) if (t.toLowerCase().includes(q)) {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.textContent = t;
        li.onclick = () => { cat.value = t; results.innerHTML = ""; (document.getElementById("cont") as HTMLButtonElement).disabled = false; };
        results.appendChild(li);
      }
    });
    const sell = document.getElementById("sell")!;
    sell.onclick = () => { document.getElementById("sellopts")!.hidden = false; };
    document.querySelectorAll("#sellopts li").forEach((li) => (li as HTMLElement).addEventListener("click", () => { sell.textContent = li.textContent; document.getElementById("sellopts")!.hidden = true; }));
    // jsdom: honour the hidden attribute for visibility
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return this.closest("[hidden]") ? null : this.parentNode; } });
    const cont = vi.fn();
    document.getElementById("cont")!.addEventListener("click", cont);

    const res = await f.firstdibsCreateStep({ category: "Europe", country: "Spain", quantity: 1 });
    expect(res.status).toBe("create_done");
    expect(res.category).toBe("european rugs");
    expect(cat.value).toBe("European Rugs"); // not "European Tapestries"
    expect((document.getElementById("qty") as HTMLInputElement).value).toBe("1");
    expect((document.getElementById("unl") as HTMLInputElement).checked).toBe(false);
    expect(sell.textContent).toBe("An individual item");
    expect(cont).toHaveBeenCalledTimes(1);
  }, 20000);

  it("1stDibs Create Listing box: a country with no rule is left for the VA, Continue is not pressed", async () => {
    const f = load(`<div><input placeholder="Search category"></div><button type="button">Continue</button>`) as FillerApi & { firstdibsCreateStep: (l: unknown) => Promise<{ status: string; notes: string[] }> };
    const cont = vi.fn();
    document.querySelector("button")!.addEventListener("click", cont);
    const res = await f.firstdibsCreateStep({ category: null, country: "India", quantity: 1 });
    expect(res.status).toBe("create_needs_va");
    expect(res.notes[0]).toMatch(/no rule for India/);
    expect(cont).not.toHaveBeenCalled();
    expect(document.getElementById("__rk_banner")?.textContent).toMatch(/pick the category/);
  });

  it("1stDibs: no Create Listing box on the page means straight to the form", async () => {
    const f = load(DIBS) as FillerApi & { firstdibsCreateStep: (l: unknown) => Promise<{ status: string }> };
    expect((await f.firstdibsCreateStep({ category: "Europe", country: "Spain", quantity: 1 })).status).toBe("no_create");
  });
  // Chairish's real widget ("choicetree"): every choice sits in a tree, leaves have a checkbox, picks show as pills,
  // and Styles/Materials/Colors stay disabled until a category is chosen.
  const tree = (id: string, placeholder: string, items: (string | [string, string[]])[], disabled = true) => `
    <div class="form-group js-form-group ${id}">
      <label class="control-label">${id}</label>
      <div class="controls">
        <div class="autocomplete-input js-autocomplete-input choicetree">
          <input class="autocomplete-placeholder js-autocomplete-placeholder" disabled>
          <input id="${id}" class="form-control" type="text" placeholder="${placeholder}" ${disabled ? "disabled" : ""}>
          <div class="menu js-menu"><ul class="menu-suggestion-list js-menu-suggestion-list"></ul><ul class="menu-tree-list js-menu-tree-list">
          ${items.map((it) => typeof it === "string" ? leaf(it) : `<li class="menu-choice js-menu-choice"><div class="js-menu-choice-content menu-choice-content"><label class="boolean-input"><span class="checkbox-input"></span></label><span class="js-menu-choice-text">${it[0]}</span></div><div class="menu js-menu"><ul class="js-menu-tree-list">${it[1].map(leaf).join("")}</ul></div></li>`).join("")}
          </ul></div>
        </div>
        <div class="pill-container js-pill-container"></div>
      </div>
    </div>`;
  const leaf = (t: string) => `<li class="menu-choice js-menu-choice"><div class="js-menu-choice-content menu-choice-content"><label class="boolean-input js-boolean-input"><span class="checkbox-input"><input type="checkbox"><span class="choice-inner"></span></span></label><span class="js-menu-choice-text menu-choice-text">${t}</span></div></li>`;
  function wireChairish() {
    document.querySelectorAll(".js-form-group").forEach((g) => {
      g.querySelectorAll("input[type=checkbox]").forEach((cb) => cb.addEventListener("change", () => {
        const text = cb.closest(".js-menu-choice")!.querySelector(".js-menu-choice-text")!.textContent!;
        const pills = g.querySelector(".js-pill-container")!;
        if ((cb as HTMLInputElement).checked) pills.insertAdjacentHTML("beforeend", `<span class="pill">${text}</span>`);
        if (g.classList.contains("id_categories")) document.querySelectorAll(".form-control[disabled]").forEach((i) => ((i as HTMLInputElement).disabled = false));
      }));
    });
    // brands come from a server search: suggestions appear only after typing
    const brand = document.getElementById("id_brands") as HTMLInputElement;
    brand.addEventListener("input", () => {
      const list = brand.closest(".js-form-group")!.querySelector(".js-menu-suggestion-list")!;
      list.innerHTML = /^rug/i.test(brand.value) ? leaf("Rug & Kilim") + leaf("Rug Republic") : "";
      list.querySelectorAll("input[type=checkbox]").forEach((cb) => cb.addEventListener("change", () => {
        brand.closest(".js-form-group")!.querySelector(".js-pill-container")!.insertAdjacentHTML("beforeend", `<span class="pill">${cb.closest(".js-menu-choice")!.querySelector(".js-menu-choice-text")!.textContent}</span>`);
      }));
    });
  }
  const CHAIRISH_FORM = (categories: (string | [string, string[]])[]) => `
    <input id="id_title" type="text">
    ${tree("id_categories", "Select from list or start typing", categories, false)}
    ${tree("id_brands", "Start typing", [])}
    ${tree("id_styles", "Select from list or start typing, e.g. Mid-Century Modern", ["Traditional", "Turkish", "Persian", "Islamic"])}
    ${tree("id_materials", "Select from list or start typing, e.g. Walnut", ["Cotton", "Silk", "Wool"])}
    ${tree("id_primary_color_code", "Please select only one Dominant Color", [["Blue", ["Navy Blue", "Sky Blue"]], "Red"])}
    ${tree("id_colors", "Please select up to three Accent Colors", [["White", ["Ivory", "Cream"]], "Gold", "Orange"])}
    <select id="id_period_made"><option value="">Choose</option><option value="a">1940-1949</option><option value="b">1950-1959</option><option value="c">Mid-20th Century</option></select>
    <input type="file" accept="image/*" multiple>`;
  const chairishFields = [
    { key: "title", label: "Title", value: "Vintage Persian Rug" },
    { key: "category", label: "Category", value: "Area Rugs", pick: { options: [["Area Rugs", "Rugs"]], max: 1 } },
    { key: "brand", label: "Brand", value: "Rug & Kilim", pick: { options: [["Rug & Kilim"]], max: 1, search: true } },
    { key: "style", label: "Styles", value: "Persian, Traditional", pick: { options: [["Persian", "Islamic", "Traditional"], ["Traditional"]], max: 2 } },
    { key: "materials", label: "Materials", value: "Wool, Cotton", pick: { options: [["Wool"], ["Cotton"]], max: 4 } },
    { key: "dominantColor", label: "Dominant color", value: "Navy", pick: { options: [["Navy", "Navy Blue", "Ink Blue", "Blue"]], max: 1 } },
    { key: "accentColors", label: "Accent colors", value: "Ivory, Rust", pick: { options: [["Ivory", "Cream", "White"], ["Rust", "Burnt Orange"]], max: 3 } },
    { key: "period", label: "Period made", value: "1950s" },
  ];
  const pills = (id: string) => Array.from(document.getElementById(id)!.closest(".js-form-group")!.querySelectorAll(".pill")).map((p) => p.textContent);

  it("Chairish pick-from-list fields: category first, then styles, materials, colors and brand from Chairish's own lists", async () => {
    const f = load(CHAIRISH_FORM([["Rugs", ["Area Rugs", "Runners"]], "Throws"]));
    wireChairish();
    const res = await f.fillListing({ job: job("chairish"), listing: { priceOnRequest: false, price: 1600, photos, fields: chairishFields }, settings: { selectors: {}, autoSubmit: true } });
    expect(pills("id_categories")).toEqual(["Area Rugs"]);
    expect(pills("id_styles")).toEqual(["Persian", "Traditional"]);
    expect(pills("id_materials")).toEqual(["Wool", "Cotton"]);
    expect(pills("id_primary_color_code")).toEqual(["Navy Blue"]);
    expect(pills("id_colors")).toEqual(["Ivory"]);
    expect(pills("id_brands")).toEqual(["Rug & Kilim"]); // found by typing
    expect((document.getElementById("id_brands") as HTMLInputElement).value).toBe(""); // no leftover search text
    expect((document.getElementById("id_period_made") as HTMLSelectElement).value).toBe("b");
    // a color Chairish doesn't have is reported, and nothing is published automatically
    expect(res.status).toBe("filled");
    expect(res.message).toMatch(/Accent colors \(no "Rust" in Chairish's list\)/);
  }, 30000);

  it("Chairish: when the rug category isn't in the list, the VA picks it and the rest fills in by itself", async () => {
    const f = load(CHAIRISH_FORM([["Decor", ["Throws", "Textile Art"]]]));
    wireChairish();
    setTimeout(() => (document.querySelector("#id_categories")!.closest(".js-form-group")!.querySelectorAll("input[type=checkbox]")[1] as HTMLInputElement).click(), 2000);
    const fields = chairishFields.filter((x) => ["title", "category", "style", "materials"].includes(x.key));
    const res = await f.fillListing({ job: job("chairish"), listing: { priceOnRequest: false, price: 1600, photos, fields }, settings: { selectors: {}, autoSubmit: false } });
    expect(pills("id_categories")).toEqual(["Textile Art"]);
    expect(pills("id_styles")).toEqual(["Persian", "Traditional"]);
    expect(pills("id_materials")).toEqual(["Wool", "Cotton"]);
    expect(res.message).not.toMatch(/Category|locked/);
  }, 30000);

  it("a typeahead that only got typed text is reported, not counted as filled", async () => {
    const f = load(`<label for="c">Place of origin</label><input id="c" placeholder="Select a location"><input type="file" accept="image/*" multiple>`);
    const res = await f.fillListing({ job: job("1stdibs"), listing: { priceOnRequest: false, price: 1, photos, fields: [{ key: "origin", label: "Place of origin", value: "India" }] }, settings: { selectors: {}, autoSubmit: false } });
    expect(res.message).toMatch(/Pick from the list: Place of origin/);
    expect((document.getElementById("c") as HTMLInputElement).value).toBe("");
  }, 20000);
  it("Chairish shipping and pricing: own shipping, fits in a box, free shipping, reserve 10%, trade 20%", async () => {
    const f = load(`
      <input id="id_title" type="text">
      <label><input type="radio" name="requires_prop_65_warning" id="id_requires_prop_65_warning_0"> Yes</label>
      <label><input type="radio" name="requires_prop_65_warning" id="id_requires_prop_65_warning_2"> I don't know</label>
      <label for="id_should_chairish_handle_shipping_0">Have Chairish arrange shipping</label><input type="radio" name="s" id="id_should_chairish_handle_shipping_0" checked>
      <label for="id_should_chairish_handle_shipping_1">Arrange my own shipping Contiguous United States Only</label><input type="radio" name="s" id="id_should_chairish_handle_shipping_1">
      <div id="after" hidden>
        <label for="id_does_fit_in_box_0">Fits into a box</label><input type="radio" name="b" id="id_does_fit_in_box_0">
        <label for="id_does_fit_in_box_1">Too big to fit into a box</label><input type="radio" name="b" id="id_does_fit_in_box_1">
        <label><input type="radio" name="charge" id="free"> I will offer free shipping</label>
        <label><input type="radio" name="charge" id="charge"> I will charge for shipping</label>
      </div>
      <label for="id_price">Asking price</label><input id="id_price" type="number">
      <label for="id_reserve_price_pct_off_select">Set reserve</label><select id="id_reserve_price_pct_off_select"><option value="0">0%</option><option value="5">5%</option><option value="10">10%</option><option value="15">15%</option></select>
      <label for="id_trade_discount_percent_select">Set net</label><select id="id_trade_discount_percent_select"><option value="0">0%</option><option value="15">15%</option><option value="20">20%</option></select>
      <input type="file" accept="image/*" multiple>`);
    // the size and charge questions only appear once "arrange my own shipping" is chosen
    document.getElementById("id_should_chairish_handle_shipping_1")!.addEventListener("click", () => (document.getElementById("after")!.hidden = false));
    const changed = vi.fn();
    document.getElementById("id_reserve_price_pct_off_select")!.addEventListener("change", changed);
    const res = await f.fillListing({
      job: job("chairish"),
      listing: { priceOnRequest: false, price: 26800, photos, fields: [{ key: "price", label: "Price", value: "26800" }], chairish: { reservePct: 10, tradePct: 20, fitsInBox: true } },
      settings: { selectors: {}, autoSubmit: false },
    });
    const checked = (id: string) => (document.getElementById(id) as HTMLInputElement).checked;
    expect(checked("id_requires_prop_65_warning_2")).toBe(true);
    expect(checked("id_should_chairish_handle_shipping_1")).toBe(true);
    expect(checked("id_does_fit_in_box_0")).toBe(true);
    expect(checked("free")).toBe(true);
    expect((document.getElementById("id_reserve_price_pct_off_select") as HTMLSelectElement).value).toBe("10");
    expect((document.getElementById("id_trade_discount_percent_select") as HTMLSelectElement).value).toBe("20");
    expect(changed).toHaveBeenCalled();
    expect(res.message).not.toMatch(/Fill by hand/);
  }, 20000);

  it("Chairish: a rug wider than 108\" on both sides is too big for a box", async () => {
    const f = load(`<label for="id_does_fit_in_box_0">Fits into a box</label><input type="radio" name="b" id="id_does_fit_in_box_0">
      <label for="id_does_fit_in_box_1">Too big to fit into a box</label><input type="radio" name="b" id="id_does_fit_in_box_1"><input type="file" accept="image/*" multiple>`);
    await f.fillListing({ job: job("chairish"), listing: { priceOnRequest: false, price: 1, photos, fields: [], chairish: { reservePct: 10, tradePct: 20, fitsInBox: false } }, settings: { selectors: {}, autoSubmit: false } });
    expect((document.getElementById("id_does_fit_in_box_1") as HTMLInputElement).checked).toBe(true);
  }, 20000);
  it("Chairish Period Made: decades, wider ranges, centuries and 2020s for modern rugs", async () => {
    const f = load(`<select id="p"><option value="">Choose</option>
      <option>2020s</option><option>2010s</option><option>1950s</option><option>1920s</option><option>1910s</option>
      <option>Late 19th Century</option><option>Mid 19th Century</option><option>Early 19th Century</option>
      <option>Late 18th Century</option><option>Mid 18th Century</option><option>Early 18th Century</option><option>17th Century and Earlier</option></select>`) as FillerApi & { periodOption: (o: HTMLOptionsCollection, v: string) => HTMLOptionElement | null };
    const opts = (document.getElementById("p") as HTMLSelectElement).options;
    const pick = (v: string) => f.periodOption(opts, v)?.text;
    expect(pick("1920-1949")).toBe("1920s");
    expect(pick("1850s")).toBe("Mid 19th Century");
    expect(pick("1870s")).toBe("Late 19th Century");
    expect(pick("1720s")).toBe("Early 18th Century");
    expect(pick("1560s")).toBe("17th Century and Earlier");
  });

  it("Chairish condition: vintage rugs get Vintage / Antique / Used, Original Condition Unaltered, Some Imperfections", async () => {
    const radios = `
      <label><input type="radio" name="t" id="t1"> Vintage / Antique / Used</label><label><input type="radio" name="t" id="t2"> Not Used</label>
      <label><input type="radio" name="o" id="o1"> Original Condition Unaltered The item might be used, but the design and finish haven't changed since it was made.</label>
      <label><input type="radio" name="o" id="o2"> Restored Repairs have been made</label>
      <label><input type="radio" name="i" id="i1"> Some Imperfections The item may have signs of aging</label>
      <label><input type="radio" name="i" id="i2"> Needs Restoration</label><input type="file" accept="image/*" multiple>`;
    const f = load(radios);
    await f.fillListing({ job: job("chairish"), listing: { priceOnRequest: false, price: 1, photos, fields: [], chairish: { reservePct: 10, tradePct: 20, fitsInBox: true, used: true } }, settings: { selectors: {}, autoSubmit: false } });
    const on = (id: string) => (document.getElementById(id) as HTMLInputElement).checked;
    expect([on("t1"), on("o1"), on("i1")]).toEqual([true, true, true]);
    const g = load(radios);
    await g.fillListing({ job: job("chairish"), listing: { priceOnRequest: false, price: 1, photos, fields: [], chairish: { reservePct: 10, tradePct: 20, fitsInBox: true, used: false } }, settings: { selectors: {}, autoSubmit: false } });
    expect([on("t2"), on("o1"), on("i1")]).toEqual([true, false, false]);
  }, 30000);
  it("Chairish's real Period Made list (from the live form)", async () => {
    const real = ["Choose Period Made", "Not Yet Made - Made To Order", "2020s", "2010s", "2000 - 2009", "1990s", "1980s", "1970s", "1960s", "1950s", "1940s", "1930s", "1920s", "1910s", "1900 - 1909", "Early 21st Century", "Late 20th Century", "Mid 20th Century", "Early 20th Century", "Late 19th Century", "Mid 19th Century", "Early 19th Century", "Late 18th Century", "Mid 18th Century", "Early 18th Century", "19th Century", "18th Century", "17th Century", "16th Century", "15th Century & Earlier"];
    const cases: [string, string][] = [["1950s", "1950s"], ["2020s", "2020s"], ["1900s", "1900 - 1909"], ["1920-1949", "1920s"], ["1850s", "Mid 19th Century"], ["1870s", "Late 19th Century"], ["1720s", "Early 18th Century"], ["1640s", "17th Century"], ["1560s", "16th Century"], ["1450s", "15th Century & Earlier"], ["1300s", "15th Century & Earlier"]];
    for (const [value, expected] of cases) {
      const f = load(`<label for="id_period_made">Period Made</label><select id="id_period_made">${real.map((t, i) => `<option value="${i}">${t}</option>`).join("")}</select><input type="file" accept="image/*" multiple>`);
      await f.fillListing({ job: job("chairish"), listing: { priceOnRequest: false, price: 1, photos, fields: [{ key: "period", label: "Period made", value }] }, settings: { selectors: {}, autoSubmit: false } });
      const sel = document.getElementById("id_period_made") as HTMLSelectElement;
      expect([value, sel.options[sel.selectedIndex].text]).toEqual([value, expected]);
    }
  }, 60000);
  it("1stDibs details: date of manufacture, period and materials picked from 1stDibs' dropdowns", async () => {
    const PERIODS = ["2010-", "2000-2009", "1990-1999", "1960-1969", "1950-1959", "1920-1929", "Late 19th Century", "Mid-19th Century", "Early 19th Century", "18th Century"];
    const MATERIALS = ["Cotton", "Silk", "Wool", "Wood", "Wool Felt"];
    const dropdown = (name: string, placeholder: string, label: string) => `
      <div><label for="${name}">${label}</label>
        <div role="combobox" aria-owns="${name}-menu"><input id="${name}" name="${name}" placeholder="${placeholder}" aria-controls="${name}-menu"></div>
        <ul id="${name}-menu" role="listbox"></ul><div class="chips" id="${name}-chips"></div></div>`;
    const wire = (name: string, list: string[], multi: boolean) => {
      const input = document.getElementById(name) as HTMLInputElement;
      const menu = document.getElementById(`${name}-menu`)!;
      input.addEventListener("input", () => {
        const q = input.value.toLowerCase();
        menu.innerHTML = "";
        for (const t of list.filter((x) => q && x.toLowerCase().includes(q))) {
          const li = document.createElement("li");
          li.setAttribute("role", "option");
          li.textContent = t;
          li.addEventListener("click", () => {
            if (multi) { document.getElementById(`${name}-chips`)!.insertAdjacentHTML("beforeend", `<span class="chip">${t}</span>`); input.value = ""; }
            else { input.value = t; input.dataset.selected = t; }
            menu.innerHTML = "";
          });
          menu.appendChild(li);
        }
      });
    };
    const form = `
      <label for="cd">Date of Manufacture</label><input id="cd" name="creationDate" placeholder="Enter Year">
      ${dropdown("periods", "Select a period", "Period")}
      ${dropdown("materials", "Select materials", "Materials")}
      <input type="file" accept="image/*" multiple>`;
    const fill = async (date: string, period: string[], mats: string[][]) => {
      const f = load(form);
      wire("periods", PERIODS, false);
      wire("materials", MATERIALS, true);
      return f.fillListing({
        job: job("1stdibs"),
        listing: { priceOnRequest: false, price: 1, photos, fields: [
          { key: "creationDate", label: "Date of manufacture", value: date },
          { key: "period", label: "Period", value: period[0], pick: { options: [period], max: 1, search: true } },
          { key: "materials", label: "Materials", value: mats.map((m) => m[0]).join(", "), pick: { options: mats, max: 4, search: true } },
        ] },
        settings: { selectors: {}, autoSubmit: false },
      });
    };
    // vintage: Circa 1950-1959, wool on cotton
    await fill("1950-1959", ["1950-1959", "1950s", "Mid-20th Century"], [["Wool"], ["Cotton"]]);
    expect((document.getElementById("cd") as HTMLInputElement).value).toBe("1950-1959");
    expect((document.getElementById("periods") as HTMLInputElement).dataset.selected).toBe("1950-1959");
    expect((document.getElementById("periods") as HTMLInputElement).value).toBe("1950-1959"); // the picked value stays shown
    expect(Array.from(document.querySelectorAll("#materials-chips .chip")).map((c) => c.textContent)).toEqual(["Wool", "Cotton"]);
    // new rug: 2010 / "2010-", silk
    await fill("2010", ["2010-", "21st Century"], [["Silk"]]);
    expect((document.getElementById("periods") as HTMLInputElement).dataset.selected).toBe("2010-");
    // an old decade with no exact option falls back to the century wording
    await fill("1850-1859", ["1850-1859", "1850s", "Mid-19th Century"], [["Wool"]]);
    expect((document.getElementById("periods") as HTMLInputElement).dataset.selected).toBe("Mid-19th Century");
  }, 90000);
  it("1stDibs dropdowns that open on click: weight range from the size, fuzzy wording, discount, packing Yes", async () => {
    const dd = (name: string, label: string, list: string[]) => `
      <div><label for="${name}">${label}</label><input id="${name}" name="${name}" placeholder="Select" aria-controls="${name}-menu"><ul id="${name}-menu" role="listbox"></ul></div>`;
    const wireClick = (name: string, list: string[]) => {
      const input = document.getElementById(name) as HTMLInputElement;
      const menu = document.getElementById(`${name}-menu`)!;
      const render = (q: string) => {
        menu.innerHTML = "";
        for (const t of list.filter((x) => !q || x.toLowerCase().includes(q.toLowerCase()))) {
          const li = document.createElement("li");
          li.setAttribute("role", "option");
          li.textContent = t;
          li.addEventListener("click", () => { input.value = t; input.dataset.selected = t; menu.innerHTML = ""; });
          menu.appendChild(li);
        }
      };
      input.addEventListener("click", () => render(""));
      input.addEventListener("input", () => render(input.value));
    };
    const WEIGHTS = ["Less than 40 lbs (18 kilos)", "40 - 150 lbs (18 - 68 kilos)", "More than 150 lbs (68 kilos)"];
    const USED = ["New and Made To Order", "Vintage or Antique", "Pre-Owned"];
    const DISC = ["10%", "15%", "20%", "25%", "30%"];
    const html = `${dd("estimatedWeights", "Weight", WEIGHTS)}${dd("used", "Is this a new or pre-owned item?", USED)}${dd("skus.0.netPrice.amount-percent-dropdown", "Discount (Off List Price)", DISC)}
      <label><input type="radio" name="packingQuestionnaire" id="packingQuestionnaire-seller"> Yes</label><label><input type="radio" name="packingQuestionnaire" id="packingQuestionnaire-1stdibs"> No</label>
      <input type="file" accept="image/*" multiple>`;
    const run = async (lbs: number, used: string[]) => {
      const f = load(html);
      wireClick("estimatedWeights", WEIGHTS);
      wireClick("used", USED);
      wireClick("skus.0.netPrice.amount-percent-dropdown", DISC);
      await f.fillListing({
        job: job("1stdibs"),
        listing: { priceOnRequest: false, price: 5600, photos, fields: [
          { key: "weight", label: "Weight", value: `about ${lbs} lbs`, pick: { options: [[`${lbs} lbs`]], max: 1, weightLbs: lbs } },
          { key: "newOrUsed", label: "New or pre-owned", value: used[0], pick: { options: [used], max: 1, search: true, fuzzy: true } },
          { key: "discount", label: "Net price discount", value: "25%", pick: { options: [["25%"]], max: 1, search: true } },
        ] },
        settings: { selectors: {}, autoSubmit: false },
      });
    };
    const sel = (id: string) => (document.getElementById(id) as HTMLInputElement).dataset.selected;
    await run(22, ["New and Made To Order"]);
    expect(sel("estimatedWeights")).toBe("Less than 40 lbs (18 kilos)");
    expect(sel("used")).toBe("New and Made To Order");
    expect(sel("skus.0.netPrice.amount-percent-dropdown")).toBe("25%");
    expect((document.getElementById("packingQuestionnaire-seller") as HTMLInputElement).checked).toBe(true);
    await run(80, ["Vintage", "Antique", "Pre-owned"]);
    expect(sel("estimatedWeights")).toBe("40 - 150 lbs (18 - 68 kilos)");
    expect(sel("used")).toBe("Vintage or Antique"); // "Vintage" matched the start of 1stDibs' wording
  }, 60000);
});
