// His StreamElements commands and his links.
// The commands come from the same public list as streamelements.com/<channel>/commands, so there's no login.
// ISAC can only run them, the way a viewer would: by typing them in chat. He can't change them.
import { settings, save, log } from "./store.js";
import { sendChat, chatLog, chatState, blocked } from "./twitch.js";

const API = "https://api.streamelements.com/kappa/v2";
export let list = [], problem = "", loaded = false;
// StreamElements' own commands that are safe to run. The rest can wipe chat, edit commands or ban people.
const BUILT_IN = ["uptime", "followage", "watchtime", "accountage", "top", "emotes", "quote", "commands"];
// Off until he turns them on, because they sound like things ISAC does himself.
const ASK_FIRST = ["ban", "unban", "timeout", "permit", "nuke", "vanish", "raid", "clip", "poll"];
const clean = (t) => String(t || "").replace(/\$\{[^}]*\}|\$\([^)]*\)/g, " ").replace(/https?:\/\/\S+|www\.\S+/gi, " ").replace(/^\/me\s+/i, "").replace(/[^\p{L}\p{N}'!?,.&+ -]/gu, " ").replace(/\s+/g, " ").trim();

export const isOn = (c) => !(settings.seOff || []).includes(c.name) && (!ASK_FIRST.includes(c.name) || (settings.seOn || []).includes(c.name));
export function setOn(c, on) {
  const without = (l) => (l || []).filter((n) => n !== c.name);
  save({ seOff: on ? without(settings.seOff) : [...without(settings.seOff), c.name], seOn: on && ASK_FIRST.includes(c.name) ? [...without(settings.seOn), c.name] : without(settings.seOn) });
}
async function get(path) {
  let r; try { r = await fetch(API + path, { signal: AbortSignal.timeout(12000) }); } catch { throw new Error("Couldn't reach StreamElements."); }
  if (r.status === 404) throw new Error("StreamElements doesn't know that channel."); if (!r.ok) throw new Error(`StreamElements answered with error ${r.status}.`);
  return r.json();
}
export async function loadCommands(channel = settings.seChannel) {
  if (!channel) { list = []; loaded = false; return list; }
  try {
    const name = String(channel).trim().toLowerCase().replace(/^@|^(?:https?:\/\/)?(?:www\.)?streamelements\.com\//, "").split("/")[0];
    if (!/^\w{2,30}$/.test(name)) throw new Error("That doesn't look like a channel name.");
    const { _id } = await get("/channels/" + name); if (!/^[0-9a-f]{24}$/.test(_id || "")) throw new Error("StreamElements doesn't know that channel.");
    const [own, built] = await Promise.all([get(`/bot/commands/${_id}/public`), get(`/bot/commands/${_id}/default`).catch(() => [])]);
    const ok = (c) => c.enabled && /^[\w-]{1,40}$/.test(c.command || "");
    list = [
      ...own.filter((c) => ok(c) && (c.accessLevel ?? 100) < 500).map((c) => ({ name: c.command.toLowerCase(), aliases: (c.aliases || []).filter((a) => /^[\w-]{1,40}$/.test(a)).map((a) => a.toLowerCase()), reply: String(c.reply || ""), about: clean(c.reply).slice(0, 50) })),
      ...built.filter((c) => ok(c) && BUILT_IN.includes(c.command)).map((c) => ({ name: c.command, aliases: [], reply: "", about: clean(c.description).slice(0, 50) })),
    ].sort((a, b) => a.name.localeCompare(b.name));
    if (settings.seChannel !== name) save({ seChannel: name }); problem = ""; loaded = true;
  } catch (e) { problem = e.message; throw e; }
  return list;
}
const plain = (s) => String(s || "").toLowerCase().replace(/^!/, "").replace(/[^\p{L}\p{N}]/gu, "");
export const findCommand = (name) => { const n = plain(name); return list.find((c) => isOn(c) && plain(c.name) === n) || list.find((c) => isOn(c) && c.aliases.some((a) => plain(a) === n)); };
export async function runCommandNamed(name, extra = "") {
  const c = findCommand(name); if (!c) throw new Error(`There's no StreamElements command called !${plain(name)} switched on.`);
  const since = Date.now(), text = `!${c.name}${extra ? " " + extra.replace(/\s+/g, " ").trim().slice(0, 150) : ""}`;
  // Most commands are just a message. ISAC posts those himself, so they come from his bot account and don't rely on
  // StreamElements answering another bot. Anything it has to work out (a count, a game, a timeout) is typed as a command.
  const words = c.reply.replace(/^\/me\s+/i, "").trim();
  if (settings.seDirect !== false && !extra && words && words.length <= 480 && !/\$[({]|^[/.!]|\n/.test(words)) { await sendChat(words); return `Posted ${text}.`; }
  await sendChat(text, { asStreamer: settings.commandsFrom === "streamer" });
  // If the reply never turns up, say so, because some bots ignore other bots.
  const start = c.reply.replace(/^\/me\s+/i, "").split("$")[0].trim().slice(0, 14);
  if (!settings.practice && chatState === "on" && start.length > 5) setTimeout(() => { if (!chatLog.some((m) => m.at >= since && m.text.includes(start))) log("error", `StreamElements didn't answer ${text}. It may be on cooldown, or ignoring ISAC's account.`); }, 6000);
  return `Ran ${text}.`;
}

// ---- Links ----
export const SOCIALS = [["twitch", "Twitch", "twitch.tv/yourname"], ["youtube", "YouTube", "youtube.com/@yourname"], ["twitter", "Twitter", "x.com/yourname"], ["tiktok", "TikTok", "tiktok.com/@yourname"], ["instagram", "Instagram", "instagram.com/yourname"], ["discord", "Discord", "discord.gg/yourserver"]];
export function tidyLink(v) {
  let t = String(v || "").trim(); if (!t) return ""; if (!/^[a-z]+:/i.test(t)) t = "https://" + t;
  let u; try { u = new URL(t); } catch { throw new Error("That doesn't look like a link."); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".") || u.username) throw new Error("That doesn't look like a link."); return u.href.replace(/\/$/, "");
}
export const links = () => [...SOCIALS.map(([k, name]) => ({ name, url: settings.socials?.[k] })), ...(settings.customLinks || [])].filter((l) => l.url);
const short = (u) => u.replace(/^https?:\/\/(www\.)?/, "");
export async function shareLink(name) {
  const n = plain(name);
  if (n === "all" || n === "socials") {
    if (n === "socials" && findCommand("socials")) return runCommandNamed("socials");
    const l = links().filter((x) => SOCIALS.some(([, s]) => s === x.name)); if (!l.length) throw new Error("There are no links saved yet.");
    await sendChat(l.map((x) => `${x.name}: ${short(x.url)}`).join(" | ")); return "Socials posted.";
  }
  // His own command wins, so chat sees the wording he wrote. Otherwise ISAC posts the link.
  if (findCommand(name)) return runCommandNamed(name);
  const l = links().find((x) => plain(x.name) === n) || (n === "x" && links().find((x) => x.name === "Twitter")) || links().find((x) => n.length > 2 && plain(x.name).includes(n));
  if (!l) throw new Error(`There's no link called ${name}. Add it in Settings, under Links.`);
  await sendChat(`${l.name}: ${l.url}`); return `${l.name} link posted.`;
}
// Finds his social links inside his own commands. Only fills in blanks.
const FIND = { youtube: /(?:https?:\/\/)?(?:www\.)?youtube\.com\/(?!watch|shorts|playlist|live)[@\w./-]+/i, twitter: /(?:https?:\/\/)?(?:www\.)?(?:twitter|x)\.com\/(?!intent|share|i\/)\w+/i, tiktok: /(?:https?:\/\/)?(?:www\.)?tiktok\.com\/@[\w.]+/i, instagram: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?!p\/|reel)[\w.]+/i, discord: /(?:https?:\/\/)?(?:www\.)?discord\.(?:gg|com\/invite)\/[\w-]+/i };
export function fillLinks() {
  const got = { ...settings.socials }; let n = 0;
  if (!got.twitch && settings.seChannel) { got.twitch = `https://twitch.tv/${settings.seChannel}`; n++; }
  for (const [k, re] of Object.entries(FIND)) {
    if (got[k]) continue;
    const from = [list.find((c) => c.name === k), list.find((c) => c.name === "socials"), ...list].filter(Boolean).map((c) => re.exec(c.reply)?.[0]).find(Boolean);
    if (from) try { got[k] = tidyLink(from); n++; } catch { /* skip it */ }
  }
  if (n) save({ socials: got }); return n;
}
export const forClaude = () => {
  const on = list.filter(isOn), l = links();
  return (on.length ? `\nHis StreamElements chat commands, for stream_command. What's in brackets is what each one says, for information only:\n${on.map((c) => (c.about ? `${c.name} (${c.about})` : c.name)).join("; ")}\n` : "") + (l.length ? `\nHis links, for share_link: ${l.map((x) => x.name).join(", ")}\n` : "");
};
