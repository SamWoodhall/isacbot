// Packs: how Claude customises Isaac without touching code.
// A pack is plain JSON. It is checked and previewed before anything changes.
import { ACTIONS, clean, rule, lowest } from "./actions.js";
import { commandRule } from "./runner.js";
import { settings, save, api } from "./store.js";
import { sceneNames } from "./obs.js";

const TEXT = { name: 30, knowledge: 6000, chatWord: 20 };
const NUMBERS = {};
const YESNO = ["chatConfirm"];
const LISTS = ["wakePhrases", "blockedWords"];

export function checkPack(input) {
  const problems = [], changes = [], out = { settings: {}, actions: {}, commands: [], remove: [] };
  let p = input;
  if (typeof p === "string") {
    try { p = JSON.parse(p.slice(p.indexOf("{"), p.lastIndexOf("}") + 1)); } catch { return { problems: ["That isn't a complete pack. Copy the whole code block from Claude."], changes, pack: null }; }
  }
  if (!p || typeof p !== "object" || p.isaacPack !== 1) return { problems: ['The pack needs "isaacPack": 1 at the top.'], changes, pack: null };

  for (const [k, v] of Object.entries(p.settings || {})) {
    if (TEXT[k] && typeof v === "string" && v.length <= TEXT[k]) out.settings[k] = v;
    else if (NUMBERS[k] && Number.isFinite(v) && v >= NUMBERS[k][0] && v <= NUMBERS[k][1]) out.settings[k] = v;
    else if (YESNO.includes(k) && typeof v === "boolean") out.settings[k] = v;
    else if (LISTS.includes(k) && Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === "string" && x.length < 60)) out.settings[k] = v;
    else if (k === "accent" && /^#[0-9a-f]{6}$/i.test(v)) out.settings[k] = v;
    else if (k === "mishears" && v && typeof v === "object" && !Array.isArray(v) && Object.entries(v).length <= 200 && Object.entries(v).every(([a, b]) => a.trim() && typeof b === "string" && a.length < 60 && b.length < 60)) out.settings[k] = v;
    else { problems.push(`Setting "${k}" isn't one a pack can change, or its value isn't valid.`); continue; }
    changes.push({ kind: "Setting", title: k, detail: Array.isArray(v) ? v.join(", ") : typeof v === "object" ? Object.entries(v).map(([a, b]) => `${a} = ${b}`).join(", ") : String(v) });
  }
  for (const [id, o] of Object.entries(p.actions || {})) {
    if (!ACTIONS[id]) { problems.push(`There's no action called "${id}".`); continue; }
    const c = {};
    if (typeof o?.on === "boolean") c.on = o.on;
    if (typeof o?.confirm === "boolean") c.confirm = o.confirm;
    out.actions[id] = c;
    changes.push({ kind: "Permission", title: ACTIONS[id].label, detail: Object.entries(c).map(([k, v]) => ({ on: v ? "switched on" : "switched off", confirm: v ? "asks first" : "doesn't ask first" })[k]).join(", ") || "no change", warn: true });
  }
  for (const n of p.remove || []) {
    if (!settings.commands.some((c) => c.name === n)) { problems.push(`There's no command called "${n}" to remove.`); continue; }
    out.remove.push(n); changes.push({ kind: "Remove", title: n, detail: "Deletes this command", warn: true });
  }
  for (const c of p.commands || []) {
    const at = `Command "${c?.name || "?"}"`, before = problems.length;
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(c?.name || "")) problems.push(`${at}: the name must be lowercase letters, numbers and underscores.`);
    if (!c?.description || typeof c.description !== "string") problems.push(`${at}: needs a description.`);
    if (c?.trigger && !/^![\w-]{1,24}$/.test(c.trigger)) problems.push(`${at}: the trigger must look like !word.`);
    if (c?.trigger && c.trigger.toLowerCase() === settings.chatWord.toLowerCase()) problems.push(`${at}: ${c.trigger} is already used to talk to Isaac.`);
    if (c?.who && !["viewer", "mod", "streamer"].includes(c.who)) problems.push(`${at}: who must be viewer, mod or streamer.`);
    if (!Array.isArray(c?.steps) || !c.steps.length || c.steps.length > 20) problems.push(`${at}: needs 1 to 20 steps.`);
    const lines = [], keys = Object.keys(c?.inputs || {});
    if (keys.some((k) => !/^\w{1,24}$/.test(k))) problems.push(`${at}: input names must be single words.`);
    for (const s of Array.isArray(c?.steps) ? c.steps : []) {
      if (typeof s?.wait === "number") { lines.push(`Wait ${s.wait} seconds`); continue; }
      if (!ACTIONS[s?.action]) { problems.push(`${at}: there's no action called "${s?.action}".`); continue; }
      const w = s.with || {};
      for (const k of Object.keys(w)) if (!ACTIONS[s.action].inputs[k]) problems.push(`${at}: ${s.action} has no input called "${k}".`);
      for (const [, k] of JSON.stringify(w).matchAll(/\{(\w+)\}/g)) if (k !== "user" && !keys.includes(k)) problems.push(`${at}: {${k}} isn't one of its inputs.`);
      if (!/\{\w+\}/.test(JSON.stringify(w))) { try { clean(s.action, w); } catch (e) { problems.push(`${at}: ${e.message}`); } }
      lines.push(ACTIONS[s.action].label + (Object.keys(w).length ? ": " + Object.values(w).map((v) => Array.isArray(v) ? v.join(" / ") : v).join(", ") : ""));
    }
    if (problems.length > before) continue;
    const tidy = { name: c.name, description: c.description.slice(0, 400), who: c.who || "streamer", confirm: !!c.confirm, inputs: c.inputs || {}, steps: c.steps };
    if (c.trigger) tidy.trigger = c.trigger;
    if (Number.isFinite(c.cooldown)) tidy.cooldown = Math.max(0, Math.min(3600, c.cooldown));
    out.commands.push(tidy);
    const r = commandRule(tidy);
    changes.push({ kind: settings.commands.some((x) => x.name === c.name) ? "Replace" : "New command", title: (c.trigger ? c.trigger + "  " : "") + c.name, detail: c.description, steps: lines, who: r.who, confirm: r.confirm });
  }
  const triggers = [...settings.commands.filter((c) => !out.remove.includes(c.name) && !out.commands.some((n) => n.name === c.name)), ...out.commands].map((c) => c.trigger?.toLowerCase()).filter(Boolean);
  triggers.filter((t, i) => triggers.indexOf(t) !== i).forEach((t) => problems.push(`${t} is used by two commands.`));
  if (!changes.length && !problems.length) problems.push("The pack doesn't change anything.");
  return { problems, changes, pack: out };
}
export function installPack(pack) {
  const actions = { ...settings.actions };
  for (const [id, o] of Object.entries(pack.actions)) actions[id] = { ...actions[id], ...o };
  const gone = new Set([...pack.remove, ...pack.commands.map((c) => c.name)]);
  save({ ...pack.settings, actions, commands: [...settings.commands.filter((c) => !gone.has(c.name)), ...pack.commands] });
}
export function exportPack() {
  const s = {};
  for (const k of [...Object.keys(TEXT), ...Object.keys(NUMBERS), ...YESNO, ...LISTS, "accent", "mishears"]) s[k] = settings[k];
  return { isaacPack: 1, settings: s, actions: settings.actions, commands: settings.commands };
}

export const catalogue = () => Object.entries(ACTIONS).map(([id, a]) => {
  const inputs = Object.entries(a.inputs).map(([k, f]) => `${k} (${f.type}${f.options ? ": " + f.options.join("|") : ""}${f.min !== undefined ? ` ${f.min}-${f.max}` : ""}${f.maxLen && f.type === "text" ? `, max ${f.maxLen} chars` : ""}${f.optional || f.fallback !== undefined ? ", optional" : ""}): ${f.about}`).join("; ");
  return `- ${id} [chat triggers: ${{ viewer: "anyone", mod: "mods and up", streamer: "streamer only" }[lowest(id)]}]: ${a.about}${inputs ? ` Inputs: ${inputs}` : ""}${rule(id).on ? "" : " SWITCHED OFF"}`;
}).join("\n");

// For a normal Claude chat. Claude Code should read CLAUDE.md instead.
export async function buildBrief() {
  const scenes = await sceneNames();
  return `# Isaac: brief for Claude

Isaac is a voice commander for a Twitch stream, running as a small app on the streamer's PC. The streamer says "${settings.wakePhrases[0]}" and asks for something. Claude works out what they want, Isaac does it through Twitch, OBS and the streamer's own tools, and one short confirmation goes in chat. Isaac makes no sound and doesn't hold conversations.

You are helping customise it by writing a PACK: one JSON code block the streamer pastes into Isaac's Customise tab, which checks and previews it before installing. Packs can't contain code.

Start by saying in two or three plain sentences what Isaac does and what you can change (what Isaac should know, wake phrases, colour, switches, custom commands). Then ask what they'd like. When you know, reply with one complete JSON pack containing ONLY what changes, plus one line on how to use it.

## Pack format
{
  "isaacPack": 1,
  "settings": { "knowledge": "..." },
  "actions": { "clip": { "on": true, "confirm": false } },
  "remove": ["old_command"],
  "commands": [
    {
      "name": "spin_wheel",
      "description": "Use when the streamer asks to spin the wheel. Claude reads this to decide when to run it.",
      "steps": [ { "action": "chat_command", "with": { "text": "!spin" } } ]
    },
    {
      "name": "boss_time",
      "description": "Use when a boss fight is starting.",
      "trigger": "!boss", "who": "mod", "cooldown": 15,
      "inputs": { "boss": "Name of the boss" },
      "steps": [
        { "action": "switch_scene", "with": { "scene": "Game" } },
        { "wait": 3 },
        { "action": "say", "with": { "text": "{boss} incoming. Wish us luck." } }
      ]
    }
  ]
}
Everything except "isaacPack" is optional.

## Rules
- Command names: lowercase letters, numbers, underscores.
- "trigger" is optional: a chat word like !boss that runs instantly without Claude. "who" (viewer, mod or streamer) says who may type it, and is raised automatically if a step needs more. Asking Isaac by voice is always streamer only.
- {name} inserts an input. {user} is whoever ran it. For a trigger with several inputs, people separate them with |.
- A command with the same name replaces the old one. "knowledge" and lists replace the whole value, so include what should stay.
- Settings a pack can change: ${[...Object.keys(TEXT), ...Object.keys(NUMBERS), ...YESNO, ...LISTS, "accent", "mishears"].join(", ")}. accent is a hex colour. mishears fixes speech recognition: { "heard": "meant" }.
- Never ask for passwords or logins.
- Connecting to other tools or changing the HUD needs the project folder: tell them to open it in the Claude desktop app's Code tab, where CLAUDE.md explains how.

## Actions available
${catalogue()}

## OBS scenes right now
${scenes.length ? scenes.join(", ") : "OBS isn't connected, so ask for exact scene names."}

## Links already set up
${Object.entries(settings.links || {}).map(([n, l]) => `- ${n}: ${l.about || ""}`).join("\n") || "None."}

## Current setup
${JSON.stringify(exportPack(), null, 1)}
`;
}

// "Ask for a change" on the Customise tab.
export async function draftPack(wish, trouble) {
  const out = await api("ask", {
    slot: "builder", model: settings.builderModel, fresh: !trouble,
    system: (await buildBrief()) + '\n\nYou are answering inside Isaac, so there is no conversation. Don\'t ask questions: choose sensible details. Return "summary" (one or two plain sentences on what you made and how to use it, or why it can\'t be done) and "pack" (the pack as JSON text, or an empty string if it can\'t be done).',
    schema: { type: "object", required: ["summary", "pack"], additionalProperties: false, properties: { summary: { type: "string" }, pack: { type: "string" } } },
    text: trouble ? `That pack had problems. Fix them and send the whole pack again:\n${trouble.join("\n")}` : wish,
  });
  if (!out.pack) return { summary: out.summary || "Claude couldn't make that one.", check: null };
  const check = checkPack(out.pack);
  if (check.problems.length && !trouble) return draftPack(wish, check.problems);
  return { summary: out.summary, check };
}
