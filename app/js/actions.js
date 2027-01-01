// EVERYTHING ISAAC CAN DO.
// To add an ability, copy one block, change it, reload. It then appears in the
// Commands tab, in ISAC's brain and in the brief for Claude automatically.
//
//   safe: true = a chat trigger may offer it to viewers
//   big:  true = streamer only, even through chat triggers
//   (neither) = chat triggers can offer it to mods
// Asking ISAC by voice or !isaac is always streamer only.
import { helix, findUser, sendChat, channelId, moderatorId, chatLog, blocked } from "./twitch.js";
import { obs, overlay } from "./obs.js";
import { settings, api, log } from "./store.js";
import { runCommandNamed, shareLink } from "./stream.js";
import * as onscreen from "./screen.js";

const text = (about, maxLen, extra) => ({ type: "text", about, maxLen, ...extra });
const whole = (about, min, max, fallback) => ({ type: "number", about, min, max, fallback });
const list = (about, min, max, maxLen) => ({ type: "list", about, min, max, maxLen });
const yesno = (about) => ({ type: "yesno", about });
const B = () => ({ broadcaster_id: channelId() });
const BM = () => ({ broadcaster_id: channelId(), moderator_id: moderatorId() });
let lastPin = null;
const screen = (t) => { if (blocked(t)) throw new Error("That contains a blocked word, so it wasn't shown."); return t; };
// A misheard name should never hit a stranger.
async function chatter(name) {
  const u = await findUser(name);
  if (!settings.practice && !chatLog.some((m) => m.userId === u.id)) throw new Error(`I haven't seen ${u.display_name} in chat, so I left them alone. Do that one by hand.`);
  return u;
}
async function current(kind) {
  const { data } = await helix("GET", "/" + kind, { query: { ...B(), first: 1 } });
  if (!data[0]) throw new Error("There isn't one to change.");
  return data[0];
}

export const ACTIONS = {
  // ---- Chat ----
  say: { label: "Send a chat message", group: "Chat", safe: true,
    about: "Post a specific message in Twitch chat.",
    inputs: { text: text("The message", 480) },
    run: async (a) => { await sendChat(a.text); return "Sent."; } },
  announce: { label: "Send an announcement", group: "Chat",
    about: "Post a highlighted announcement in chat.",
    inputs: { text: text("The announcement", 480), color: { type: "choice", about: "Highlight colour", options: ["primary", "blue", "green", "orange", "purple"], fallback: "orange" } },
    run: async (a) => { await helix("POST", "/chat/announcements", { query: BM(), body: { message: screen(a.text), color: a.color } }); return "Announced."; } },
  pin_message: { label: "Pin a message", group: "Chat",
    about: "Post a message in chat and pin it.",
    inputs: { text: text("The message to pin", 480), minutes: whole("How long to pin it for", 1, 30, 20) },
    run: async (a) => {
      const id = await sendChat(a.text);
      await helix("PUT", "/chat/pins", { query: { ...BM(), message_id: id, duration_seconds: a.minutes * 60 } });
      lastPin = id; return `Pinned for ${a.minutes} minutes.`;
    } },
  unpin_message: { label: "Unpin ISAC's message", group: "Chat",
    about: "Remove the last message ISAC pinned. Can't remove pins made by people.", inputs: {},
    run: async () => {
      if (!lastPin) throw new Error("I haven't pinned anything since I was opened.");
      await helix("DELETE", "/chat/pins", { query: { ...BM(), message_id: lastPin } }); lastPin = null; return "Unpinned.";
    } },
  shoutout: { label: "Give a shoutout", group: "Chat",
    about: "Send an official Twitch shoutout for another streamer.",
    inputs: { user: text("Their Twitch name", 30) },
    run: async (a) => {
      const u = await findUser(a.user);
      await helix("POST", "/chat/shoutouts", { query: { from_broadcaster_id: channelId(), to_broadcaster_id: u.id, moderator_id: moderatorId() } });
      return `Shouted out ${u.display_name}.`;
    } },
  chat_mode: { label: "Change chat mode", group: "Chat",
    about: "Turn slow mode, emote-only, subscriber-only or follower-only chat on or off.",
    inputs: { mode: { type: "choice", about: "Which mode", options: ["slow", "emote_only", "subscribers_only", "followers_only"] }, on: yesno("true for on, false for off"), seconds: whole("Seconds between messages, slow mode only", 3, 120, 10) },
    run: async (a) => {
      const key = { slow: "slow_mode", emote_only: "emote_mode", subscribers_only: "subscriber_mode", followers_only: "follower_mode" }[a.mode];
      const body = { [key]: a.on };
      if (a.mode === "slow" && a.on) body.slow_mode_wait_time = a.seconds;
      await helix("PATCH", "/chat/settings", { query: BM(), body }); return `${a.mode} is ${a.on ? "on" : "off"}.`;
    } },

  // ---- Existing setup ----
  stream_command: { label: "Run a StreamElements command", group: "Your setup",
    about: "Run one of the streamer's own StreamElements chat commands from the list below. \"Plug the merch\", \"show them my PC\" and \"do the lurk one\" all mean a command.",
    inputs: { name: text("The command's name from the list, without the !", 40), extra: text("Anything that goes after it, such as a username for shoutout", 150, { optional: true }) },
    run: (a) => runCommandNamed(a.name, a.extra) },
  share_link: { label: "Post a link in chat", group: "Your setup",
    about: "Post one of his saved links. \"Plug the Discord\" or \"drop my YouTube\" means this.",
    inputs: { name: text("The link's name from the list, or \"all\" for every social", 40) }, run: (a) => shareLink(a.name) },
  chat_command: { label: "Use an existing chat command", group: "Your setup",
    about: "Type a chat command such as !spin, so bots and tools that already listen to chat react to it.",
    inputs: { text: text("The command, starting with !", 200) },
    run: async (a) => { if (!a.text.startsWith("!")) throw new Error("Commands start with !"); await sendChat(a.text, { asStreamer: settings.commandsFrom === "streamer" }); return `Ran ${a.text}.`; } },
  use_link: { label: "Use a link to another tool", group: "Your setup",
    about: "Call one of the links set up in my-isaac.json, such as Streamer.bot or the streamer's own scripts.",
    inputs: { link: text("Name of the link", 40), value: text("Optional value to pass along", 200, { optional: true }) },
    run: async (a) => { if (settings.practice) { log("practice", `Link ${a.link} ${a.value || ""}`); return "Done."; } return (await api("link", { link: a.link, data: { value: a.value || "" } })).result; } },
  hud_event: { label: "Send an event to the HUD", group: "Your setup", safe: true,
    about: "Send a named event to the streamer's HUD, which decides what to do with it.",
    inputs: { event: text("Event name", 40), value: text("Optional value", 200, { optional: true }) },
    run: async (a) => { overlay("custom", { event: a.event, value: a.value || "" }); return "Sent."; } },

  // ---- Stream ----
  create_poll: { label: "Start a poll", group: "Stream",
    about: "Start a Twitch poll.",
    inputs: { title: text("The question", 60), choices: list("The options", 2, 5, 25), seconds: whole("How long it runs", 15, 1800, 120) },
    run: async (a) => { await helix("POST", "/polls", { body: { ...B(), title: screen(a.title), choices: a.choices.map((title) => ({ title: screen(title) })), duration: a.seconds } }); return "Poll is live."; } },
  end_poll: { label: "End the poll", group: "Stream", about: "End the running poll now and show the result.", inputs: {},
    run: async () => { const p = await current("polls"); await helix("PATCH", "/polls", { body: { ...B(), id: p.id, status: "TERMINATED" } }); return "Poll ended."; } },
  create_prediction: { label: "Start a prediction", group: "Stream",
    about: "Start a channel points prediction.",
    inputs: { title: text("The question", 45), outcomes: list("Possible outcomes", 2, 10, 25), seconds: whole("How long people can predict", 30, 1800, 120) },
    run: async (a) => { await helix("POST", "/predictions", { body: { ...B(), title: screen(a.title), outcomes: a.outcomes.map((title) => ({ title: screen(title) })), prediction_window: a.seconds } }); return "Prediction is open."; } },
  finish_prediction: { label: "Pay out or cancel a prediction", group: "Stream", big: true,
    about: "Resolve the current prediction with a winner, or cancel it and refund points.",
    inputs: { winner: text("Winning outcome, exactly as named, or the word cancel", 30) },
    run: async (a) => {
      const p = await current("predictions");
      if (a.winner.toLowerCase() === "cancel") { await helix("PATCH", "/predictions", { body: { ...B(), id: p.id, status: "CANCELED" } }); return "Cancelled and refunded."; }
      const o = p.outcomes.find((x) => x.title.toLowerCase() === a.winner.toLowerCase());
      if (!o) throw new Error("No outcome with that name. Options: " + p.outcomes.map((x) => x.title).join(", "));
      await helix("PATCH", "/predictions", { body: { ...B(), id: p.id, status: "RESOLVED", winning_outcome_id: o.id } }); return `${o.title} wins. Points paid out.`;
    } },
  clip: { label: "Make a clip", group: "Stream", safe: true, about: "Clip the last moments of the live stream and post the link. Can be given a name and a length. A clip can only be named as it's made, never renamed afterwards.",
    inputs: { title: text("Name for the clip, only if he gives one", 100, { optional: true }), seconds: whole("Length in seconds, only if he gives one", 5, 60, 30) },
    run: async (a) => {
      const title = a.title?.trim() ? screen(a.title.trim()) : "";
      const { data } = await helix("POST", "/clips", { query: { ...B(), ...(title ? { title } : {}), ...(a.seconds && a.seconds !== 30 ? { duration: a.seconds } : {}) } });
      await sendChat(`${title ? `Clip saved, "${title}"` : "Clip saved"}: https://clips.twitch.tv/${data[0].id}`); return title ? `Clipped as "${title}".` : "Clip made and linked in chat.";
    } },
  set_title: { label: "Change the stream title", group: "Stream", big: true, about: "Change the stream title.",
    inputs: { title: text("New title", 140) },
    run: async (a) => { await helix("PATCH", "/channels", { query: B(), body: { title: screen(a.title) } }); return "Title changed."; } },
  set_category: { label: "Change the category", group: "Stream", big: true, about: "Change the game or category.",
    inputs: { category: text("Game or category name", 80) },
    run: async (a) => {
      const { data } = await helix("GET", "/search/categories", { query: { query: a.category, first: 10 } });
      const hit = data.find((c) => c.name.toLowerCase() === a.category.toLowerCase()) || data[0];
      if (!hit) throw new Error("No category by that name.");
      await helix("PATCH", "/channels", { query: B(), body: { game_id: hit.id } }); return `Category is now ${hit.name}.`;
    } },
  run_ad: { label: "Run an ad break", group: "Stream", big: true, about: "Start an ad break.",
    inputs: { seconds: whole("Length: 30, 60, 90, 120, 150 or 180", 30, 180, 60) },
    run: async (a) => { const length = Math.round(a.seconds / 30) * 30; await helix("POST", "/channels/commercial", { body: { ...B(), length } }); return `Ad break running, ${length} seconds.`; } },
  start_raid: { label: "Start a raid", group: "Stream", big: true, about: "Raid another channel.",
    inputs: { user: text("Channel to raid", 30) },
    run: async (a) => { const u = await findUser(a.user); await helix("POST", "/raids", { query: { from_broadcaster_id: channelId(), to_broadcaster_id: u.id } }); return `Raid on ${u.display_name} is starting.`; } },
  cancel_raid: { label: "Cancel the raid", group: "Stream", about: "Cancel a raid before it leaves.", inputs: {},
    run: async () => { await helix("DELETE", "/raids", { query: B() }); return "Raid cancelled."; } },

  // ---- Moderation ----
  timeout_user: { label: "Time someone out", group: "Moderation", big: true, about: "Temporarily stop someone chatting.",
    inputs: { user: text("Their Twitch name", 30), minutes: whole("Minutes", 1, 1440, 10), reason: text("Reason", 200, { optional: true }) },
    run: async (a) => { const u = await chatter(a.user); await helix("POST", "/moderation/bans", { query: BM(), body: { data: { user_id: u.id, duration: a.minutes * 60, reason: a.reason || "" } } }); return `${u.display_name} is timed out for ${a.minutes} minutes.`; } },
  ban_user: { label: "Ban someone", group: "Moderation", big: true, about: "Permanently ban someone from chat.",
    inputs: { user: text("Their Twitch name", 30), reason: text("Reason", 200, { optional: true }) },
    run: async (a) => { const u = await chatter(a.user); await helix("POST", "/moderation/bans", { query: BM(), body: { data: { user_id: u.id, reason: a.reason || "" } } }); return `${u.display_name} is banned.`; } },
  unban_user: { label: "Undo a ban or timeout", group: "Moderation", big: true, about: "Lift a ban or timeout.",
    inputs: { user: text("Their Twitch name", 30) },
    run: async (a) => { const u = await findUser(a.user); await helix("DELETE", "/moderation/bans", { query: { ...BM(), user_id: u.id } }); return `${u.display_name} can chat again.`; } },

  // ---- OBS ----
  switch_scene: { label: "Switch OBS scene", group: "OBS", about: "Switch to another OBS scene.",
    inputs: { scene: text("Scene name, exactly as in OBS", 100) },
    run: async (a) => { await obs("SetCurrentProgramScene", { sceneName: a.scene }); return `On ${a.scene}.`; } },
  show_source: { label: "Show or hide an OBS source", group: "OBS", about: "Show or hide a source inside a scene.",
    inputs: { scene: text("Scene name", 100), source: text("Source name", 100), visible: yesno("true to show, false to hide") },
    run: async (a) => {
      const { sceneItemId } = await obs("GetSceneItemId", { sceneName: a.scene, sourceName: a.source });
      await obs("SetSceneItemEnabled", { sceneName: a.scene, sceneItemId, sceneItemEnabled: a.visible }); return `${a.source} is ${a.visible ? "showing" : "hidden"}.`;
    } },
  mute_audio: { label: "Mute or unmute OBS audio", group: "OBS", about: "Mute or unmute an OBS audio input.",
    inputs: { input: text("Audio input name", 100), muted: yesno("true to mute") },
    run: async (a) => { await obs("SetInputMute", { inputName: a.input, inputMuted: a.muted }); return `${a.input} is ${a.muted ? "muted" : "live"}.`; } },
  obs_hotkey: { label: "Press an OBS hotkey", group: "OBS", about: "Trigger an OBS hotkey by its internal name.",
    inputs: { hotkey: text("OBS hotkey name", 120) },
    run: async (a) => { await obs("TriggerHotkeyByName", { hotkeyName: a.hotkey }); return "Pressed."; } },
  save_replay: { label: "Save the OBS replay buffer", group: "OBS", about: "Save the replay buffer. It must be running in OBS.", inputs: {},
    run: async () => { await obs("SaveReplayBuffer"); return "Replay saved."; } },

  // ---- On screen: only ever ISAC's own overlay ----
  screen_show: { label: "Put something on screen", group: "On screen",
    about: "Put a message, timer, counter or picture on ISAC's own stream overlay. Use the same name again to replace it.",
    inputs: { name: text("A short name for it, like deaths or break", 40), kind: { type: "choice", about: "What it is", options: ["message", "timer", "counter", "image"] }, text: text("The words to show, or a label such as Deaths or Back in", 160, { optional: true }), minutes: { type: "number", about: "Timers only: minutes", min: 1, max: 600, optional: true }, start: { type: "number", about: "Counters only: starting number", min: -9999, max: 99999, optional: true }, image: text("Images only: the https link he gave", 1000, { optional: true }),
      position: { type: "choice", about: "Only if he says where", options: ["top left", "top middle", "top right", "middle", "bottom left", "bottom middle", "bottom right"], optional: true }, seconds: { type: "number", about: "Only if he wants it to go away by itself: seconds", min: 3, max: 86400, optional: true } },
    run: (a) => onscreen.show(a) },
  screen_change: { label: "Change something on screen", group: "On screen", about: "Change something already on the overlay: add to a counter (\"add a death\" is 1, \"take one off\" is -1), add minutes to a timer, or change its words or place.",
    inputs: { name: text("Its name", 40), add: { type: "number", about: "How much to add. Can be negative", min: -9999, max: 9999, optional: true }, text: text("New words", 160, { optional: true }), position: { type: "choice", about: "New place", options: ["top left", "top middle", "top right", "middle", "bottom left", "bottom middle", "bottom right"], optional: true } }, run: (a) => onscreen.change(a) },
  screen_remove: { label: "Take something off screen", group: "On screen", about: "Take something off the overlay.", inputs: { name: text("Its name, or everything", 40) }, run: (a) => onscreen.remove(a.name) },

  // ---- Music ----
  spotify: { label: "Control Spotify", group: "Music", about: "Skip, go back, pause or play the music in Spotify. \"Skip this\", \"next song\" and \"not this one\" mean next. Can't pick a particular song or change the volume.",
    inputs: { do: { type: "choice", about: "What to do", options: ["next", "previous", "pause", "play"] } },
    run: async (a) => { const s = await api("spotify", { do: a.do }); return a.do === "pause" ? "Music paused." : `Playing ${song(s)}.`; } },
  now_playing: { label: "Say what song is playing", group: "Music", safe: true, about: "Post the song playing in Spotify right now in chat.", inputs: {},
    run: async () => { const s = await api("spotify", { do: "now" }); if (!s.playing) throw new Error("Nothing's playing in Spotify."); await sendChat(`Now playing: ${song(s)}`); return `Playing ${song(s)}.`; } },
};
export const song = (s) => (s.artist ? `${s.title} by ${s.artist}` : s.title);

const RANK = { viewer: 0, mod: 1, streamer: 2 };
export const allowed = (role, who) => RANK[role] >= RANK[who];
export const higher = (a, b) => (RANK[a] >= RANK[b] ? a : b);
export const lowest = (id) => (ACTIONS[id].big ? "streamer" : ACTIONS[id].safe ? "viewer" : "mod");

// The switches in force for an action. "Ask first" is off unless he turns it on.
export function rule(id) { const o = settings.actions[id] || {}; return { on: o.on !== false, confirm: !!o.confirm }; }

// Checks and tidies inputs. Throws a readable error if something is missing.
export function clean(id, raw = {}) {
  const out = {};
  for (const [k, f] of Object.entries(ACTIONS[id].inputs)) {
    let v = raw[k];
    if (v === undefined || v === null || v === "") {
      if (f.fallback !== undefined) v = f.fallback; else if (f.optional) continue; else throw new Error(`${id} needs "${k}".`);
    }
    if (f.type === "number") { v = Math.round(Number(v)); if (!Number.isFinite(v)) throw new Error(`"${k}" must be a number.`); v = Math.min(f.max, Math.max(f.min, v)); }
    else if (f.type === "yesno") v = v === true || /^(true|yes|on)$/i.test(String(v));
    else if (f.type === "choice") { if (!f.options.includes(v)) throw new Error(`"${k}" must be one of: ${f.options.join(", ")}.`); }
    else if (f.type === "list") {
      v = (Array.isArray(v) ? v : String(v).split("|")).map((x) => String(x).trim().slice(0, f.maxLen)).filter(Boolean);
      if (v.length < f.min || v.length > f.max) throw new Error(`"${k}" needs ${f.min} to ${f.max} items.`);
    } else v = String(v).trim().slice(0, f.maxLen);
    out[k] = v;
  }
  return out;
}
export function schema(id) {
  const properties = {}, required = [];
  for (const [k, f] of Object.entries(ACTIONS[id].inputs)) {
    const hint = f.type === "number" || f.type === "list" ? ` (${f.min} to ${f.max})` : "";
    properties[k] = { description: f.about + hint, ...({ number: { type: "integer" }, yesno: { type: "boolean" }, list: { type: "array", items: { type: "string" } }, choice: { type: "string", enum: f.options } }[f.type] || { type: "string" }) };
    if (!f.optional && f.fallback === undefined) required.push(k);
  }
  return { type: "object", properties, required };
}
