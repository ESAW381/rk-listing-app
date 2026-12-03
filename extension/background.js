// R&K Listing Uploader: background service worker.
// Takes 1stDibs / Chairish jobs from the R&K app's queue, opens each new-listing page in its own tab,
// has filler.js fill it, and reports the result back to the app.
// A filled listing waits in its tab for the VA's review while the next SKU opens in a new background tab,
// up to `maxOpen` listings waiting at once.

const DEFAULT_APP = "https://rk-listing-app.vercel.app";
const DEFAULT_MAX_OPEN = 5;
const state = { running: false, waiting: {} }; // waiting: { [tabId]: { job, formUrl } }

// MV3 service workers sleep; keep the listings waiting for review in session storage
const restored = chrome.storage.session.get("waiting").then((s) => {
  if (s.waiting) state.waiting = s.waiting;
});
async function saveWaiting() {
  await chrome.storage.session.set({ waiting: state.waiting });
  const n = Object.keys(state.waiting).length;
  setBadge(n ? String(n) : "", "#b45309");
}

async function cfg() {
  const c = await chrome.storage.local.get(["appUrl", "token", "member", "autoRun", "maxOpen", "only"]);
  return {
    appUrl: (c.appUrl || DEFAULT_APP).replace(/\/+$/, ""),
    token: c.token || "",
    member: c.member || "",
    autoRun: !!c.autoRun,
    maxOpen: Math.min(20, Math.max(1, Number(c.maxOpen) || DEFAULT_MAX_OPEN)),
    only: c.only === "1stdibs" || c.only === "chairish" ? c.only : "", // run one marketplace at a time
  };
}

async function api(path, body) {
  const { appUrl, token } = await cfg();
  if (!token) throw new Error("Not paired with the app yet.");
  const res = await fetch(appUrl + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({ ok: false, message: `App answered ${res.status}` }));
  if (res.status === 401) throw new Error(json.message || "Pairing expired. Pair again.");
  return json;
}

function setBadge(text, color = "#4338ca") {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

function waitForTab(tabId, ms = 60000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(fn);
      reject(new Error("The page took too long to load."));
    }, ms);
    function fn(id, info) {
      if (id === tabId && info.status === "complete") {
        clearTimeout(t);
        chrome.tabs.onUpdated.removeListener(fn);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(fn);
  });
}

async function report(jobId, status, extra = {}) {
  try {
    await api(`/api/ext/jobs/${jobId}`, { status, ...extra });
  } catch (e) {
    console.warn("[R&K] report failed", e);
  }
}

/**
 * Works through the queue: each listing gets its own tab. Filled listings stay open for review while the next one
 * opens, until `maxOpen` are waiting; then it pauses until the VA publishes or skips one.
 */
async function runQueue() {
  await restored;
  if (state.running) return { ok: true, message: "Already running." };
  state.running = true;
  let opened = 0;
  let published = 0;
  let failed = 0;
  let full = false;
  try {
    const { maxOpen } = await cfg();
    for (;;) {
      if (Object.keys(state.waiting).length >= maxOpen) {
        full = true;
        break;
      }
      const { only } = await cfg();
      const r = await api("/api/ext/claim", only ? { platforms: [only] } : {});
      if (!r.ok) throw new Error(r.message || "The app refused the job.");
      if (!r.job) break;
      const outcome = await runJob(r, opened === 0 && !Object.keys(state.waiting).length);
      opened++;
      if (outcome === "published") published++;
      if (outcome === "failed") failed++;
    }
  } catch (e) {
    state.running = false;
    setBadge("!", "#b91c1c");
    return { ok: false, message: e.message };
  }
  state.running = false;
  await saveWaiting();
  const waiting = Object.keys(state.waiting).length;
  const parts = [];
  if (published) parts.push(`${published} published`);
  if (waiting) parts.push(`${waiting} waiting for your review`);
  if (failed) parts.push(`${failed} failed (see the app)`);
  if (full) parts.push(`paused at ${waiting} open tabs: publish or skip one to continue`);
  return { ok: true, message: parts.length ? parts.join(" · ") + "." : "Queue is empty." };
}

async function runJob({ job, listing, settings }, foreground) {
  let tab;
  try {
    // the first listing opens in front; later ones open behind so the VA can keep reviewing
    tab = await chrome.tabs.create({ url: settings.newListingUrl, active: foreground });
    await waitForTab(tab.id);
    await new Promise((r) => setTimeout(r, 1500)); // let app-like seller pages render
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["filler.js"] });
    let notes = [];
    if (job.platform === "1stdibs") {
      const c = await chrome.tabs.sendMessage(tab.id, { type: "RK_CREATE", listing });
      if (c?.status === "error") throw new Error(c.message);
      if (c?.status === "create_needs_va") {
        // the VA picks the category and presses Continue; "Continue filling" in the banner resumes (RK_RESUME)
        state.waiting[tab.id] = { job, listing, settings, stage: "create", notes: c.notes, formUrl: (await chrome.tabs.get(tab.id)).url };
        await saveWaiting();
        await report(job.id, "needs_review", { message: `Waiting for the VA in 1stDibs' Create Listing box: ${c.notes.join("; ")}` });
        return "waiting";
      }
      if (c?.status === "create_done") {
        notes = c.notes || [];
        await afterContinue(tab.id);
      }
    }
    return await fillForm(tab.id, job, listing, settings, notes);
  } catch (e) {
    await report(job.id, "failed", { message: e.message });
    return "failed";
  }
}

/** Continue may keep the page (modal closes) or load a new one; either way wait until the form is there. */
async function afterContinue(tabId) {
  await new Promise((r) => setTimeout(r, 2500));
  for (let i = 0; i < 40; i++) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === "complete") break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await new Promise((r) => setTimeout(r, 1500));
  await chrome.scripting.executeScript({ target: { tabId }, files: ["filler.js"] }); // no-op if the page stayed
}

async function fillForm(tabId, job, listing, settings, notes) {
  const tab = { id: tabId };
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "RK_FILL", job, listing, settings, notes });
    if (!res || res.status === "error") {
      await report(job.id, "failed", { message: res?.message || "The form could not be filled." });
      return "failed";
    }
    if (res.status === "published") {
      await report(job.id, "done", { url: res.url, message: res.message });
      chrome.tabs.remove(tab.id).catch(() => {});
      return "published";
    }
    const now = await chrome.tabs.get(tab.id);
    state.waiting[tab.id] = { job, formUrl: now.url, stage: "review" };
    await saveWaiting();
    await report(job.id, "needs_review", { message: res.message });
    return "waiting";
  } catch (e) {
    await report(job.id, "failed", { message: e.message });
    return "failed";
  }
}

async function decide(tabId, decision, note) {
  await restored;
  const w = state.waiting[tabId];
  if (!w) return false;
  delete state.waiting[tabId];
  await saveWaiting();
  const url = (await chrome.tabs.get(Number(tabId)).catch(() => null))?.url;
  if (decision === "published") await report(w.job.id, "done", { url, message: "Published by hand after review" });
  else await report(w.job.id, "failed", { message: note || "Skipped by the VA" });
  return true;
}

// messages from the popup and from the in-page banners
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    await restored;
    if (msg.type === "RK_PHOTO") {
      // the seller page's origin can't read the app's images, so the background fetches them
      const r = await fetch(msg.url);
      if (!r.ok) return reply({ ok: false, message: `Photo download failed (${r.status})` });
      const bytes = new Uint8Array(await r.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return reply({ ok: true, b64: btoa(bin), type: r.headers.get("content-type") || "image/jpeg" });
    }
    if (msg.type === "RK_DECISION") {
      // from a page banner (sender.tab) or from the popup (msg.tabId)
      const tabId = msg.tabId ?? sender.tab?.id;
      const ok = await decide(tabId, msg.decision, msg.note);
      reply({ ok });
      const { autoRun } = await cfg();
      if (ok && (autoRun || msg.continue)) runQueue(); // refill the freed slot
      return;
    }
    if (msg.type === "RK_RESUME") {
      const ok = await resumeAfterCreate(sender.tab?.id ?? msg.tabId, reply);
      if (!ok) reply({ ok: false });
      return;
    }
    if (msg.type === "RK_FOCUS") {
      const t = await chrome.tabs.get(Number(msg.tabId)).catch(() => null);
      if (t) {
        await chrome.tabs.update(t.id, { active: true });
        await chrome.windows.update(t.windowId, { focused: true });
      }
      return reply({ ok: !!t });
    }
    if (msg.type === "RK_RUN") return reply(await runQueue());
    if (msg.type === "RK_STATUS") {
      const { member, token, maxOpen, only } = await cfg();
      let queued = null;
      let error = null;
      if (token) {
        try {
          queued = (await api("/api/ext/whoami")).queued;
        } catch (e) {
          error = e.message;
        }
      }
      const waiting = Object.entries(state.waiting).map(([tabId, w]) => ({ tabId: Number(tabId), sku: w.job.sku, label: w.job.label, stage: w.stage || "review" }));
      return reply({ paired: !!token, member, queued, running: state.running, waiting, maxOpen, only, error });
    }
    if (msg.type === "RK_PAIR") {
      const appUrl = (msg.appUrl || DEFAULT_APP).replace(/\/+$/, "");
      const res = await fetch(appUrl + "/api/ext/whoami", { headers: { authorization: `Bearer ${msg.token}` } });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) return reply({ ok: false, message: j.message || `Pairing failed (${res.status})` });
      await chrome.storage.local.set({ appUrl, token: msg.token, member: j.member });
      return reply({ ok: true, member: j.member });
    }
    if (msg.type === "RK_UNPAIR") {
      await chrome.storage.local.remove(["token", "member"]);
      return reply({ ok: true });
    }
    if (msg.type === "RK_SETTINGS") {
      if ("only" in msg) await chrome.storage.local.set({ only: msg.only });
      if ("maxOpen" in msg) await chrome.storage.local.set({ maxOpen: Math.min(20, Math.max(1, Number(msg.maxOpen) || DEFAULT_MAX_OPEN)) });
      if ("autoRun" in msg) {
        await chrome.storage.local.set({ autoRun: !!msg.autoRun });
        if (msg.autoRun) chrome.alarms.create("rk-poll", { periodInMinutes: 1 });
        else chrome.alarms.clear("rk-poll");
      }
      return reply({ ok: true });
    }
    if (msg.type === "RK_LEARN") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !/1stdibs\.com|chairish\.com/.test(tab.url || "")) return reply({ ok: false, message: "Open a 1stDibs or Chairish new-listing page in this window first." });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["filler.js"] });
      const map = await chrome.tabs.sendMessage(tab.id, { type: "RK_LEARN" });
      const platform = /1stdibs\.com/.test(tab.url) ? "1stdibs" : "chairish";
      return reply(await api("/api/ext/formmap", { platform, url: tab.url, fields: map.fields, buttons: map.buttons }));
    }
  })().catch((e) => reply({ ok: false, message: e.message }));
  return true; // async reply
});

// the VA pressed the site's own Publish and the page moved on: ask again on the new page whether it worked
/** The VA finished 1stDibs' Create Listing box: fill the full form that follows. */
async function resumeAfterCreate(tabId, reply) {
  const w = state.waiting[tabId];
  if (!w || w.stage !== "create") return false;
  delete state.waiting[tabId];
  await saveWaiting();
  reply?.({ ok: true });
  await afterContinue(tabId);
  const outcome = await fillForm(tabId, w.job, w.listing, w.settings, (w.notes || []).filter((n) => !/^Category/.test(n)));
  if (outcome !== "waiting") runQueue();
  return true;
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  await restored;
  const w = state.waiting[tabId];
  // the VA picked the category and pressed Continue, and the site loaded the full form: carry on filling
  if (w?.stage === "create" && info.status === "complete" && tab.url !== w.formUrl) return void resumeAfterCreate(tabId);
  if (!w || w.stage !== "review" || info.status !== "complete" || tab.url === w.formUrl) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["filler.js"] });
    await chrome.tabs.sendMessage(tabId, { type: "RK_CONFIRM", job: w.job });
  } catch (e) {
    console.warn("[R&K] confirm banner", e);
  }
});

// a review tab closed without a decision: the job fails (so it can be retried) and the slot is freed
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await restored;
  const w = state.waiting[tabId];
  if (!w) return;
  delete state.waiting[tabId];
  await saveWaiting();
  await report(w.job.id, "failed", { message: "Tab closed before publishing" });
  const { autoRun } = await cfg();
  if (autoRun) runQueue();
});

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== "rk-poll") return;
  const { autoRun, token } = await cfg();
  if (autoRun && token && !state.running) runQueue();
});
