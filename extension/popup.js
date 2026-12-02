const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);
function say(text, ok = true) {
  $("msg").textContent = text || "";
  $("msg").className = ok ? "ok" : "err";
}

async function refresh() {
  const s = await send({ type: "RK_STATUS" });
  $("pair").classList.toggle("hidden", s.paired);
  $("ready").classList.toggle("hidden", !s.paired);
  if (!s.paired) return;
  $("member").textContent = s.member;
  if (s.error) say(s.error, false);
  $("queue").textContent = s.waiting
    ? `Waiting for you to publish SKU ${s.waiting.sku} (${s.waiting.label}).`
    : s.queued === null ? "" : `${s.queued} upload${s.queued === 1 ? "" : "s"} waiting in the queue.`;
  $("runBtn").disabled = s.running || !!s.waiting;
  $("waitBox").classList.toggle("hidden", !s.waiting);
  $("runBtn").classList.toggle("hidden", !!s.waiting);
  const { autoRun } = await chrome.storage.local.get("autoRun");
  $("autoRun").checked = !!autoRun;
}

$("pairBtn").onclick = async () => {
  say("Pairing…");
  const r = await send({ type: "RK_PAIR", appUrl: $("appUrl").value.trim(), token: $("token").value.trim() });
  if (r.ok) say(`Paired as ${r.member}.`);
  else say(r.message, false);
  refresh();
};
$("runBtn").onclick = async () => {
  say("Working… the listing opens in a new tab.");
  $("runBtn").disabled = true;
  const r = await send({ type: "RK_RUN" });
  say(r.message, r.ok);
  refresh();
};
$("learnBtn").onclick = async () => {
  say("Reading the form…");
  const r = await send({ type: "RK_LEARN" });
  say(r.message, r.ok);
};
$("pubBtn").onclick = async () => {
  await send({ type: "RK_DECISION", decision: "published", continue: true });
  say("Recorded as published.");
  refresh();
};
$("skipBtn").onclick = async () => {
  await send({ type: "RK_DECISION", decision: "skip", note: "Skipped from the extension popup", continue: true });
  say("Skipped.");
  refresh();
};
$("autoRun").onchange = (e) => send({ type: "RK_AUTORUN", on: e.target.checked });
$("unpairBtn").onclick = async () => {
  await send({ type: "RK_UNPAIR" });
  say("Unpaired.");
  refresh();
};
refresh();
