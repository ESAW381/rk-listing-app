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
});
