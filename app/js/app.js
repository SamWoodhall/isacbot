// The control panel: joins everything together and draws the three tabs.
import { settings, secrets, loadSettings, save, saveSecrets, onChange, onLog, log, api } from "./store.js";
import * as twitch from "./twitch.js";
import * as obs from "./obs.js";
import * as voice from "./voice.js";
import { microphones } from "./ear.js";
import { ACTIONS, rule, clean, song } from "./actions.js";
import { runAction, runCommand, runTrigger, commandRule, confirm, cancel, getPending, onPending } from "./runner.js";
import { ask, warmUp, addEvent } from "./brain.js";
import { answer, answerForChat, askFromChat, dismiss, questions, onQuestions, problemInNotes } from "./answers.js";
import { isHelper, helperAsks } from "./helpers.js";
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
const SECTIONS = { Connections: connections, Commands: commands, Voice: voiceTab, Helpers: helpersTab, About: aboutTab };
const go = (t, s) => { tab = t; if (s) section = s; draw(); window.scrollTo(0, 0); };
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
async function importOld() {
  const r = await isaacApp.ask("importOld"); if (!r) return;
  await loadSettings(); draw(); warmUp();
  const got = [r.commands && `${r.commands} command${r.commands === 1 ? "" : "s"}`, r.links && `${r.links} link${r.links === 1 ? "" : "s"}`, "your settings"].filter(Boolean);
  log("info", `Imported ${got.join(", ")}. Sign in to Twitch and add the OBS password again.`); go("Settings", "Connections"); toast(`Imported ${got.join(", ")}.`);
}
function home() {
  const input = el("input", { placeholder: "Or type it here", "aria-label": "Type a request", maxLength: 1000 });
  return el("div", { class: "gap" },
    firstTime() ? el("div", { class: "box now stack", id: "welcome" }, el("div", {}, el("h2", {}, "Let's get ISAC set up"), el("p", { class: "dim" }, window.isaacApp ? "Used him before? Import your old setup and it'll copy over your commands and settings." : "It takes a few minutes.")),
      el("div", { class: "row" }, el("button", { onclick: () => go("Settings", "Connections") }, "Start setup"), window.isaacApp ? el("button", { class: "ghost", onclick: attempt(importOld) }, "Import my old ISAC") : null)) : null,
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
    window.isaacApp ? el("div", { class: "box item" }, el("p", {}, "Used ISAC before?", el("span", { class: "who" }, "Choose your old folder to copy over your commands and settings. Optional.")), el("button", { class: "ghost", onclick: attempt(importOld) }, "Import old setup")) : null];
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
function voiceTab() {
  return [title("Voice"), el("div", { class: "two" }, el("label", {}, el("span", {}, "Microphone"), micPick()), el("label", {}, el("span", {}, "Listen"), pick("listenWhen", [["obs", "When OBS is open"], ["launch", "Whenever ISAC is open"], ["manual", "Only when I turn it on"]]))),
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
      el("div", { class: "row" }, el("button", { onclick: attempt(async () => { const t = await report(); $("#report").textContent = t; await copy(t, "Report copied."); }) }, "Copy report")), el("pre", { id: "report", class: "dim small", style: "white-space:pre-wrap;margin:0;font-family:inherit" })) : null,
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
  return [`ISAC ${about.version} on ${about.windows}, ${about.memory}`, `Claude: ${claude.ok ? "ready" : hide(claude.why)}`,
    `Twitch: app ID ${yes(twitch.clientId())}, bot ${yes(secrets.bot)}, channel ${yes(secrets.channel)}, main account ${yes(secrets.streamer)}, chat ${twitch.chatState}`,
    `OBS: ${obs.obsState}, address ${hide(settings.obsAddress)}, password saved ${yes(secrets.obsPassword)}${obs.obsProblem ? ", " + hide(obs.obsProblem) : ""}`,
    `Voice: set up ${yes(whisper.installed)}, ${whisper.kind === "gpu" ? "graphics card" : whisper.kind === "cpu" ? "processor" : "none"}, ready ${yes(whisper.ready)}, listening ${yes(voice.listening)}${whisper.why || whisper.problem ? ", " + hide(whisper.why || whisper.problem) : ""}`,
    `Settings: practice ${yes(settings.practice)}, standby ${yes(settings.standby)}, listens ${settings.listenWhen}, ${settings.commands.length} commands, ${Object.keys(settings.links || {}).length} links`,
    `Update: ${update.stage}${update.problem ? ", " + hide(update.problem) : ""}`, "", "Recent errors:",
    ...(entries.filter((e) => e.kind === "error").slice(0, 15).map((e) => `${e.at.toLocaleTimeString("en-GB")} ${hide(e.text)}`)), ...(entries.some((e) => e.kind === "error") ? [] : ["none"])].join("\n");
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
  twitch.startChat(); if (secrets.obsWanted) obs.startObs();
  if (settings.listenWhen === "launch" && !settings.standby) voice.startListening();
})();
