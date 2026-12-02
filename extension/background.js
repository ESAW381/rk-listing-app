// R&K Listing Uploader: background service worker.
// Takes 1stDibs / Chairish jobs from the R&K app's queue, opens the platform's new-listing page,
// has filler.js fill it, and reports the result back to the app.

const DEFAULT_APP = "https://rk-listing-app.vercel.app";
const state = { running: false, current: null }; // current = { job, tabId }
// MV3 service workers sleep; keep the job that waits for the VA in session storage
chrome.storage.session.get("current").then((s) => { if (s.current) state.current = s.current; });
function setCurrent(v) {
  state.current = v;
  return v ? chrome.storage.session.set({ current: v }) : chrome.storage.session.remove("current");
}

async function cfg() {
  const c = await chrome.storage.local.get(["appUrl", "token", "member", "autoRun"]);
  return { appUrl: (c.appUrl || DEFAULT_APP).replace(/\/+$/, ""), token: c.token || "", member: c.member || "", autoRun: !!c.autoRun };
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

/** Runs queued jobs one by one. When a job needs the VA to press Publish, the queue pauses until they answer. */
async function runQueue() {
  if (state.running) return { ok: true, message: "Already running." };
  state.running = true;
  let done = 0;
  try {
    for (;;) {
      if (state.current) break; // waiting for a VA decision
      const r = await api("/api/ext/claim", {});
      if (!r.ok) throw new Error(r.message || "The app refused the job.");
      if (!r.job) break;
      setBadge("…");
      const outcome = await runJob(r);
      if (outcome === "waiting") break;
      done++;
    }
  } catch (e) {
    setBadge("!", "#b91c1c");
    state.running = false;
    return { ok: false, message: e.message };
  }
  state.running = false;
  if (!state.current) setBadge("");
  return { ok: true, message: done ? `Finished ${done} upload${done > 1 ? "s" : ""}.` : state.current ? "Waiting for you to publish the open listing." : "Queue is empty." };
}

async function runJob({ job, listing, settings }) {
  let tab;
  try {
    tab = await chrome.tabs.create({ url: settings.newListingUrl, active: true });
    await waitForTab(tab.id);
    await new Promise((r) => setTimeout(r, 1500)); // let the app-like seller pages render
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["filler.js"] });
    const res = await chrome.tabs.sendMessage(tab.id, { type: "RK_FILL", job, listing, settings });
    if (!res || res.status === "error") {
      await report(job.id, "failed", { message: res?.message || "The form could not be filled." });
      return "failed";
    }
    if (res.status === "published") {
      await report(job.id, "done", { url: res.url, message: res.message });
      chrome.tabs.remove(tab.id).catch(() => {});
      return "done";
    }
    // filled, waiting for the VA to review and press Publish
    const now = await chrome.tabs.get(tab.id);
    await setCurrent({ job, tabId: tab.id, formUrl: now.url });
    setBadge("1", "#b45309");
    await report(job.id, "needs_review", { message: res.message });
    return "waiting";
  } catch (e) {
    await report(job.id, "failed", { message: e.message });
    return "failed";
  }
}

// messages from the popup and from the in-page banner
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === "RK_PHOTO") {
      // filler asks for a photo; fetched here because the seller page's origin can't read the app's images
      const r = await fetch(msg.url);
      if (!r.ok) return reply({ ok: false, message: `Photo download failed (${r.status})` });
      const buf = await r.arrayBuffer();
      let bin = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return reply({ ok: true, b64: btoa(bin), type: r.headers.get("content-type") || "image/jpeg" });
    }
    if (msg.type === "RK_DECISION") {
      // VA pressed "I published it" or "Skip" in the page banner
      const cur = state.current;
      if (!cur || (sender.tab && sender.tab.id !== cur.tabId)) return reply({ ok: false });
      const tabUrl = sender.tab?.url ?? (await chrome.tabs.get(cur.tabId).catch(() => null))?.url;
      await setCurrent(null);
      setBadge("");
      if (msg.decision === "published") await report(cur.job.id, "done", { url: tabUrl, message: "Published by hand after review" });
      else await report(cur.job.id, "failed", { message: msg.note || "Skipped by the VA" });
      reply({ ok: true });
      const { autoRun } = await cfg();
      if (autoRun || msg.continue) runQueue();
      return;
    }
    if (msg.type === "RK_RUN") return reply(await runQueue());
    if (msg.type === "RK_STATUS") {
      const { member, token } = await cfg();
      let queued = null;
      let error = null;
      if (token) {
        try {
          const r = await api("/api/ext/whoami");
          queued = r.queued;
        } catch (e) {
          error = e.message;
        }
      }
      return reply({ paired: !!token, member, queued, running: state.running, waiting: state.current ? state.current.job : null, error });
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
    if (msg.type === "RK_AUTORUN") {
      await chrome.storage.local.set({ autoRun: !!msg.on });
      if (msg.on) chrome.alarms.create("rk-poll", { periodInMinutes: 1 });
      else chrome.alarms.clear("rk-poll");
      return reply({ ok: true });
    }
    if (msg.type === "RK_LEARN") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !/1stdibs\.com|chairish\.com/.test(tab.url || "")) return reply({ ok: false, message: "Open a 1stDibs or Chairish new-listing page in this window first." });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["filler.js"] });
      const map = await chrome.tabs.sendMessage(tab.id, { type: "RK_LEARN" });
      const platform = /1stdibs\.com/.test(tab.url) ? "1stdibs" : "chairish";
      const r = await api("/api/ext/formmap", { platform, url: tab.url, fields: map.fields, buttons: map.buttons });
      return reply(r);
    }
  })().catch((e) => reply({ ok: false, message: e.message }));
  return true; // async reply
});

// the VA pressed the site's own Publish and the page moved on: ask again on the new page whether it worked
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  const cur = state.current;
  if (!cur || cur.tabId !== tabId || info.status !== "complete") return;
  if (tab.url === cur.formUrl) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["filler.js"] });
    await chrome.tabs.sendMessage(tabId, { type: "RK_CONFIRM", job: cur.job });
  } catch (e) {
    console.warn("[R&K] confirm banner", e);
  }
});

// if the VA closes the review tab without deciding, the job goes back to "failed" so it can be retried
chrome.tabs.onRemoved.addListener((tabId) => {
  const cur = state.current;
  if (cur && cur.tabId === tabId) {
    setCurrent(null);
    setBadge("");
    report(cur.job.id, "failed", { message: "Tab closed before publishing" });
  }
});

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== "rk-poll") return;
  const { autoRun, token } = await cfg();
  if (autoRun && token && !state.running && !state.current) runQueue();
});
