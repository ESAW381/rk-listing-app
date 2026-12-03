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
  const waiting = s.waiting || [];
  $("queue").textContent = s.queued === null ? "" : `${s.queued} upload${s.queued === 1 ? "" : "s"} in the queue${waiting.length ? ` · ${waiting.length} open for review` : ""}.`;
  $("waitBox").classList.toggle("hidden", !waiting.length);
  const list = $("waitList");
  list.textContent = "";
  for (const w of waiting) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = `${w.sku} · ${w.label}${w.stage === "create" ? " · pick category" : ""}`;
    li.appendChild(label);
    const main = w.stage === "create"
      ? ["Continue filling", () => send({ type: "RK_RESUME", tabId: w.tabId }).then(refresh), true]
      : null;
    for (const [text, fn, primary] of [
      ["Show", () => send({ type: "RK_FOCUS", tabId: w.tabId }), false],
      ...(main ? [main] : []),
      [w.stage === "create" ? null : "Published", () => send({ type: "RK_DECISION", tabId: w.tabId, decision: "published", continue: true }).then(refresh), true],
      ["Skip", () => send({ type: "RK_DECISION", tabId: w.tabId, decision: "skip", note: "Skipped from the extension popup", continue: true }).then(refresh), false],
    ]) {
      if (!text) continue;
      const b = document.createElement("button");
      b.textContent = text;
      if (primary) b.className = "primary";
      b.onclick = fn;
      li.appendChild(b);
    }
    list.appendChild(li);
  }
  $("runBtn").disabled = s.running || waiting.length >= s.maxOpen;
  $("runBtn").textContent = waiting.length >= s.maxOpen ? `Paused: ${waiting.length} tabs waiting for review` : "Run queue";
  $("maxOpen").value = s.maxOpen;
  $("only").value = s.only || "";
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
$("autoRun").onchange = (e) => send({ type: "RK_SETTINGS", autoRun: e.target.checked });
$("only").onchange = (e) => send({ type: "RK_SETTINGS", only: e.target.value }).then(refresh);
$("maxOpen").onchange = (e) => send({ type: "RK_SETTINGS", maxOpen: e.target.value }).then(refresh);
$("unpairBtn").onclick = async () => {
  await send({ type: "RK_UNPAIR" });
  say("Unpaired.");
  refresh();
};
refresh();
