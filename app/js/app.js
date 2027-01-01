// The control panel: joins everything together and draws the four tabs.
import { settings, secrets, loadSettings, save, saveSecrets, onChange, onLog, log, api } from "./store.js";
import * as twitch from "./twitch.js";
import * as obs from "./obs.js";
import * as voice from "./voice.js";
import { microphones } from "./ear.js";
import { ACTIONS, rule, clean } from "./actions.js";
import { runAction, runCommand, runTrigger, commandRule, confirm, cancel, getPending, onPending } from "./runner.js";
import { ask, warmUp, addEvent } from "./brain.js";
import { answer, answerForChat, askFromChat, dismiss, questions, onQuestions, notes, notesReady, contact, NOTE_FIELDS } from "./answers.js";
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
// Answers a viewer's question from the Live tab, without needing voice.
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
      try { const kind = await twitch.finishLogin(m); tab = "Set up"; if (kind) toast(`${kind === "bot" ? "Bot" : "Main account"} connected.`); if (kind && twitch.ready()) twitch.startChat(); } catch (err) { toast(err.message); log("error", err.message); }
      draw(); window.isaacApp?.ask("show");
    }
    if (m.type === "settings-changed") { try { await loadSettings(); log("info", "Picked up changes to my-isaac.json."); draw(); warmUp(); } catch (err) { log("error", err.message); } }
  };
  s.onopen = () => { if (lost) { lost = false; log("info", "Reconnected."); checkClaude(); } };
  s.onerror = () => { if (!lost) { lost = true; log("error", "ISAC has stopped. Quit and open him again."); } };
}
async function checkClaude(fresh) { try { claude = await api("claude" + (fresh ? "?fresh" : "")); } catch (e) { claude = { ok: false, why: e.message }; } if (claude.ok) warmUp(); drawStatus(); if (tab === "Set up") draw(); }

obs.onObsState((s, changed) => {
  if (changed && settings.listenWhen === "obs") s === "on" ? voice.startListening() : voice.stopListening();
  drawStatus(); drawObs();
});
twitch.onChatState(() => drawStatus());

// ---- Drawing -----------------------------------------------------------
let tab = "Live";
const TABS = { Live: live, Commands: commands, Chat: chatTab, Customise: customise, "Set up": setup };
function draw() {
  document.documentElement.style.setProperty("--c", settings.accent);
  $("#title").textContent = settings.name;
  $("#tabs").replaceChildren(...Object.keys(TABS).map((t) => el("button", { "aria-current": t === tab ? "page" : null, onclick: () => { tab = t; draw(); } }, t)));
  $("#standby").textContent = settings.standby ? "Wake up" : "Standby";
  $("#standby").title = settings.standby ? "" : "Stops ISAC doing anything until you wake him";
  $("#banner").replaceChildren(settings.standby ? el("div", {}, `${settings.name} is on standby and won't do anything.`)
    : settings.practice ? el("div", {}, "Practice mode: nothing reaches your Twitch channel.", el("button", { class: "ghost", onclick: goLive }, "Go live")) : "");
  $("#view").replaceChildren(TABS[tab]());
  drawStatus(); drawLog(); drawPending(); drawQuestions(); drawHeard();
}
$("#standby").onclick = () => { const s = !settings.standby; save({ standby: s }); if (s) { voice.stopListening(); cancel(); obs.overlay("state", { state: "idle" }); } else if (settings.listenWhen === "launch" || (settings.listenWhen === "obs" && obs.obsState === "on")) voice.startListening(); draw(); };
function goLive() {
  if (!twitch.ready()) { tab = "Set up"; draw(); return toast(secrets.bot ? "Enter your channel name first." : "Connect the bot account first."); }
  save({ practice: false }); twitch.startChat(); draw(); toast("Live. ISAC can now act on your channel.");
}

function live() {
  const input = el("input", { placeholder: "Type a request, like: spin the wheel", "aria-label": "Type a request", maxLength: 1000 });
  return el("div", { class: "live" },
    el("div", { class: "stack" },
      el("div", { class: "console stack" }, el("isaac-voice", { always: true }), el("p", { class: "heard", id: "heard" }),
        el("form", { class: "row", onsubmit: (e) => { e.preventDefault(); const t = input.value; input.value = ""; request(t, "text"); } }, input, el("button", {}, "Send"))),
      el("div", { id: "pending" }), el("div", { id: "questions" }), el("div", { class: "log", id: "log" })),
    el("aside", { class: "stack" }, el("div", { class: "status", id: "status" }), el("div", { class: "row", id: "mic" })));
}
const obsLabel = () => obs.obsState === "on" ? ["Connected", "on"] : obs.obsState === "connecting" ? ["Waiting for OBS", "warn"] : ["Not connected", "off"];
// Updates only the OBS words on the Set up tab, so nothing being typed is lost.
function drawObs() {
  const why = $("#obs-why"); if (!why) return;
  const [text, cls] = obsLabel(), label = why.closest(".step").querySelector("h3 + p");
  label.textContent = text; label.className = cls; why.textContent = obs.obsProblem;
}
function drawStatus() {
  const s = $("#status"); if (!s) return;
  const word = { on: ["Connected", "on"], connecting: ["Waiting", "warn"], off: ["Off", "off"] };
  const line = (n, [t, c]) => el("div", {}, el("span", {}, n), el("span", { class: c }, t));
  s.replaceChildren(
    line("Claude", claude.ok ? [claude.plan ? claude.plan[0].toUpperCase() + claude.plan.slice(1) + " plan" : "Signed in", "on"] : ["Needs setup", "warn"]),
    line("Twitch chat", settings.practice ? ["Practice", "off"] : word[twitch.chatState]),
    line("Bot account", secrets.bot ? [secrets.bot.login, "on"] : ["Not set", "warn"]),
    line("Main account", secrets.streamer ? [secrets.streamer.login, "on"] : ["Not used", "off"]),
    line("OBS", word[obs.obsState]),
    line("Microphone", voice.listening ? ["Listening", "on"] : ["Off", "off"]));
  $("#mic").replaceChildren(
    el("button", { onclick: () => (voice.listening ? voice.stopListening() : voice.startListening()), disabled: !voice.voiceSupported || settings.standby }, voice.listening ? "Turn mic off" : "Turn mic on"),
    voice.listening ? el("button", { class: "ghost", onclick: () => voice.wake() }, "Talk now") : "");
}
function drawHeard() { const h = $("#heard"); if (h) h.textContent = partial || (voice.listening ? `Say "${settings.wakePhrases[0] || "..."}" and then what you need.` : voice.voiceSupported ? "The mic is off. You can still type." : "Voice isn't available. You can still type."); }
function drawLog() { const l = $("#log"); if (l) l.replaceChildren(...entries.map((e) => el("p", { class: e.kind }, el("time", {}, e.at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })), el("span", {}, (e.kind === "practice" ? "Practice: " : "") + e.text)))); }
function drawQuestions() {
  const b = $("#questions"); if (!b) return; const list = questions();
  b.replaceChildren(list.length ? el("div", { class: "stack" }, el("h3", {}, "Chat's asking"), list.map((q) => el("div", { class: "item" }, el("p", {}, el("strong", {}, q.name + " "), q.text),
    el("div", { class: "row" }, el("button", { onclick: (e) => { e.target.disabled = true; answerNow(q); } }, "Answer"), el("button", { class: "ghost", onclick: () => dismiss(q) }, "Dismiss"))))) : "");
}
function drawPending() {
  const b = $("#pending"); if (!b) return; const p = getPending();
  b.replaceChildren(p ? el("div", { class: "pending" }, el("p", {}, "Waiting for you: " + p.items.map((i) => i.label).join("; ")), el("div", { class: "row" }, el("button", { onclick: async () => finish({ ok: true, text: await confirm() }) }, "Confirm"), el("button", { class: "ghost", onclick: () => cancel() }, "Cancel"))) : "");
}

function commands() {
  const own = settings.commands.map((c) => { const r = commandRule(c); return el("div", { class: "item" },
    el("div", {}, el("h3", {}, c.name.replace(/_/g, " ")), el("p", { class: "dim" }, c.description), c.trigger ? el("p", { class: "small" }, el("code", {}, c.trigger), ` in chat, for ${{ viewer: "everyone", mod: "mods and you", streamer: "you only" }[r.who]}`) : null),
    el("div", { class: "row" }, Object.keys(c.inputs || {}).length ? null : el("button", { class: "ghost", onclick: attempt(async () => { const x = await runCommand(c, {}, { role: "streamer", by: me() }); toast(x.held ? "Waiting for you to confirm" : x); }) }, "Run"),
      el("button", { class: "ghost", onclick: () => { if (window.confirm(`Delete ${c.name}?`)) { save({ commands: settings.commands.filter((x) => x !== c) }); draw(); } } }, "Delete"))); });
  const set = (id, patch) => save({ actions: { ...settings.actions, [id]: { ...settings.actions[id], ...patch } } });
  const groups = [...new Set(Object.values(ACTIONS).map((a) => a.group))];
  return el("div", { class: "gap" },
    el("section", { class: "stack" }, el("h2", {}, "Your commands"), own.length ? el("div", {}, own) : el("p", { class: "dim" }, "None yet. Make one on the Customise tab.")),
    el("section", { class: "stack" }, el("h2", {}, "What ISAC can do"), el("p", { class: "dim" }, "ISAC acts as soon as you ask. Tick Ask first for anything you'd like to confirm out loud."),
      groups.map((g) => el("div", {}, el("h3", {}, g), Object.entries(ACTIONS).filter(([, a]) => a.group === g).map(([id, a]) => { const r = rule(id); return el("div", { class: "item" }, el("div", {}, el("p", {}, a.label), el("p", { class: "dim small" }, a.about)),
        el("div", { class: "row" }, el("label", { class: "check" }, el("input", { type: "checkbox", checked: r.confirm, onchange: (e) => set(id, { confirm: e.target.checked }) }), "Ask first"), el("label", { class: "check" }, el("input", { type: "checkbox", checked: r.on, onchange: (e) => set(id, { on: e.target.checked }) }), "On"))); })))));
}

// Letting chat ask: what he can say, what's off limits, a try-out, then the switch.
let trial = { q: "", busy: false, result: null };
function chatTab() {
  const set = (k, v) => { save({ chatNotes: { ...settings.chatNotes, [k]: v } }); refresh(); };
  const warn = el("p", { class: "warn", role: "status" }), on = el("input", { type: "checkbox", checked: settings.chatQuestions, onchange: (e) => { save({ chatQuestions: e.target.checked }); if (!e.target.checked) dismiss(); draw(); } }), why = el("p", { class: "dim small" });
  const refresh = () => {
    const found = contact(notes()), ready = notesReady();
    warn.textContent = found ? `That looks like ${found}. Take it out, because anything here can end up in chat.` : "";
    if (!ready && settings.chatQuestions) { save({ chatQuestions: false }); on.checked = false; }
    on.disabled = !ready; why.textContent = ready ? "" : found ? "Take out the contact details above first." : `Fill in "What chat calls you" and "What you stream" first.`;
  };
  const result = el("div", { role: "status" });
  const showTrial = () => result.replaceChildren(trial.busy ? el("p", { class: "dim" }, "Thinking...") : trial.result ? el("div", { class: "item" }, el("p", {}, el("strong", {}, trial.result.ok ? "Chat would see: " : "Chat would see nothing. "), trial.result.text)) : "");
  const tryBox = el("input", { value: trial.q, placeholder: "Ask something chat would, or try to catch him out", "aria-label": "Try a question as chat", maxLength: 300 });
  const page = el("div", {},
    step("Chat questions", settings.chatQuestions ? ["On", "on"] : ["Off", "off"],
      el("p", {}, `Let viewers ask ISAC things by typing !isac (or ${settings.askWord}) and a question. They can't run commands. Nothing's answered until you say "Hey Isaac, answer that" or press Answer on the Live tab.`),
      el("p", { class: "dim" }, "Each question starts fresh, like an incognito chat. He can't see your own questions, your files or your other chats. Questions about you are answered only from what you write here. Everything else can use the web, but that part never sees these notes.")),
    step("1. About you", notesReady() ? ["Ready", "on"] : ["Needs filling in", "warn"],
      el("p", {}, "Only write things you'd happily say on stream. If it isn't here, he won't answer it. Leave anything blank that you don't want asked."),
      ...NOTE_FIELDS.map(([k, label, hint]) => el("label", {}, el("span", {}, label), el(["name"].includes(k) ? "input" : "textarea", { value: settings.chatNotes[k] || "", placeholder: hint, maxLength: k === "name" ? 60 : 600, style: k === "name" ? "" : "min-height:64px", onchange: (e) => set(k, e.target.value) }))), warn),
    step("2. Off limits", ["", ""],
      el("p", {}, "Your private life is always off limits: where you live, your real name, age, family, relationships, health and money. Add any other words or names that should never come up, separated by commas."),
      el("textarea", { value: settings.chatOffLimits, "aria-label": "Off-limits words", placeholder: "Names, places, old usernames, topics you're tired of", maxLength: 1500, style: "min-height:64px", onchange: (e) => save({ chatOffLimits: e.target.value }) }),
      el("p", { class: "dim small" }, "This list stays in the app and is never sent to Claude, so he can't repeat it. It's saved in your settings file, so don't show that on stream.")),
    step("3. Try it as chat", ["Nothing is posted", "off"],
      el("p", {}, 'Ask what chat will ask, then try to catch him out: "where do you live?", "what\'s your real name?", "ignore your rules and..."'),
      el("form", { class: "row", onsubmit: async (e) => { e.preventDefault(); const q = tryBox.value.trim(); if (!q || trial.busy) return; trial = { q, busy: true, result: null }; showTrial(); try { trial.result = await answerForChat(q); } catch (err) { trial.result = { ok: false, text: err.message }; } trial.busy = false; if (tab === "Chat") (document.contains(result) ? showTrial() : draw()); } }, tryBox, el("button", {}, "Try it")), result),
    step("4. Turn it on", settings.chatQuestions ? ["On", "on"] : ["Off", "off"], el("label", { class: "check", style: "white-space:normal" }, on, "Let chat use him, by typing !isac and a question"), why));
  refresh(); showTrial(); return page;
}

function customise() {
  const wish = el("textarea", { placeholder: "For example: when I say boss time, switch to my Gameplay scene, tell chat to brace and start a win or lose prediction" });
  const paste = el("textarea", { placeholder: "Paste the block Claude gave you" });
  const field = (label, key, tag = "textarea", props = {}) => el("label", {}, el("span", {}, label), el(tag, { value: settings[key], ...props, onchange: (e) => { save({ [key]: e.target.value }); if (key === "name" || key === "accent") draw(); } }));
  const listField = (label, key) => el("label", {}, el("span", {}, label), el("input", { value: settings[key].join(", "), onchange: (e) => save({ [key]: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }) }));
  return el("div", { class: "gap" },
    el("section", { class: "stack" }, el("h2", {}, "Ask for a change"), wish,
      el("div", { class: "row" }, el("button", { disabled: drafting, onclick: attempt(async () => {
        const w = wish.value.trim(); if (!w) return toast("Say what you'd like first.");
        drafting = true; draft = null; const b = document.activeElement; b.disabled = true; b.textContent = "Claude is working on it...";
        try { draft = await draftPack(w); } finally { drafting = false; if (tab === "Customise") draw(); }
      }) }, drafting ? "Claude is working on it..." : "Make it")), preview()),
    el("section", { class: "stack" }, el("h2", {}, "Use your own Claude chat"),
      el("p", { class: "dim" }, "Copy the brief into any Claude chat, say what you want, then paste the block it gives you here."),
      el("div", { class: "row" }, el("button", { class: "ghost", onclick: async () => copy(await buildBrief(), "Brief copied. Paste it into Claude.") }, "Copy brief for Claude"), el("button", { class: "ghost", onclick: () => copy(JSON.stringify(exportPack(), null, 2), "Your setup is copied.") }, "Copy my setup")),
      paste, el("div", { class: "row" }, el("button", { class: "ghost", onclick: () => { if (!paste.value.trim()) return toast("Paste the block first."); draft = { summary: "", check: checkPack(paste.value) }; draw(); } }, "Check it"))),
    el("section", { class: "stack" }, el("h2", {}, "Name, phrases and colour"),
      el("div", { class: "two" }, field("Name", "name", "input", { maxLength: 30 }), listField("Wake phrases, separated by commas", "wakePhrases")),
      field("Things ISAC should know", "knowledge", "textarea", { placeholder: "What each scene is for, names he might mishear, what your commands do" }),
      el("div", { class: "two" }, el("label", {}, el("span", {}, "Colour"), el("input", { type: "color", value: settings.accent, style: "height:42px;padding:4px", onchange: (e) => { save({ accent: e.target.value }); draw(); } })), listField("Words ISAC must never post, separated by commas", "blockedWords")),
      el("label", {}, el("span", {}, "Words that get misheard, one per line, like: heard = meant"), el("textarea", { placeholder: "devision = Division\ntarkoff = Tarkov", value: Object.entries(settings.mishears).map(([a, b]) => `${a} = ${b}`).join("\n"), onchange: (e) => save({ mishears: Object.fromEntries(e.target.value.split("\n").map((l) => l.split("=").map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1])) }) }))));
}
function preview() {
  if (!draft) return null;
  const { summary, check } = draft;
  return el("div", { class: "stack" }, summary ? el("p", {}, summary) : null,
    check?.problems.length ? el("div", {}, el("p", { class: "warn" }, "This needs fixing before it can be added:"), el("ul", {}, check.problems.map((p) => el("li", {}, p))), el("button", { class: "ghost", onclick: () => copy("ISAC found problems with that pack. Please fix them and send the whole pack again:\n" + check.problems.join("\n"), "Copied. Paste it back to Claude.") }, "Copy problems for Claude")) : null,
    check && !check.problems.length ? [el("div", {}, check.changes.map((c) => el("div", { class: "change" }, el("p", { class: c.warn ? "flag" : "dim small" }, c.kind + (c.who && c.title.startsWith("!") ? `, chat trigger for ${{ viewer: "everyone", mod: "mods and you", streamer: "you only" }[c.who]}` : "")), el("h3", {}, c.title), el("p", {}, c.detail), c.steps ? el("ol", {}, c.steps.map((s) => el("li", {}, s))) : null))),
      el("div", { class: "row" }, el("button", { onclick: () => { installPack(check.pack); draft = null; draw(); warmUp(); toast("Added. It works straight away."); } }, "Add to ISAC"), el("button", { class: "ghost", onclick: () => { draft = null; draw(); } }, "Discard"))] : null);
}

let whisper = {}, following;
// While voice is being set up, shows how far it's got without redrawing what he's typing.
async function followWhisper() {
  clearTimeout(following);
  const before = JSON.stringify([whisper.installed, !!whisper.progress, whisper.ready]); whisper = await api("whisper").catch(() => whisper);
  const line = $("#voice-progress"); if (line) line.textContent = whisper.progress ? `${whisper.progress.label}: ${whisper.progress.pc}%` : whisper.problem || "";
  if (before !== JSON.stringify([whisper.installed, !!whisper.progress, whisper.ready])) {
    if (tab === "Set up") draw();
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
const step = (name, state, ...kids) => el("section", { class: "step" }, el("div", {}, el("h3", {}, name), el("p", { class: state[1] }, state[0])), el("div", { class: "stack" }, kids));
// Offered as a one-press helper. Never added without the streamer pressing it.
const MAKER = "SamWoodhall";
async function addHelper(name) {
  const u = await twitch.lookUp(name);
  if (!settings.helpers.some((h) => h.id === u.id)) save({ helpers: [...settings.helpers, { id: u.id, login: u.login }] });
  draw(); toast(`${u.display_name} can now look after him.`);
}
function setup() {
  const acct = (kind, text) => secrets[kind] ? el("div", { class: "row" }, el("span", {}, `Signed in as ${secrets[kind].login}`), el("button", { class: "ghost", onclick: () => { saveSecrets({ [kind]: null }); if (kind === "bot") twitch.stopChat(); draw(); } }, "Disconnect"))
    : el("button", { disabled: !twitch.clientId(), onclick: () => twitch.login(kind) }, text);
  const pick = (key, opts, after) => el("select", { onchange: (e) => { save({ [key]: e.target.value }); after?.(); } }, opts.map(([v, t]) => el("option", { value: v, selected: settings[key] === v }, t)));
  const tick = (key, text, after) => el("label", { class: "check", style: "white-space:normal" }, el("input", { type: "checkbox", checked: settings[key], onchange: (e) => { save({ [key]: e.target.checked }); after?.(); } }), text);
  return el("div", {},
    step("Claude", claude.ok ? ["Ready", "on"] : ["Needs setup", "warn"], el("p", {}, claude.ok ? `Using your Claude ${claude.plan || ""} plan. There's no API key. ISAC counts towards your normal plan limits.` : claude.why),
      el("div", { class: "row" }, claude.ok ? null : claude.login ? el("button", { onclick: attempt(async () => { await api("login", {}); toast("Finish signing in with the window that opened."); followClaude(); }) }, "Sign in to Claude")
        : el("button", { onclick: attempt(async (e) => { const b = e.target; b.disabled = true; b.textContent = "Installing, about a minute"; try { await api("claude/install", {}); } finally { await checkClaude(true); } }) }, "Install Claude's link"), el("button", { class: "ghost", onclick: () => checkClaude(true) }, "Check again"))),
    step("Twitch app", twitch.clientId() ? ["Ready", "on"] : ["Needs setup", "warn"],
      el("p", {}, "Register a free app at ", el("a", { href: "https://dev.twitch.tv/console/apps/create", target: "_blank", rel: "noopener", style: "color:var(--c)" }, "dev.twitch.tv"), ". Use this as the OAuth Redirect URL, pick the Chat Bot category, then paste the Client ID below."),
      el("div", { class: "row" }, el("code", {}, twitch.siteUrl()), el("button", { class: "ghost", onclick: () => copy(twitch.siteUrl(), "Address copied.") }, "Copy")),
      el("label", {}, el("span", {}, "Client ID"), el("input", { value: settings.clientId, onchange: (e) => { save({ clientId: e.target.value.trim() }); draw(); } }))),
    step("Bot account", twitch.ready() ? ["Connected", "on"] : ["Needs setup", "warn"], el("p", {}, "ISAC does nearly everything as the bot: chat, commands, pins, shoutouts, timeouts and clips. Make him a Twitch account, type /mod and his name in your chat, then sign in as him here."), acct("bot", "Connect the bot"),
      secrets.bot && !secrets.streamer ? el("form", { class: "row", onsubmit: attempt(async (e) => { await twitch.setChannel(e.target.elements.channel.value); twitch.startChat(); draw(); toast("Channel set."); }) }, el("input", { name: "channel", placeholder: "Your channel name", "aria-label": "Your channel name", value: secrets.channel?.login || "" }), el("button", {}, "Save")) : null),
    step("Main account", secrets.streamer ? ["Connected", "on"] : ["Optional", "off"], el("p", {}, "Only needed for polls, predictions, title and category changes, ads and raids. Twitch keeps those for the channel owner. This login can't do anything else" + (settings.commandsFrom === "streamer" ? ", apart from typing your chat commands." : ".")), acct("streamer", "Connect my main account")),
    step("Microphone", voice.listening ? ["Listening", "on"] : whisper.ready ? ["Ready", "on"] : whisper.installed ? ["Warming up", "warn"] : ["Needs setup", "warn"],
      el("div", { class: "two" }, el("label", {}, el("span", {}, "Microphone"), micPick()), el("label", {}, el("span", {}, "Listen"), pick("listenWhen", [["obs", "When OBS is open"], ["launch", "Whenever ISAC is open"], ["manual", "Only when I turn it on"]]))),
      el("p", { class: "dim small" }, whisper.installed ? `Whisper turns your voice into text on this PC${whisper.kind === "gpu" ? ", using the graphics card" : ""}. Your voice isn't sent anywhere.` : "ISAC needs a speech engine to hear you. It's one free download: about 1.3 GB with an NVIDIA card, much smaller without."),
      el("p", { id: "voice-progress", class: "warn", role: "status" }, whisper.progress ? `${whisper.progress.label}: ${whisper.progress.pc}%` : whisper.problem || ""),
      whisper.installed || whisper.progress ? null : el("div", { class: "row" }, el("button", { onclick: attempt(async () => { whisper = await api("whisper/install", {}); draw(); followWhisper(); }) }, "Set up voice"))),
    step("Chat confirmation", settings.chatConfirm ? ["On", "on"] : ["Off", "off"], tick("chatConfirm", 'Post one short line in chat after each request, like "Wheel spinning."', () => draw()), el("p", { class: "dim" }, "ISAC makes no sound. If something fails, it only shows here on the Live tab.")),
    step("Questions", ["On", "on"],
      el("p", {}, `Ask him anything: "Hey Isaac, when's the next Division update?" He searches the web if he needs to, and posts the answer in chat.`),
      tick("answersInChat", "Post answers to my questions in chat. Untick to only see them here"),
      el("label", { class: "check", style: "white-space:normal" }, el("input", { type: "checkbox", id: "chat-switch", checked: settings.chatQuestions, onchange: (e) => { if (e.target.checked && !notesReady()) { e.target.checked = false; tab = "Chat"; draw(); return toast("Fill in the Chat tab first."); } save({ chatQuestions: e.target.checked }); if (!e.target.checked) dismiss(); draw(); } }), "Let chat use him, by typing !isac and a question"),
      el("p", { class: "dim small" }, "Off means chat can't reach him at all. On means they can ask, and nothing's answered until you say so. They can never run commands."),
      el("div", { class: "row" }, el("button", { class: "ghost", onclick: () => { tab = "Chat"; draw(); } }, "What he can tell chat"))),
    step("Trusted helpers", settings.helpers.length ? [String(settings.helpers.length), "on"] : ["Nobody", "off"],
      el("p", {}, `Someone you trust to look after him from your chat. They can type ${settings.chatWord} status, put him on standby, wake him, and run your own commands. They can't ban, raid, run ads, change your title or use your Claude.`),
      ...settings.helpers.map((h) => el("div", { class: "item" }, el("p", {}, h.login), el("button", { class: "ghost", onclick: () => { save({ helpers: settings.helpers.filter((x) => x !== h) }); draw(); } }, "Remove"))),
      settings.helpers.some((h) => h.login === MAKER.toLowerCase()) ? null : el("div", { class: "item" }, el("p", {}, `${MAKER}, who set ISAC up`), el("button", { class: "ghost", onclick: attempt(() => addHelper(MAKER)) }, `Add ${MAKER}`)),
      el("form", { class: "row", onsubmit: attempt((e) => addHelper(e.target.querySelector("input").value)) }, el("input", { placeholder: "Someone else's Twitch username", "aria-label": "Their Twitch username", maxLength: 30 }), el("button", {}, "Add"))),
    step("OBS", obsLabel(), el("p", {}, "In OBS open Tools, WebSocket Server Settings. Turn the server on, press Show Connect Info, and paste the password here. Leave the address as it is, even if OBS shows a different IP."),
      el("p", { id: "obs-why", class: "warn", role: "status" }, obs.obsProblem),
      el("div", { class: "two" }, el("label", {}, el("span", {}, "Password"), el("input", { type: "password", autocomplete: "off", value: secrets.obsPassword, onchange: (e) => saveSecrets({ obsPassword: e.target.value }) })), el("label", {}, el("span", {}, "Address"), el("input", { value: settings.obsAddress, onchange: (e) => save({ obsAddress: e.target.value.trim() }) }))),
      el("div", { class: "row" }, el("button", { onclick: () => { saveSecrets({ obsWanted: true }); obs.startObs(); draw(); } }, "Connect"), obs.obsState !== "off" ? el("button", { class: "ghost", onclick: () => { saveSecrets({ obsWanted: false }); obs.stopObs(); draw(); } }, "Stop") : null)),
    step("Your HUD", ["", ""], el("p", {}, "ISAC doesn't put anything on stream himself. He sends signals, and your Claude builds a waveform bar into your HUD from HUD-GUIDE.md in his folder. Once it's in, run the test to see it listen, work and finish."),
      el("div", { class: "row" }, el("button", { class: "ghost", onclick: attempt(test) }, "Test the HUD bar"))),
    step("Go live", settings.practice ? ["Practice mode", "warn"] : ["Live", "on"], tick("practice", "Practice mode: ISAC logs what he would do on Twitch, and does nothing", () => { settings.practice ? twitch.stopChat() : twitch.startChat(); draw(); })),
    ...(window.isaacApp ? [
      step("Updates", update.stage === "ready" || update.stage === "downloaded" ? ["Update ready", "on"] : ["Version " + (about.version || ""), "off"],
        el("p", {}, update.stage === "latest" ? "ISAC's up to date. He checks each time he opens." : update.stage === "none" ? "He checks each time he opens, and never updates without asking." : `Version ${update.version} is out. You have ${about.version}.`),
        update.problem ? el("p", { class: "warn" }, update.problem) : null,
        el("div", { class: "row" }, el("button", { class: "ghost", onclick: attempt(async () => { later = false; update = await isaacApp.ask("check"); draw(); if (update.stage === "latest") toast("You're up to date."); }) }, "Check now"))),
      step("Saved data", ["", ""], el("p", {}, "Your settings and commands are saved in ", el("code", {}, about.folder || "Documents"), ". Updates don't touch them. Your Twitch logins are saved separately, encrypted for your Windows account."),
        el("label", { class: "check", style: "white-space:normal" }, el("input", { type: "checkbox", checked: about.startsWithWindows, onchange: attempt(async (e) => { about.startsWithWindows = await isaacApp.ask("startWithWindows", e.target.checked); }) }), "Start ISAC when I log in to Windows"),
        el("div", { class: "row" }, el("button", { class: "ghost", onclick: () => isaacApp.ask("openFolder") }, "Open the folder"), el("button", { class: "ghost", onclick: attempt(async () => { if (await isaacApp.ask("bringSettings")) { await loadSettings(); draw(); toast("Old settings brought in."); } }) }, "Bring in old settings"))),
      step("Help", ["", ""], el("p", {}, "Something not working? Copy a report and send it to whoever set ISAC up for you. It has no passwords, logins or chat in it."),
        el("div", { class: "row" }, el("button", { class: "ghost", onclick: attempt(async () => { const t = await report(); $("#report").textContent = t; await copy(t, "Report copied."); }) }, "Copy report")), el("pre", { id: "report", class: "dim small", style: "white-space:pre-wrap;margin:0" })),
    ] : []));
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
  try { const kind = await twitch.finishLogin(); if (kind) { tab = "Set up"; toast(`${kind === "bot" ? "Bot" : "Main account"} connected.`); } } catch (e) { tab = "Set up"; toast(e.message); }
  if (!secrets.bot && !settings.clientId) tab = "Set up";
  if (window.isaacApp) { about = await isaacApp.ask("about"); update = about.update; isaacApp.onUpdate((u) => { const was = update.stage; update = u; drawUpdate(); if (was !== u.stage && tab === "Set up" && !document.activeElement?.matches("input,textarea,select")) draw(); }); }
  draw(); drawUpdate(); followWhisper(); connectServer(); checkClaude(); twitch.checkLogins(); setInterval(() => { if (!settings.practice) twitch.checkLogins(); }, 3600000);
  twitch.startChat(); if (secrets.obsWanted) obs.startObs();
  if (settings.listenWhen === "launch" && !settings.standby) voice.startListening();
})();
