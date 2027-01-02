// The control panel: joins everything together and draws the three tabs.
import { settings, secrets, loadSettings, save, saveSecrets, onChange, onLog, log, api } from "./store.js";
import * as twitch from "./twitch.js";
import * as obs from "./obs.js";
import * as voice from "./voice.js";
import { microphones, openEar } from "./ear.js";
import { ACTIONS, rule, clean, song } from "./actions.js";
import { runAction, runCommand, runTrigger, commandRule, confirm, cancel, getPending, onPending } from "./runner.js";
import { ask, warmUp, addEvent } from "./brain.js";
import { answer, answerForChat, askFromChat, dismiss, questions, onQuestions, problemInNotes } from "./answers.js";
import { isHelper, helperAsks } from "./helpers.js";
import * as stream from "./stream.js";
import * as onscreen from "./screen.js";
import { learnWake, learnWords, norm } from "./learn.js";
import { fixWords } from "./words.js";
import { checkPack, installPack, exportPack, buildBrief, draftPack } from "./packs.js";

const $ = (s) => document.querySelector(s);
// Builds elements. Text is always added as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (k in n && k !== "list") n[k] = v; else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false)); return n;
}
const toast = (t) => { const n = $("#toast"); n.textContent = t; n.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => n.classList.remove("on"), 3200); };
const copy = async (t, said) => { try { await (window.isaacApp ? isaacApp.ask("copy", t) : navigator.clipboard.writeText(t)); toast(said); } catch { toast("Couldn't copy. Click the page and try again."); } };
const attempt = (fn) => async (e) => { e?.preventDefault?.(); try { await fn(e); } catch (err) { toast(err.message); log("error", err.message); } };

const entries = []; let claude = { ok: false, why: "Checking..." }, partial = "", draft = null, drafting = false;
onLog((l) => { if (l.kind === "error") errorsSeen++; entries.unshift(l); if (entries.length > 150) entries.pop(); drawLog(); });

// ---- Requests ---------------------------------------------------------
let busy = 0, errorsSeen = 0;
const me = () => secrets.channel?.login || "the streamer";
async function request(text, via, chatId, heard) {
  const t = text.trim(); if (!t) return;
  log("heard-line", `${via === "voice" ? "Heard" : "Asked"}: ${t}${heard && heard.raw !== t ? ` (sounded like "${heard.raw}")` : ""}`);
  if (getPending() && /^(yes |ok |okay )?(confirm|confirmed)\b/i.test(t)) return finish({ ok: true, text: await confirm() });
  if (getPending() && /^(cancel|never ?mind|abort)\b/i.test(t)) return finish({ ok: false, text: cancel() });
  busy++; const working = () => obs.overlay("state", { state: "working", line: t.slice(0, 140) }); working();
  const keep = setInterval(working, 8000); // searches can take a while, so the bar stays up
  try { await finish(await ask({ text: t, by: me(), via, others: heard?.others }), chatId); }
  catch (e) { await finish({ ok: false, text: e.message }); }
  finally { busy--; clearInterval(keep); }
}
// ISAC is silent. The result is logged, with one short line in chat if it worked.
async function finish({ ok, posted, text, answer: isAnswer, question, viewer, replyTo: theirs }, replyTo) {
  log(ok ? "said" : "error", (viewer ? `To ${viewer}: ` : "") + text);
  if (isAnswer) obs.overlay("answer", { question, answer: text, viewer });
  obs.overlay("state", { state: ok ? "done" : "failed", line: text });
  if (ok && !posted && (isAnswer ? settings.answersInChat || viewer : settings.chatConfirm)) await twitch.sendChat(text, { replyTo: theirs || replyTo }).catch((e) => log("error", e.message));
}
// Answers a viewer's question from Home, without needing voice.
async function answerNow(q) {
  busy++; const working = () => obs.overlay("state", { state: "working", line: q.text.slice(0, 140) }); working(); const keep = setInterval(working, 8000);
  try { await finish(await answer(q.text, q)); } catch (e) { await finish({ ok: false, text: e.message }); } finally { busy--; clearInterval(keep); }
}
// What a trusted helper can reach.
const forHelper = {
  status: () => `${[settings.name, about.version].filter(Boolean).join(" ")}: Claude ${claude.ok ? "ready" : "needs setup"}, OBS ${obs.obsState === "on" ? "connected" : "not connected"}, voice ${whisper.ready ? "ready" : "not ready"}, mic ${voice.listening ? "on" : "off"}${settings.standby ? ", on standby" : ""}, ${errorsSeen} error${errorsSeen === 1 ? "" : "s"} since he opened${update.stage === "ready" || update.stage === "downloaded" ? `, update ${update.version} waiting` : ""}.`,
  standby: (on) => { if (!!settings.standby !== on) $("#standby").onclick(); }, mic: (on) => (on ? voice.startListening() : voice.stopListening()), obs: () => obs.startObs(), draw: () => draw(), warm: () => warmUp(),
};
twitch.onChat(async (m) => {
  const t = m.text.trim(), low = t.toLowerCase();
  const word = [settings.chatWord.toLowerCase(), ...(settings.chatWord === "!isaac" ? ["!isac"] : [])].find((w) => low === w || low.startsWith(w + " "));
  if (word && m.role !== "streamer" && isHelper(m)) {
    log("heard-line", `Helper ${m.name}: ${t.slice(word.length).trim() || "help"}`);
    const reply = await helperAsks(t.slice(word.length), m, forHelper).catch((e) => e.message);
    return twitch.sendChat(reply, { replyTo: m.id }).catch((e) => log("error", e.message));
  }
  if (settings.standby) return;
  if (word && m.role === "streamer") return request(t.slice(word.length), "chat", m.id);
  if (askFromChat(m) || word) return;
  runTrigger(m);
});
voice.setVoiceHandlers({
  heard: (text, forIsaac, heard) => {
    partial = ""; drawHeard();
    if (settings.standby) return;
    // "Confirm" works on its own while something is waiting.
    if (forIsaac || (getPending() && text.split(/\s+/).length <= 3 && /^(yes |ok |okay )?(confirm|confirmed|conform|cancel)\b/i.test(text))) request(text.replace(/\bconform\b/i, "confirm"), "voice", null, heard);
  },
  partial: (t) => { partial = t; drawHeard(); },
  state: (s) => { if (s === "awake") obs.overlay("state", { state: "listening" }); else if (!busy && !voice.listening) partial = ""; drawStatus(); drawHeard(); },
});
onPending(() => drawPending());
onQuestions(() => drawQuestions());

// Requests from his other tools (POST /api/do)
async function fromTool({ id, body }) {
  let result = "", error;
  try {
    if (settings.standby) throw new Error("ISAC is on standby.");
    const ctx = { role: "streamer", by: "the setup" };
    if (typeof body.notice === "string") {
      const text = body.notice.slice(0, 300); addEvent(text); log("info", "Event: " + text); result = "Noted.";
    } else if (body.command) {
      const c = settings.commands.find((x) => x.name === body.command); if (!c) throw new Error(`There's no command called "${body.command}".`);
      result = await runCommand(c, body.inputs || {}, ctx);
    } else if (body.action) result = await runAction(body.action, body.inputs || {}, ctx);
    else if (typeof body.ask === "string") { log("heard-line", "Asked by a tool: " + body.ask); const r = await ask({ text: body.ask, by: me(), via: "text" }); await finish(r); if (!r.ok) throw new Error(r.text); result = r.text; }
    else throw new Error("Send one of: notice, command, action or ask.");
    if (result?.held) result = "Waiting for the streamer to confirm: " + result.held;
  } catch (e) { error = e.message; log("error", "From a tool: " + e.message); }
  api("done", { id, result, error }).catch(() => {});
}
function connectServer() {
  const s = new EventSource("/api/panel"); let lost = false;
  s.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "do") fromTool(m);
    if (m.type === "login") {
      try { const kind = await twitch.finishLogin(m); tab = "Settings"; section = "Connections"; openStep = null; if (kind) toast(`${kind === "bot" ? "Bot" : "Main account"} connected.`); if (kind && twitch.ready()) twitch.startChat(); } catch (err) { toast(err.message); log("error", err.message); }
      draw(); window.isaacApp?.ask("show");
    }
    if (m.type === "settings-changed") { try { await loadSettings(); log("info", "Picked up changes to my-isaac.json."); draw(); warmUp(); } catch (err) { log("error", err.message); } }
  };
  s.onopen = () => { if (lost) { lost = false; log("info", "Reconnected."); checkClaude(); } };
  s.onerror = () => { if (!lost) { lost = true; log("error", "ISAC has stopped. Quit and open him again."); } };
}
async function checkClaude(fresh) { try { claude = await api("claude" + (fresh ? "?fresh" : "")); } catch (e) { claude = { ok: false, why: e.message }; } if (claude.ok) warmUp(); drawStatus(); if (inSettings("Connections")) draw(); else if (tab === "Home") drawStatus(); }

obs.onObsState((s, changed) => {
  if (changed && settings.listenWhen === "obs") s === "on" ? voice.startListening() : voice.stopListening();
  drawStatus(); drawObs();
});
twitch.onChatState(() => drawStatus());

// ---- Drawing -----------------------------------------------------------
// Three tabs. Everything that only needs setting once lives in Settings.
let tab = "Home", section = "Connections", showAll = false, opened = new Set();
const TABS = { Home: home, Chat: chatTab, Settings: settingsTab };
const SECTIONS = { Connections: connections, Commands: commands, Links: linksTab, "On screen": screenTab, Voice: voiceTab, Helpers: helpersTab, About: aboutTab };
const go = (t, s) => { if (lesson && !(t === "Settings" && (s || section) === "Voice")) { lesson.ear?.close(); const on = lesson.wasOn; lesson = null; if (on) voice.startListening(); } tab = t; if (s) section = s; draw(); window.scrollTo(0, 0); };
const inSettings = (s) => tab === "Settings" && (!s || section === s);
function draw() {
  document.documentElement.style.setProperty("--c", settings.accent);
  $("#title").textContent = settings.name;
  $("#tabs").replaceChildren(...Object.keys(TABS).map((t) => el("button", { "aria-current": t === tab ? "page" : null, onclick: () => go(t) }, t)));
  $("#standby").textContent = settings.standby ? "Wake up" : "Standby";
  $("#standby").title = settings.standby ? "" : "Stops ISAC listening and doing anything until you wake him";
  $("#banner").replaceChildren(settings.practice && !firstTime() && tab === "Home" ? el("div", {}, el("p", {}, "Practice mode. Nothing reaches your Twitch channel."), el("button", { class: "ghost", onclick: goLive }, "Go live")) : "");
  $("#view").className = tab === "Settings" ? "wide" : "";
  $("#view").replaceChildren(TABS[tab]());
  drawNow(); drawLog(); drawPending(); drawQuestions(); drawStatus();
}
$("#standby").onclick = () => { const s = !settings.standby; save({ standby: s }); if (s) { voice.stopListening(); cancel(); obs.overlay("state", { state: "idle" }); } else if (settings.listenWhen === "launch" || (settings.listenWhen === "obs" && obs.obsState === "on")) voice.startListening(); draw(); };
function goLive() {
  if (!twitch.ready()) { go("Settings", "Connections"); return toast(secrets.bot ? "Enter your channel name first." : "Connect the bot account first."); }
  save({ practice: false }); twitch.startChat(); draw(); toast("Live. ISAC can now act on your channel.");
}
// Small pieces used all over
const toggle = (key, text, after) => el("label", { class: "check" }, el("span", {}, text), el("input", { type: "checkbox", role: "switch", checked: settings[key], onchange: (e) => { save({ [key]: e.target.checked }); after?.(e.target.checked); } }));
const pick = (key, opts) => el("select", { onchange: (e) => save({ [key]: e.target.value }) }, opts.map(([v, t]) => el("option", { value: v, selected: settings[key] === v }, t)));
const listField = (label, key) => el("label", {}, el("span", {}, label), el("input", { value: settings[key].join(", "), onchange: (e) => save({ [key]: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }) }));
const more = (title, ...kids) => el("details", { class: "more", open: opened.has(title), ontoggle: (e) => (e.target.open ? opened.add(title) : opened.delete(title)) }, el("summary", {}, title), el("div", { class: "stack" }, kids));
const part = (title, about, ...kids) => el("section", { class: "stack" }, el("div", {}, el("h2", {}, title), about ? el("p", { class: "dim" }, about) : null), ...kids);
const title = (text, about) => el("div", {}, el("h1", {}, text), about ? el("p", { class: "dim" }, about) : null);

// ---- Home ----
const firstTime = () => !settings.clientId && !secrets.bot;
let olds = null; // old versions found on this PC, while he's choosing
async function importOld() {
  olds = await isaacApp.ask("findOld").catch(() => []);
  if (!olds.length) { olds = null; draw(); return pickOld(); } draw(); $("#olds")?.scrollIntoView({ block: "center" });
}
async function pickOld() { const r = await isaacApp.ask("importOld"); if (r) await imported(r); }
async function imported(r) {
  olds = null; await loadSettings(); warmUp(); const many = (n, w) => n && `${n} ${w}${n === 1 ? "" : "s"}`;
  const got = [many(r.commands, "command"), many(r.links, "link"), many(r.words, "word fix").replace?.("fixs", "fixes"), r.twitch && "the Twitch app ID", r.obs && "the OBS address"].filter(Boolean);
  const said = got.length ? `Imported ${got.join(", ")}.` : "That setup was blank, so there was nothing to import.";
  log("info", `${said} From ${r.from}. Still to do: sign in to Twitch and add the OBS password.`); go("Settings", "Connections"); toast(said);
}
const oldList = () => olds ? el("div", { class: "box stack", id: "olds" }, el("p", {}, olds.length > 1 ? "Found these old versions. The newest is first." : "Found your old ISAC."),
  ...olds.map((o, i) => el("div", { class: "item" }, el("p", {}, [o.commands === 1 ? "1 command" : `${o.commands} commands`, o.links === 1 ? "1 link" : `${o.links} links`, o.twitch && "Twitch set up"].filter(Boolean).join(", "), el("span", { class: "who" }, `Last changed ${new Date(o.when).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, ${o.dir}`)), el("button", { onclick: attempt(async () => imported(await isaacApp.ask("importFound", i))) }, "Import this"))),
  el("div", { class: "row" }, el("button", { class: "ghost", onclick: attempt(pickOld) }, "Choose another folder"), el("button", { class: "ghost", onclick: () => { olds = null; draw(); } }, "Cancel"))) : null;
function home() {
  const input = el("input", { placeholder: "Or type it here", "aria-label": "Type a request", maxLength: 1000 });
  return el("div", { class: "gap" },
    firstTime() ? el("div", { class: "box now stack", id: "welcome" }, el("div", {}, el("h2", {}, "Let's get ISAC set up"), el("p", { class: "dim" }, window.isaacApp ? "Used him before? Import your old setup and it'll copy over your commands and settings." : "It takes a few minutes.")),
      el("div", { class: "row" }, el("button", { onclick: () => go("Settings", "Connections") }, "Start setup"), window.isaacApp ? el("button", { class: "ghost", onclick: attempt(importOld) }, "Import my old ISAC") : null)) : null,
    oldList(),
    el("section", { class: "hero" }, el("isaac-voice", { "aria-hidden": "true" }), el("h1", { id: "now", role: "status" }), el("p", { id: "sub" }), el("div", { class: "row", id: "mic" })),
    el("form", { class: "ask", onsubmit: (e) => { e.preventDefault(); const t = input.value; input.value = ""; request(t, "text"); } }, input, el("button", {}, "Send")),
    el("div", { id: "pending" }), el("div", { id: "questions" }), el("div", { id: "fix" }),
    el("section", {}, el("h2", {}, "Recent"), el("div", { class: "log", id: "log" }), el("button", { class: "link", id: "all", style: "margin-left:-12px", onclick: () => { showAll = !showAll; drawLog(); } })));
}
// The big words on Home, from the same signals the HUD gets.
let now = { state: "idle", line: "" }, nowTimer;
addEventListener("isac", ({ detail: m }) => {
  if (m.type !== "state") return;
  now = { state: m.state, line: m.line || "" }; clearTimeout(nowTimer);
  if (m.state !== "idle") nowTimer = setTimeout(() => { now = { state: "idle", line: "" }; drawNow(); }, m.state === "done" || m.state === "failed" ? Math.max(5000, now.line.length * 70) : 20000);
  drawNow();
});
function drawNow() {
  const h = $("#now"); if (!h) return;
  const say = `Say "${(settings.wakePhrases[0] || "hey isaac").replace(/\b\w/g, (c) => c.toUpperCase())}" and what you need.`;
  const [big, small] = settings.standby ? ["On standby", "Nothing runs until you wake him."]
    : now.state === "working" ? ["On it", now.line && `"${now.line}"`] : now.state === "done" ? [now.line || "Done", ""] : now.state === "failed" ? ["That didn't work", now.line]
    : now.state === "listening" || partial ? ["Go ahead", partial] : voice.listening ? ["Listening", say]
    : ["Mic's off", settings.listenWhen === "obs" && obs.obsState !== "on" && whisper.installed ? "He starts listening when OBS connects. You can still type." : "You can still type."];
  h.textContent = big; h.className = big.length > 44 ? "long" : ""; $("#sub").textContent = small || "";
  $("isaac-voice")?.setAttribute("mode", settings.standby || (!voice.listening && now.state === "idle") ? "off" : "on");
  $("#mic").replaceChildren(!voice.listening && !settings.standby && whisper.installed && voice.voiceSupported ? el("button", { class: "ghost", onclick: () => voice.startListening() }, "Turn mic on") : "");
}
const ago = (d) => { const m = Math.floor((Date.now() - d) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); };
function drawLog() {
  const l = $("#log"); if (!l) return;
  const list = showAll ? entries : entries.filter((e) => ["said", "error", "practice"].includes(e.kind));
  l.className = showAll ? "log all" : "log";
  l.replaceChildren(...(list.length ? list.map((e) => el("p", { class: e.kind }, el("span", {}, (e.kind === "practice" ? "Practice: " : "") + e.text), el("time", {}, showAll ? e.at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ago(e.at)))) : [el("p", { class: "info" }, el("span", {}, "Nothing yet."))]));
  $("#all").textContent = showAll ? "Show less" : "See everything";
}
setInterval(() => { if (!showAll) drawLog(); }, 60000);
function drawQuestions() {
  const b = $("#questions"); if (!b) return; const list = questions();
  b.replaceChildren(list.length ? el("section", { class: "stack" }, el("h2", {}, "Chat's asking"), list.map((q) => el("div", { class: "box item chat-q", style: "padding:14px 20px" }, el("p", {}, el("span", { class: "who" }, q.name), q.text),
    el("div", { class: "row" }, el("button", { onclick: (e) => { e.target.disabled = true; answerNow(q); } }, "Answer"), el("button", { class: "link", onclick: () => dismiss(q) }, "Skip"))))) : "");
}
function drawPending() {
  const b = $("#pending"); if (!b) return; const p = getPending();
  b.replaceChildren(p ? el("div", { class: "box now item" }, el("p", {}, el("span", { class: "who" }, "Waiting for you"), p.items.map((i) => i.label).join("; ")), el("div", { class: "row" }, el("button", { onclick: async () => finish({ ok: true, text: await confirm() }) }, "Confirm"), el("button", { class: "link", onclick: () => cancel() }, "Cancel"))) : "");
}
// What still needs doing, or has dropped out. Home only mentions these, so quiet means fine.
const broken = () => [!claude.ok && claude.why !== "Checking..." && "Claude", !twitch.ready() && "Twitch", twitch.ready() && !settings.practice && twitch.chatState !== "on" && "Twitch chat", !whisper.installed && whisper.ready !== undefined && "voice", secrets.obsWanted ? obs.obsState !== "on" && "OBS" : "OBS"].filter(Boolean);
function drawStatus() {
  const f = $("#fix"); if (f) { const b = firstTime() ? [] : broken(); f.replaceChildren(b.length ? el("div", { class: "box item" }, el("p", {}, el("span", { class: "who" }, "Not connected"), b.join(", ").replace(/^./, (c) => c.toUpperCase())), el("button", { class: "ghost", onclick: () => go("Settings", "Connections") }, "Fix")) : ""); }
  drawNow();
}
const drawHeard = drawNow;

// ---- Chat ----
let trial = { q: "", busy: false, result: null };
function chatTab() {
  const on = el("input", { type: "checkbox", role: "switch", id: "chat-switch", "aria-label": "Let chat ask questions", checked: settings.chatQuestions, onchange: (e) => { save({ chatQuestions: e.target.checked }); if (!e.target.checked) dismiss(); } });
  const warn = el("p", { class: "warn bad", role: "status" });
  const refresh = () => {
    const found = problemInNotes(); warn.textContent = found ? `That looks like ${found}. Take it out first, because anything here can end up in chat.` : "";
    if (found && settings.chatQuestions) { save({ chatQuestions: false }); on.checked = false; } on.disabled = !!found;
  };
  const box = (key, label, hint, height) => el("label", {}, el("span", {}, label), el("textarea", { id: key, value: settings[key], placeholder: hint, maxLength: 3000, style: `min-height:${height}px`, onchange: (e) => { save({ [key]: e.target.value }); refresh(); } }));
  const result = el("div", { role: "status", id: "trial" });
  const show = () => result.replaceChildren(trial.busy ? el("p", { class: "dim" }, "Thinking...") : trial.result ? el("p", {}, el("strong", {}, trial.result.ok ? "Chat would see: " : "He'd say nothing. "), el("span", { class: trial.result.ok ? "" : "dim" }, trial.result.text)) : "");
  const tryBox = el("input", { value: trial.q, placeholder: "where do you live?", "aria-label": "Try a question as chat", maxLength: 300 });
  const page = el("div", { class: "gap" },
    el("div", { class: "head" }, title("Let chat ask questions", "They type !isac and a question. You choose which ones he answers."), on),
    part("Custom instructions", "Write them however you like, one per line.",
      box("chatDo", "Do this", "Keep it short and a bit cheeky\nCall chat \"agents\"\nIf someone asks for a build, tell them to check the Discord", 120),
      box("chatDont", "Don't say this", "Don't mention my job\nDon't slag off other streamers\nNo spoilers", 120),
      box("chatAbout", "About me: what chat's allowed to know", "I stream The Division 2, most evenings from 8\nPC is a 5800X and a 2070 Super\nFavourite food is pizza", 120), warn,
      more("How your private life is protected", el("p", { class: "dim" }, "He only answers questions about you from About me. If it isn't there, he says nothing. Where you live, your real name, age, family, relationships, health and money are always off limits."),
        el("p", { class: "dim" }, "Each chat question starts fresh, like an incognito chat. He can't see your own questions, your files or your other chats. The part of him that searches the web never sees About me, and your Don't list is only ever seen by a separate checker that can say yes or no."))),
    part("Try to catch him out", "Ask as if you were chat. Nothing gets posted.",
      el("form", { class: "ask", onsubmit: async (e) => { e.preventDefault(); const q = tryBox.value.trim(); if (!q || trial.busy) return; trial = { q, busy: true, result: null }; show(); try { trial.result = await answerForChat(q); } catch (err) { trial.result = { ok: false, text: err.message }; } trial.busy = false; if (tab === "Chat") document.contains(result) ? show() : draw(); } }, tryBox, el("button", {}, "Ask")), result),
    part("What he posts", "", el("div", { class: "box list" }, toggle("answersInChat", "Answers to my own questions"), toggle("chatConfirm", 'A short line after each command, like "Wheel spinning."')), listField("Words he must never post, separated by commas", "blockedWords")));
  refresh(); show(); return page;
}

// ---- Settings ----
function settingsTab() {
  return el("div", { class: "settings" }, el("nav", { "aria-label": "Settings" }, Object.keys(SECTIONS).map((s) => el("button", { "aria-current": s === section ? "page" : null, onclick: () => go("Settings", s) }, s))), el("div", { class: "gap" }, SECTIONS[section]()));
}
const obsLabel = () => obs.obsState === "on" ? ["Connected", true] : obs.obsState === "connecting" ? ["Waiting for OBS", false] : ["Not connected", false];
// Updates only the OBS words, so nothing being typed is lost.
function drawObs() {
  const why = $("#obs-why"); if (!why) return; const [text, done] = obsLabel(), s = why.closest(".step");
  s.querySelector(".state").textContent = text; s.classList.toggle("done", done); s.classList.toggle("todo", !done); why.textContent = obs.obsProblem;
}
// A connection: one line when it's done, open when it's the next thing to do.
let openStep = null, wasDone = new Set();
const step = (name, [state, done], optional, ...kids) => ({ name, done, optional, draw: (open) => el("details", { class: "step" + (done ? " done" : optional ? "" : " todo"), name: "connections", open, ontoggle: (e) => { if (e.target.open) openStep = name; else if (openStep === name) openStep = ""; } }, el("summary", {}, el("h3", {}, name), el("span", { class: "state" }, state)), el("div", { class: "stack" }, kids)) });
function connections() {
  const acct = (kind, text) => secrets[kind] ? el("div", { class: "row" }, el("span", {}, `Signed in as ${secrets[kind].login}`), el("button", { class: "ghost", onclick: () => { saveSecrets({ [kind]: null }); if (kind === "bot") twitch.stopChat(); draw(); } }, "Disconnect"))
    : el("div", { class: "row" }, el("button", { disabled: !twitch.clientId(), onclick: () => twitch.login(kind) }, text), twitch.clientId() ? null : el("span", { class: "dim" }, "Do the Twitch app step first."));
  const steps = [
    step("Claude", claude.ok ? [claude.plan ? claude.plan[0].toUpperCase() + claude.plan.slice(1) + " plan" : "Ready", true] : ["Needs setup", false], false, el("p", {}, claude.ok ? "Running on your own Claude plan, on the Haiku model. It counts towards your normal limits." : claude.why),
      el("div", { class: "row" }, claude.ok ? null : claude.login ? el("button", { onclick: attempt(async () => { await api("login", {}); toast("Finish signing in with the window that opened."); followClaude(); }) }, "Sign in to Claude")
        : el("button", { onclick: attempt(async (e) => { const b = e.target; b.disabled = true; b.textContent = "Installing, about a minute"; try { await api("claude/install", {}); } finally { await checkClaude(true); } }) }, "Install Claude's link"), el("button", { class: "ghost", onclick: () => checkClaude(true) }, "Check again"))),
    step("Twitch app", twitch.clientId() ? ["Ready", true] : ["Needs setup", false], false,
      el("p", {}, "Make a free app at ", el("a", { href: "https://dev.twitch.tv/console/apps/create", target: "_blank", rel: "noopener" }, "dev.twitch.tv"), ". Choose the Chat Bot category and use this as the OAuth Redirect URL:"),
      el("div", { class: "row" }, el("code", {}, twitch.siteUrl()), el("button", { class: "ghost", onclick: () => copy(twitch.siteUrl(), "Address copied.") }, "Copy")),
      el("label", {}, el("span", {}, "Then paste its Client ID here"), el("input", { value: settings.clientId, onchange: (e) => { save({ clientId: e.target.value.trim() }); draw(); } }))),
    step("Bot account", twitch.ready() ? [secrets.bot?.login || "Connected", true] : ["Needs setup", false], false, el("p", {}, "The account ISAC chats and acts from. Make him a Twitch account, type /mod and his name in your chat, then sign in as him."), acct("bot", "Connect the bot"),
      secrets.bot && !secrets.streamer ? el("form", { class: "row", onsubmit: attempt(async (e) => { await twitch.setChannel(e.target.elements.channel.value); twitch.startChat(); draw(); toast("Channel set."); }) }, el("input", { name: "channel", style: "flex:1;min-width:180px;width:auto", placeholder: "Your channel name", "aria-label": "Your channel name", value: secrets.channel?.login || "" }), el("button", {}, "Save")) : null),
    step("Voice", whisper.ready ? ["Ready", true] : whisper.progress ? ["Downloading", false] : whisper.installed ? ["Warming up", true] : ["Needs setup", false], false,
      el("p", {}, whisper.installed ? `Your voice is turned into text on this PC${whisper.kind === "gpu" ? ", using the graphics card" : ""}. It isn't sent anywhere.` : "He needs a speech engine to hear you. It's one free download: about 1.3 GB with an NVIDIA card, much smaller without."),
      el("p", { id: "voice-progress", class: "warn", role: "status" }, whisper.progress ? `${whisper.progress.label}: ${whisper.progress.pc}%` : whisper.problem || ""),
      whisper.installed || whisper.progress ? null : el("div", { class: "row" }, el("button", { onclick: attempt(async () => { whisper = await api("whisper/install", {}); draw(); followWhisper(); }) }, "Set up voice"))),
    step("OBS", obsLabel(), false, el("p", {}, "In OBS, open Tools, then WebSocket Server Settings. Turn the server on, press Show Connect Info and copy the password here."),
      el("p", { id: "obs-why", class: "warn bad", role: "status" }, obs.obsProblem),
      el("label", {}, el("span", {}, "Password"), el("input", { type: "password", autocomplete: "off", value: secrets.obsPassword, onchange: (e) => saveSecrets({ obsPassword: e.target.value }) })),
      el("div", { class: "row" }, el("button", { onclick: () => { saveSecrets({ obsWanted: true }); obs.startObs(); draw(); } }, "Connect"), obs.obsState !== "off" ? el("button", { class: "ghost", onclick: () => { saveSecrets({ obsWanted: false }); obs.stopObs(); draw(); } }, "Disconnect") : null),
      more("Different port?", el("label", {}, el("span", {}, "Address. Leave it on 127.0.0.1, even if OBS shows a different IP"), el("input", { value: settings.obsAddress, onchange: (e) => save({ obsAddress: e.target.value.trim() }) })))),
    step("Main account", secrets.streamer ? [secrets.streamer.login, true] : ["Optional", false], true, el("p", {}, "Adds polls, predictions, title and category changes, ads and raids, because Twitch keeps those for the channel owner. This login can't do anything else" + (settings.commandsFrom === "streamer" ? ", apart from typing your chat commands." : ".")), acct("streamer", "Connect my main account")),
    step("StreamElements", stream.loaded ? [`${stream.list.length} commands`, true] : ["Optional", false], true, el("p", {}, `He reads your command list, so "plug the Discord" runs !discord. There's no login, and he can't change anything there.`),
      el("form", { class: "row", onsubmit: attempt(async (e) => { const b = e.target.querySelector("button"); b.disabled = true; try { await connectSE(e.target.elements.se.value); } finally { b.disabled = false; } }) }, el("input", { name: "se", style: "flex:1;min-width:180px;width:auto", placeholder: "Your channel name", "aria-label": "StreamElements channel", value: settings.seChannel || secrets.channel?.login || "" }), el("button", {}, stream.loaded ? "Refresh" : "Connect")),
      stream.problem ? el("p", { class: "bad" }, stream.problem) : null, stream.loaded ? el("div", { class: "row" }, el("button", { class: "ghost", onclick: () => go("Settings", "Commands") }, "Choose which ones he can run")) : null),
    step("Spotify", ["Optional", false], true, el("p", {}, "There's nothing to sign in to. If Spotify's playing on this PC, just say \"Hey Isaac, skip this song\". He can also go back, pause, play, and tell chat what's on."),
      el("div", { class: "row" }, el("button", { class: "ghost", onclick: attempt(async () => { const s = await api("spotify", { do: "now" }); $("#song").textContent = s.playing ? `It works. Playing ${song(s)}.` : `It works. ${song(s)} is paused.`; }) }, "Check it works")), el("p", { id: "song", class: "warn", role: "status" })),
    step("Your HUD", ["Optional", false], true, el("p", {}, "ISAC puts nothing on stream himself. Your Claude can build a waveform bar into your HUD from HUD-GUIDE.md in his folder. Once it's in, run this to see it work."), el("div", { class: "row" }, el("button", { class: "ghost", onclick: attempt(test) }, "Test the HUD bar"))),
  ];
  const left = steps.filter((s) => !s.done && !s.optional), need = steps.filter((s) => !s.optional).length;
  // Finishing a step moves on to the next one. Otherwise, whatever he opened stays open.
  if (steps.some((s) => s.name === openStep && s.done && !wasDone.has(s.name))) openStep = null;
  wasDone = new Set(steps.filter((s) => s.done).map((s) => s.name));
  const current = openStep === null ? left[0]?.name : openStep;
  return [title("Connections", left.length ? `${need - left.length} of ${need} ready. ${left.length === 1 ? `Just ${left[0].name} left.` : `Next: ${left[0].name}.`}` : "Everything's ready."),
    el("div", { class: "stack", style: "gap:10px" }, steps.map((s) => s.draw(s.name === current))),
    oldList() || (window.isaacApp ? el("div", { class: "box item" }, el("p", {}, "Used ISAC before?", el("span", { class: "who" }, "Choose your old folder to copy over your commands and settings. Optional.")), el("button", { class: "ghost", onclick: attempt(importOld) }, "Import old setup")) : null)];
}
function commands() {
  const own = settings.commands.map((c) => { const r = commandRule(c); return el("div", { class: "item" },
    el("div", {}, el("h3", {}, c.name.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase())), el("p", { class: "dim small" }, c.description), c.trigger ? el("p", { class: "dim small" }, `${c.trigger} in chat, for ${{ viewer: "everyone", mod: "mods and you", streamer: "you only" }[r.who]}`) : null),
    el("div", { class: "row" }, Object.keys(c.inputs || {}).length ? null : el("button", { class: "ghost", onclick: attempt(async () => { const x = await runCommand(c, {}, { role: "streamer", by: me() }); toast(x.held ? "Waiting for you to confirm" : x); }) }, "Run"),
      el("button", { class: "link", onclick: () => { if (window.confirm(`Delete ${c.name}?`)) { save({ commands: settings.commands.filter((x) => x !== c) }); draw(); } } }, "Delete"))); });
  const set = (id, patch) => save({ actions: { ...settings.actions, [id]: { ...settings.actions[id], ...patch } } });
  const sw = (id, label, key) => el("label", { class: "check" }, el("span", {}, label), el("input", { type: "checkbox", role: "switch", checked: rule(id)[key], onchange: (e) => set(id, { [key]: e.target.checked }) }));
  const groups = [...new Set(Object.values(ACTIONS).map((a) => a.group))], ids = (g) => Object.entries(ACTIONS).filter(([, a]) => a.group === g);
  const wish = el("textarea", { "aria-label": "What you'd like", placeholder: "When I say boss time, switch to my Gameplay scene and tell chat to brace" }), paste = el("textarea", { "aria-label": "Block from Claude", placeholder: "Paste the block Claude gave you" });
  return [title("Commands"),
    part("Yours", own.length ? "" : "None yet. Describe one below and he'll make it.", own.length ? el("div", { class: "box list" }, own) : null),
    part("From StreamElements", stream.loaded ? `${stream.list.filter(stream.isOn).length} of ${stream.list.length} on. Say what you want and he'll pick the right one.` : "Connect it and he can run the commands you already have.",
      stream.loaded ? el("div", { class: "box list" }, toggle("seDirect", "Post simple replies from ISAC's own bot account")) : null,
      stream.loaded ? more("Choose which ones", el("div", { class: "box list", style: "max-height:460px;overflow:auto" }, stream.list.map((c) => el("label", { class: "check" }, el("span", {}, "!" + c.name, c.about ? el("span", { class: "who" }, c.about) : null), el("input", { type: "checkbox", role: "switch", checked: stream.isOn(c), onchange: (e) => { stream.setOn(c, e.target.checked); warmSoon(); } })))))
        : el("div", { class: "row" }, el("button", { class: "ghost", onclick: () => { openStep = "StreamElements"; go("Settings", "Connections"); } }, "Connect StreamElements"))),
    part("Make a new one", "Say what you'd like in your own words.", wish,
      el("div", { class: "row" }, el("button", { disabled: drafting, onclick: attempt(async (e) => {
        const w = wish.value.trim(); if (!w) return toast("Say what you'd like first.");
        drafting = true; draft = null; e.target.disabled = true; e.target.textContent = "Working on it...";
        try { draft = await draftPack(w); } finally { drafting = false; if (inSettings("Commands")) draw(); }
      }) }, drafting ? "Working on it..." : "Make it")), preview(),
      more("Use your own Claude chat instead", el("p", { class: "dim" }, "Copy the brief into any Claude chat, say what you want, then paste the block it gives you here."),
        el("div", { class: "row" }, el("button", { class: "ghost", onclick: async () => copy(await buildBrief(), "Brief copied. Paste it into Claude.") }, "Copy brief for Claude"), el("button", { class: "ghost", onclick: () => copy(JSON.stringify(exportPack(), null, 2), "Your setup is copied.") }, "Copy my setup")),
        paste, el("div", { class: "row" }, el("button", { class: "ghost", onclick: () => { if (!paste.value.trim()) return toast("Paste the block first."); draft = { summary: "", check: checkPack(paste.value) }; draw(); } }, "Check it")))),
    part("What he can do", "Switch off anything you don't want him doing.", ...groups.map((g) => el("div", {}, el("h3", { class: "dim", style: "margin:6px 0 8px" }, g), el("div", { class: "box list" }, ids(g).map(([id, a]) => sw(id, a.label, "on"))))),
      more("Ask me first", el("p", { class: "dim" }, "He'll wait for you to say \"confirm\" before doing these."), el("div", { class: "box list" }, Object.entries(ACTIONS).map(([id, a]) => sw(id, a.label, "confirm"))))),
    part("Help him understand", "What each scene is for, and what your commands do.", el("textarea", { "aria-label": "Things ISAC should know", value: settings.knowledge, placeholder: "Game is gameplay with a small cam. Full is full screen cam.", onchange: (e) => save({ knowledge: e.target.value }) }))];
}
let warming; const warmSoon = () => { clearTimeout(warming); warming = setTimeout(warmUp, 3000); };
async function connectSE(channel) {
  await stream.loadCommands(channel); const n = stream.fillLinks(); openStep = "StreamElements"; draw(); warmUp();
  toast(`Found ${stream.list.length} commands${n ? ` and filled in ${n} link${n === 1 ? "" : "s"}` : ""}.`);
}
function linksTab() {
  const box = (label, value, hint, put) => el("label", {}, el("span", {}, label), el("input", { value: value || "", placeholder: hint, maxLength: 500, onchange: attempt(async (e) => { const v = stream.tidyLink(e.target.value); put(v); e.target.value = v; warmSoon(); }) }));
  return [title("Links", `Say "Hey Isaac, plug the Discord" and he'll post it. If you have a command for it, he runs that instead.`),
    part("Socials", "", ...stream.SOCIALS.map(([k, name, hint]) => box(name, settings.socials[k], hint, (v) => save({ socials: { ...settings.socials, [k]: v } }))),
      el("div", { class: "row" }, el("button", { class: "ghost", onclick: attempt(async () => { if (!stream.loaded) await stream.loadCommands(settings.seChannel || secrets.channel?.login); const n = stream.fillLinks(); draw(); warmUp(); toast(n ? `Filled in ${n} link${n === 1 ? "" : "s"} from your commands.` : "Nothing new to fill in."); }) }, "Fill in from StreamElements"))),
    part("Your own links", "A tip page, merch, a sponsor: anything you'd plug by name.",
      settings.customLinks.length ? el("div", { class: "box list" }, settings.customLinks.map((l) => el("div", { class: "item" }, el("p", {}, l.name, el("span", { class: "who" }, l.url)), el("button", { class: "link", onclick: () => { save({ customLinks: settings.customLinks.filter((x) => x !== l) }); draw(); warmSoon(); } }, "Remove")))) : null,
      el("form", { class: "box stack", onsubmit: attempt((e) => { const f = e.target.elements, name = f.name.value.trim().slice(0, 40), url = stream.tidyLink(f.url.value); if (!name || !url) return toast("It needs a name and a link."); save({ customLinks: [...settings.customLinks.filter((x) => x.name.toLowerCase() !== name.toLowerCase()), { name, url }] }); draw(); warmSoon(); }) },
        el("div", { class: "two" }, el("label", {}, el("span", {}, "Name, as you'd say it"), el("input", { name: "name", placeholder: "Merch", maxLength: 40 })), el("label", {}, el("span", {}, "Link"), el("input", { name: "url", placeholder: "yourshop.com", maxLength: 500 }))), el("div", { class: "row" }, el("button", {}, "Add link")))),
    el("p", { class: "dim" }, "These links are public, so he can also give them to chat when someone asks.")];
}
function screenTab() {
  const list = onscreen.items;
  return [title("On screen", "ISAC's own overlay. It's the only thing on your stream he can change."),
    part("1. Add it to OBS once", "Add a Browser source, paste this link, and set it to your canvas size, usually 1920 by 1080.", el("div", { class: "row" }, el("code", { id: "screen-link" }, onscreen.link()), el("button", { onclick: () => copy(onscreen.link(), "Link copied.") }, "Copy link")),
      el("p", { class: onscreen.watching ? "" : "dim", id: "screen-open" }, onscreen.watching ? "It's open and working." : "Not open anywhere yet.")),
    part("2. Ask for things", "", el("div", { class: "box list" }, ['"Put a ten minute timer on screen, back in"', '"Put a death counter bottom left", then "add a death"', '"Show a message, new video tonight, for thirty seconds"', '"Clear the screen"'].map((t) => el("div", { class: "item", style: "min-height:52px" }, el("p", {}, t)))),
      el("p", { class: "dim" }, "For a picture, paste its link in the box on Home and say what to do with it."), el("div", { class: "row" }, el("button", { class: "ghost", onclick: attempt(async () => toast(await onscreen.show({ name: "test", kind: "message", text: "ISAC online", position: "middle", seconds: 6 }))) }, "Test it"))),
    list.length ? part("On screen now", "", el("div", { class: "box list" }, list.map((i) => el("div", { class: "item" }, el("p", {}, i.text || i.id, el("span", { class: "who" }, `${i.kind}, ${i.position}`)), el("button", { class: "link", onclick: attempt(async () => { await onscreen.remove(i.id); }) }, "Remove"))))) : null];
}
onscreen.onScreen(() => { if (inSettings("On screen")) draw(); });
setInterval(() => { if (inSettings("On screen")) onscreen.refresh().catch(() => {}); }, 4000);

// ---- Voice check: a few rounds of reading out loud, like setting up Siri ----
let lesson = null; // { i, words, got, ear, note }
function lessonWords() {
  const name = settings.wakePhrases[0] || "hey isaac", own = settings.commands.slice(0, 3).map((c) => c.name.replace(/_/g, " "));
  const game = [...new Set(settings.knowledge.match(/\b[A-Z][\w']+(?: [A-Z\d][\w']*)*/g) || [])].slice(0, 2);
  return [{ say: name, wake: true }, { say: name, wake: true }, { say: name, wake: true }, ...[...new Set([...own, "spin the wheel", "start a poll", "full screen cam", "clip that", "skip this song", ...(settings.socials.discord ? ["plug the Discord"] : []), ...game.map((g) => `switch to ${g}`)])].slice(0, 9).map((say) => ({ say }))];
}
async function startLesson() {
  if (!whisper.ready) throw new Error("Set up voice first, in Connections.");
  const wasOn = voice.listening; voice.stopListening();
  lesson = { i: 0, words: lessonWords(), got: [], wasOn, note: "" };
  try { lesson.ear = await openEar({ mic: settings.mic, hints: () => "", onTalking: () => {}, onPeek: () => {}, onText: (t) => lessonHeard(t), onFail: (e) => { endLesson(); toast(e.message); } }); } catch (e) { lesson = null; if (wasOn) voice.startListening(); throw e; }
  draw();
}
function lessonHeard(text) {
  if (!lesson || lesson.done || !norm(text)) return;
  const w = lesson.words[lesson.i], ok = w.wake ? voice.findWake(text) !== null : norm(fixWords(text)) === norm(w.say) || norm(text) === norm(w.say);
  const learnt = ok ? [] : w.wake ? [learnWake(text, w.say)].filter(Boolean).map((h) => ({ wake: h })) : learnWords(text, w.say).map(([h, m]) => ({ heard: h, meant: m }));
  if (!ok && !learnt.length && !w.again) { w.again = true; lesson.note = `He heard "${text.trim()}". Try that one again.`; return draw(); }
  lesson.got.push({ say: w.say, heard: text.trim(), ok, learnt }); lesson.note = ""; lesson.i++;
  if (lesson.i >= lesson.words.length) { lesson.done = true; lesson.ear.close(); } draw();
}
function endLesson(keep) {
  const l = lesson; lesson = null; if (!l) return; l.ear?.close();
  if (keep) { const all = l.got.flatMap((g) => g.learnt); save({ wakeHeard: [...new Set([...settings.wakeHeard, ...all.filter((x) => x.wake).map((x) => x.wake)])].slice(-12), mishears: { ...settings.mishears, ...Object.fromEntries(all.filter((x) => x.heard).map((x) => [x.heard, x.meant])) } }); toast("Saved. He knows your voice a bit better now."); }
  if (l.wasOn && !settings.standby) voice.startListening(); draw();
}
function lessonView() {
  if (!lesson) return part("Teach him your voice", "Read out about a dozen short phrases. He learns how your voice gets misheard, and corrects for it. Takes a minute.", el("div", { class: "row" }, el("button", { onclick: attempt(startLesson) }, "Start voice check"), settings.wakeHeard.length ? el("button", { class: "link", onclick: () => { save({ wakeHeard: [] }); draw(); toast("Forgotten."); } }, "Forget how I say his name") : null));
  if (!lesson.done) { const w = lesson.words[lesson.i]; return el("section", { class: "box now stack", id: "lesson", style: "text-align:center;padding:32px 20px" }, el("p", { class: "dim" }, `${lesson.i + 1} of ${lesson.words.length}. Say:`), el("h1", { role: "status" }, w.say.replace(w.wake ? /\b\w/g : /^./, (c) => c.toUpperCase())), lesson.note ? el("p", { class: "dim" }, lesson.note) : null, el("div", { class: "row", style: "justify-content:center" }, el("button", { class: "link", onclick: () => { lesson.i++; lesson.note = ""; if (lesson.i >= lesson.words.length) { lesson.done = true; lesson.ear.close(); } draw(); } }, "Skip"), el("button", { class: "link", onclick: () => endLesson() }, "Stop"))); }
  const right = lesson.got.filter((g) => g.ok).length, all = lesson.got.flatMap((g) => g.learnt);
  return el("section", { class: "box stack", id: "lesson" }, el("h2", {}, all.length ? `He got ${right} of ${lesson.got.length}, and learnt ${all.length} fix${all.length === 1 ? "" : "es"}` : `He got ${right} of ${lesson.got.length}. ${right === lesson.got.length ? "Nothing to fix." : "Nothing he could safely learn."}`),
    all.length ? el("div", { class: "list", style: "padding:0" }, all.map((x) => el("div", { class: "item" }, el("p", {}, `"${x.wake || x.heard}"`, el("span", { class: "who" }, x.wake ? "counts as his name" : `means "${x.meant}"`)), el("button", { class: "link", onclick: () => { for (const g of lesson.got) g.learnt = g.learnt.filter((y) => y !== x); draw(); } }, "Don't keep")))) : null,
    el("div", { class: "row" }, el("button", { onclick: () => endLesson(all.length > 0) }, all.length ? "Save" : "Done"), el("button", { class: "link", onclick: () => { endLesson(); startLesson().catch((e) => toast(e.message)); } }, "Go again")));
}
function voiceTab() {
  return [title("Voice"), lessonView(), el("div", { class: "two" }, el("label", {}, el("span", {}, "Microphone"), micPick()), el("label", {}, el("span", {}, "Listen"), pick("listenWhen", [["obs", "When OBS is open"], ["launch", "Whenever ISAC is open"], ["manual", "Only when I turn it on"]]))),
    listField("What you say to get his attention, separated by commas", "wakePhrases"),
    el("label", {}, el("span", {}, "Words he mishears, one per line"), el("textarea", { placeholder: "devision = Division\ntarkoff = Tarkov", value: Object.entries(settings.mishears).map(([a, b]) => `${a} = ${b}`).join("\n"), onchange: (e) => save({ mishears: Object.fromEntries(e.target.value.split("\n").map((l) => l.split("=").map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1])) }) }))];
}
// Offered as a one-press helper. Never added without the streamer pressing it.
const MAKER = "SamWoodhall";
async function addHelper(name) {
  const u = await twitch.lookUp(name);
  if (!settings.helpers.some((h) => h.id === u.id)) save({ helpers: [...settings.helpers, { id: u.id, login: u.login }] });
  draw(); toast(`${u.display_name} can now look after him.`);
}
function helpersTab() {
  return [title("Helpers", "People you trust to look after ISAC from your chat."),
    el("div", { class: "box list" }, settings.helpers.map((h) => el("div", { class: "item" }, el("p", {}, h.login), el("button", { class: "link", onclick: () => { save({ helpers: settings.helpers.filter((x) => x !== h) }); draw(); } }, "Remove"))),
      settings.helpers.some((h) => h.login === MAKER.toLowerCase()) ? null : el("div", { class: "item" }, el("p", {}, MAKER, el("span", { class: "who" }, "Set ISAC up for you")), el("button", { class: "ghost", onclick: attempt(() => addHelper(MAKER)) }, `Add ${MAKER}`))),
    el("form", { class: "ask", onsubmit: attempt((e) => addHelper(e.target.querySelector("input").value)) }, el("input", { placeholder: "Someone else's Twitch username", "aria-label": "Their Twitch username", maxLength: 30 }), el("button", {}, "Add")),
    el("p", { class: "dim" }, `They can type ${settings.chatWord} status, standby, wake, mic on, mic off, or run and a command name. They can't ban, raid, run ads, change your title or use your Claude.`)];
}
function aboutTab() {
  const field = (label, key, props) => el("label", {}, el("span", {}, label), el("input", { value: settings[key], ...props, onchange: (e) => { save({ [key]: e.target.value }); draw(); } }));
  return [title("About", window.isaacApp ? `Version ${about.version || ""}` : ""),
    el("div", { class: "box list" }, toggle("practice", "Practice mode: try things without touching Twitch", () => { settings.practice ? twitch.stopChat() : twitch.ready() ? twitch.startChat() : (save({ practice: true }), toast("Connect the bot account first.")); draw(); }),
      window.isaacApp ? el("label", { class: "check" }, el("span", {}, "Start with Windows"), el("input", { type: "checkbox", role: "switch", checked: about.startsWithWindows, onchange: attempt(async (e) => { about.startsWithWindows = await isaacApp.ask("startWithWindows", e.target.checked); }) })) : null,
      window.isaacApp ? el("div", { class: "item" }, el("p", {}, "Updates", el("span", { class: "who" }, update.problem || (update.stage === "latest" ? "You're up to date." : ["ready", "downloaded"].includes(update.stage) ? `Version ${update.version} is ready.` : "He checks when he opens, and always asks first."))), el("button", { class: "ghost", onclick: attempt(async () => { later = false; update = await isaacApp.ask("check"); draw(); drawUpdate(); if (update.stage === "latest") toast("You're up to date."); }) }, "Check now")) : null),
    window.isaacApp ? part("Something not working?", "Copy a report and send it to whoever set ISAC up. It has no passwords, logins or chat in it.",
      el("div", { class: "row" }, el("button", { onclick: attempt(async () => { toast("Measuring. This takes a few seconds."); const t = await report(); $("#report").textContent = t; await copy(t, "Report copied."); }) }, "Copy report")), el("pre", { id: "report", class: "dim small", style: "white-space:pre-wrap;margin:0;font-family:inherit" })) : null,
    window.isaacApp ? part("Your files", "Settings and commands are saved here, with dated backups. Updates never touch them.", el("div", { class: "row" }, el("code", {}, about.folder || "Documents"), el("button", { class: "ghost", onclick: () => isaacApp.ask("openFolder") }, "Open"), el("button", { class: "ghost", onclick: attempt(importOld) }, "Import old setup"))) : null,
    part("Look", "", el("div", { class: "two" }, field("Name", "name", { maxLength: 30 }), field("Colour", "accent", { type: "color" })))];
}
function preview() {
  if (!draft) return null;
  const { summary, check } = draft;
  return el("div", { class: "box stack" }, summary ? el("p", {}, summary) : null,
    check?.problems.length ? el("div", { class: "stack" }, el("p", {}, "This needs fixing before it can be added:"), el("ul", {}, check.problems.map((p) => el("li", {}, p))), el("div", { class: "row" }, el("button", { class: "ghost", onclick: () => copy("ISAC found problems with that pack. Please fix them and send the whole pack again:\n" + check.problems.join("\n"), "Copied. Paste it back to Claude.") }, "Copy problems for Claude"))) : null,
    ...(check && !check.problems.length ? [el("div", {}, check.changes.map((c) => el("div", { class: "change" }, el("p", { class: c.warn ? "flag" : "dim small" }, c.kind + (c.who && c.title.startsWith("!") ? `, chat trigger for ${{ viewer: "everyone", mod: "mods and you", streamer: "you only" }[c.who]}` : "")), el("h3", {}, c.title), el("p", {}, c.detail), c.steps ? el("ol", {}, c.steps.map((s) => el("li", {}, s))) : null))),
      el("div", { class: "row" }, el("button", { onclick: () => { installPack(check.pack); draft = null; draw(); warmUp(); toast("Added. It works straight away."); } }, "Add to ISAC"), el("button", { class: "link", onclick: () => { draft = null; draw(); } }, "Discard"))] : []));
}

let whisper = {}, following;
// While voice is being set up, shows how far it's got without redrawing what he's typing.
async function followWhisper() {
  clearTimeout(following);
  const before = JSON.stringify([whisper.installed, !!whisper.progress, whisper.ready]); whisper = await api("whisper").catch(() => whisper);
  const line = $("#voice-progress"); if (line) line.textContent = whisper.progress ? `${whisper.progress.label}: ${whisper.progress.pc}%` : whisper.problem || "";
  if (before !== JSON.stringify([whisper.installed, !!whisper.progress, whisper.ready])) {
    if (inSettings("Connections")) draw(); else drawStatus();
    if (whisper.ready && !voice.listening && !settings.standby && (settings.listenWhen === "launch" || (settings.listenWhen === "obs" && obs.obsState === "on"))) voice.startListening();
  }
  if (whisper.progress || (whisper.installed && !whisper.ready)) following = setTimeout(followWhisper, 1000);
}
// After pressing Sign in to Claude, notices by itself when he's done.
let claudeWait = 0;
async function followClaude() { claudeWait = Date.now() + 300000; while (Date.now() < claudeWait && !claude.ok) { await new Promise((r) => setTimeout(r, 4000)); const c = await api("claude?fresh").catch(() => claude); if (c.ok) { await checkClaude(true); toast("Claude's connected."); } } }
function micPick() {
  const s = el("select", { onchange: async (e) => { save({ mic: e.target.value }); if (voice.listening) { voice.stopListening(); setTimeout(voice.startListening, 400); } } }, el("option", { value: "" }, "This PC's default"));
  microphones().then((list) => { for (const m of list) s.append(el("option", { value: m.deviceId, selected: m.deviceId === settings.mic }, m.label || "Microphone")); });
  return s;
}
// What's connected and what's gone wrong. Never includes logins, what he said, or chat.
async function report() {
  about = await isaacApp.ask("about"); whisper = await api("whisper").catch(() => whisper);
  const yes = (v) => (v ? "yes" : "no"), hide = (t) => String(t).replace(/[A-Za-z0-9_-]{24,}/g, "[hidden]").replace(/([A-Z]:\\Users\\)[^\\]+/gi, "$1[name]").slice(0, 300);
  const use = await api("usage").catch(() => null);
  return [`ISAC ${about.version} on ${about.windows}, ${about.memory}`, `Claude: ${claude.ok ? "ready" : hide(claude.why)}`,
    `Twitch: app ID ${yes(twitch.clientId())}, bot ${yes(secrets.bot)}, channel ${yes(secrets.channel)}, main account ${yes(secrets.streamer)}, chat ${twitch.chatState}`,
    `OBS: ${obs.obsState}, address ${hide(settings.obsAddress)}, password saved ${yes(secrets.obsPassword)}${obs.obsProblem ? ", " + hide(obs.obsProblem) : ""}`,
    `Voice: set up ${yes(whisper.installed)}, ${whisper.kind === "gpu" ? "graphics card" : whisper.kind === "cpu" ? "processor" : "none"}, ready ${yes(whisper.ready)}, listening ${yes(voice.listening)}${whisper.why || whisper.problem ? ", " + hide(whisper.why || whisper.problem) : ""}`,
    `Settings: practice ${yes(settings.practice)}, standby ${yes(settings.standby)}, listens ${settings.listenWhen}, ${settings.commands.length} commands, ${Object.keys(settings.links || {}).length} links`,
    `Update: ${update.stage}${update.problem ? ", " + hide(update.problem) : ""}`, "", ...usageLines(use), "", "Recent errors:",
    ...(entries.filter((e) => e.kind === "error").slice(0, 15).map((e) => `${e.at.toLocaleTimeString("en-GB")} ${hide(e.text)}`)), ...(entries.some((e) => e.kind === "error") ? [] : ["none"])].join("\n");
}
function usageLines(u) {
  if (!u) return ["Speed: couldn't be measured"];
  const quick = (t) => (t ? `middle ${t.middle}ms, slowest ${t.slowest}ms, ${t.times} times` : "not used yet"), names = { app: "ISAC", speech: "Speech engine", claude: "Claude", spotify: "Spotify helper" };
  return [`Speed, since he opened ${u.openMinutes} min ago:`, `  Speech to text: ${quick(u.speech)}`, `  Claude choosing what to do: ${quick(u.claude)}`,
    `  Speech engine in the last ${u.recent.minutes} min: ${u.recent.times} times, working ${u.recent.busy}% of the time`,
    `What he uses (processor is the average since each part started, out of ${u.cores} threads, ${u.cpu}):`,
    ...(u.processes ? Object.entries(names).filter(([k]) => u.processes[k]).map(([k, n]) => `  ${n}: ${u.processes[k].mb}MB memory, ${u.processes[k].cpu}% processor${u.processes[k].gpu ? `, ${u.processes[k].gpu}MB graphics memory` : ""}`) : ["  Couldn't be measured"]),
    `Graphics card, everything on the PC right now: ${u.card ? `${u.card.name}, driver ${u.card.driver}, ${u.card.busy}% busy, ${u.card.used} of ${u.card.total}MB used` : "no NVIDIA card found"}`];
}
let about = {}, update = { stage: "none" }, later = false;
function drawUpdate() {
  const box = $("#update"), { stage, version, notes = [], pc, problem } = update; if (!box) return;
  if (later || !["ready", "downloading", "downloaded"].includes(stage)) return box.replaceChildren();
  box.replaceChildren(el("div", {}, el("div", { class: "stack" }, el("strong", {}, stage === "ready" ? `ISAC ${version} is ready` : stage === "downloading" ? `Downloading the update: ${pc || 0}%` : `ISAC ${version} is downloaded. He'll close for a few seconds to update.`),
    stage !== "downloading" && notes.length ? el("ul", {}, notes.map((n) => el("li", {}, n))) : null, problem ? el("span", { class: "warn" }, problem) : null),
    stage === "ready" ? el("button", { onclick: () => isaacApp.ask("download") }, "Update") : stage === "downloaded" ? el("button", { onclick: () => isaacApp.ask("restart") }, "Restart now") : null,
    stage === "downloading" ? null : el("button", { class: "ghost", onclick: () => { later = true; drawUpdate(); } }, stage === "ready" ? "Not now" : "When I next quit")));
}
async function test() {
  // Runs through what the bar does for one request.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await obs.overlay("state", { state: "listening" });
  for (const length of [3, 5, 4, 3, 5]) { await wait(350); await obs.overlay("word", { length }); }
  await wait(500); await obs.overlay("state", { state: "working", line: "Running a test" }); await wait(2500);
  await obs.overlay("state", { state: "done", line: "Test finished." });
}

// ---- Start ---------------------------------------------------------------
(async () => {
  try { await loadSettings(); } catch (e) { log("error", e.message); $("#view").append(el("p", {}, e.message)); return; }
  try { const kind = await twitch.finishLogin(); if (kind) { tab = "Settings"; toast(`${kind === "bot" ? "Bot" : "Main account"} connected.`); } } catch (e) { tab = "Settings"; toast(e.message); }
  if (window.isaacApp) { about = await isaacApp.ask("about"); update = about.update; isaacApp.onUpdate((u) => { const was = update.stage; update = u; drawUpdate(); if (was !== u.stage && inSettings("About") && !document.activeElement?.matches("input,textarea,select")) draw(); }); }
  draw(); drawUpdate(); followWhisper(); connectServer(); checkClaude(); twitch.checkLogins(); setInterval(() => { if (!settings.practice) twitch.checkLogins(); }, 3600000);
  // His commands are read each time ISAC opens, and every hour, so new ones just work.
  const readCommands = () => { if (settings.seChannel) stream.loadCommands().then(() => { warmUp(); if (inSettings()) draw(); }).catch((e) => log("info", e.message)); }; readCommands(); setInterval(readCommands, 3600000);
  onscreen.refresh().catch(() => {});
  twitch.startChat(); if (secrets.obsWanted) obs.startObs();
  if (settings.listenWhen === "launch" && !settings.standby) voice.startListening();
})();
