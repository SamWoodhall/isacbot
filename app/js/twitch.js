// Everything that talks to Twitch.
import { settings, secrets, saveSecrets, log } from "./store.js";

export const clientId = () => settings.clientId.trim();
export const siteUrl = () => location.origin + location.pathname.replace(/index\.html$/, "");

// The bot does everything Twitch lets a moderator do. The streamer's own login is
// optional, and only gets the few permissions Twitch keeps for the channel owner.
const SCOPES = {
  bot: () => [
    "user:read:chat", "user:write:chat", "clips:edit", "moderator:manage:chat_messages", "moderator:manage:announcements",
    "moderator:manage:shoutouts", "moderator:manage:banned_users", "moderator:manage:chat_settings",
  ],
  streamer: () => [
    "channel:manage:polls", "channel:manage:predictions", "channel:manage:broadcast", "channel:edit:commercial", "channel:manage:raids",
    ...(settings.commandsFrom === "streamer" ? ["user:write:chat"] : []),
  ],
};
const OWNER_ONLY = /^\/(polls|predictions|channels|raids)\b/;

let waitingFor = null; // proves a login that comes back is the one ISAC asked for
export function login(kind) {
  const state = kind + "." + crypto.randomUUID();
  waitingFor = state;
  const q = new URLSearchParams({
    client_id: clientId(), redirect_uri: siteUrl(), response_type: "token",
    scope: SCOPES[kind]().join(" "), state, force_verify: "true",
  });
  const to = "https://id.twitch.tv/oauth2/authorize?" + q;
  if (window.isaacApp) return isaacApp.ask("signIn", to); // in his normal browser
  sessionStorage.setItem("isaac.state", state); location.href = to;
}

// Picks up the login Twitch just sent back, passed on by return.js.
export async function finishLogin(back = location) {
  const hash = new URLSearchParams(back.hash.slice(1));
  const query = new URLSearchParams(back.search);
  if (!hash.get("access_token") && !query.get("error")) return null;
  history.replaceState(null, "", siteUrl());
  const expected = waitingFor || sessionStorage.getItem("isaac.state"); waitingFor = null;
  sessionStorage.removeItem("isaac.state");
  if (query.get("error")) throw new Error("Twitch login was cancelled.");
  if (!expected || hash.get("state") !== expected) throw new Error("That Twitch login didn't start here, so it was ignored. Try again.");
  const kind = expected.split(".")[0];
  const who = await validate(hash.get("access_token"));
  if (!who) throw new Error("Twitch didn't accept that login. Try again.");
  if (kind === "bot" && secrets.streamer?.id === who.user_id) throw new Error("That's your main account. Sign in to Twitch as the bot instead.");
  if (kind === "streamer" && secrets.bot?.id === who.user_id) throw new Error("That's the bot account. Sign in to Twitch as yourself instead.");
  saveSecrets({ [kind]: { token: hash.get("access_token"), id: who.user_id, login: who.login } });
  if (kind === "streamer") saveSecrets({ channel: { id: who.user_id, login: who.login } });
  return kind;
}

async function validate(token) {
  const r = await fetch("https://id.twitch.tv/oauth2/validate", { headers: { Authorization: "OAuth " + token } });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error("Twitch is not answering right now.");
  return r.json();
}

// Twitch asks apps to re-check logins hourly.
export async function checkLogins() {
  for (const kind of ["streamer", "bot"]) {
    if (!secrets[kind]) continue;
    try {
      if (!(await validate(secrets[kind].token))) {
        log("error", `The ${kind === "bot" ? "bot's" : "main account's"} Twitch login has expired. Log in again on the Connect tab.`);
        saveSecrets({ [kind]: null });
      }
    } catch { /* offline: try again next time */ }
  }
}

let fakeId = 1;
function practiceReply(method, path, body) {
  const id = "practice-" + fakeId++;
  if (path === "/users") return { data: [{ id, login: "practice_user", display_name: "Practice_User" }] };
  if (path === "/chat/messages") return { data: [{ message_id: id, is_sent: true }] };
  if (path === "/search/categories") return { data: [{ id, name: "Practice Category" }] };
  if (path === "/polls" || path === "/predictions") return { data: [{ id, status: "ACTIVE", outcomes: (body?.outcomes || [{ title: "Yes" }, { title: "No" }]).map((o, i) => ({ id: "o" + i, title: o.title })) }] };
  return { data: [{ id }] };
}

// One call to the Twitch API. `query` and `body` are plain objects.
export async function helix(method, path, { query, body, as = OWNER_ONLY.test(path) ? "streamer" : "bot", real } = {}) {
  if (settings.practice && !real) {
    if (path === "/chat/messages") log("practice", `chat would see "${body.message}"`);
    return practiceReply(method, path, body);
  }
  const acct = secrets[as];
  if (!acct) throw new Error(as === "bot" ? "The bot account isn't connected." : "Twitch only lets the channel owner do that. Connect your main account on the Set up tab.");
  const url = "https://api.twitch.tv/helix" + path + (query ? "?" + new URLSearchParams(query) : "");
  const r = await fetch(url, {
    method,
    headers: { Authorization: "Bearer " + acct.token, "Client-Id": clientId(), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) checkLogins();
    throw new Error(`Twitch said no: ${data.message || r.status}`);
  }
  return data;
}

export const channelId = () => (settings.practice ? "practice" : secrets.channel?.id);
export const moderatorId = () => (settings.practice ? "practice" : secrets.bot?.id);
export const ready = () => !!(secrets.bot && secrets.channel);
// Which channel the bot works in, when the main account isn't connected.
export async function setChannel(login) {
  const r = await fetch("https://api.twitch.tv/helix/users?" + new URLSearchParams({ login: login.trim().replace(/^@/, "").toLowerCase() }), { headers: { Authorization: "Bearer " + secrets.bot.token, "Client-Id": clientId() } });
  const d = await r.json();
  if (!d.data?.[0]) throw new Error("There's no Twitch channel by that name.");
  if (d.data[0].id === secrets.bot.id) throw new Error("That's the bot's own channel. Enter yours.");
  saveSecrets({ channel: { id: d.data[0].id, login: d.data[0].login } });
}
export async function findUser(login) {
  const clean = String(login).trim().replace(/^@/, "").toLowerCase();
  if (!/^\w{2,25}$/.test(clean)) throw new Error(`"${login}" isn't a valid Twitch name.`);
  const { data } = await helix("GET", "/users", { query: { login: clean } });
  if (!data.length) throw new Error(`No Twitch user called ${clean}.`);
  return settings.practice ? { ...data[0], login: clean, display_name: clean } : data[0];
}

const sentIds = new Set(); // so ISAC never answers himself
export async function sendChat(text, { replyTo, asStreamer } = {}) {
  let message = String(text).replace(/\s+/g, " ").trim().slice(0, 490);
  if (!message) throw new Error("Nothing to say.");
  if (blocked(message)) throw new Error("That message contains a blocked word, so it wasn't sent.");
  const as = asStreamer ? "streamer" : "bot";
  const body = { broadcaster_id: channelId(), sender_id: settings.practice ? "practice" : secrets[as]?.id, message };
  if (replyTo) body.reply_parent_message_id = replyTo;
  const { data } = await helix("POST", "/chat/messages", { body, as });
  if (data[0] && data[0].is_sent === false) throw new Error(`Twitch held the message back: ${data[0].drop_reason?.message || "no reason given"}`);
  sentIds.add(data[0]?.message_id);
  if (sentIds.size > 200) sentIds.delete(sentIds.values().next().value);
  return data[0]?.message_id;
}
export const blocked = (text) => {
  const t = String(text).toLowerCase();
  return settings.blockedWords.some((w) => w.trim() && t.includes(w.trim().toLowerCase()));
};

// ---- Reading chat -------------------------------------------------------
export const chatLog = []; // last 200 messages
let ws, wanted = false, retry = 1000, lastSeen = 0, keepalive = 10, timer;
export let chatState = "off";
let handler = () => {}, stateHandler = () => {};
export const onChat = (fn) => (handler = fn);
export const onChatState = (fn) => (stateHandler = fn);
const setState = (s) => { chatState = s; stateHandler(s); };

export function startChat() {
  stopChat();
  if (settings.practice || !ready()) return;
  wanted = true;
  open("wss://eventsub.wss.twitch.tv/ws");
  timer = setInterval(() => {
    if (wanted && lastSeen && Date.now() - lastSeen > (keepalive + 20) * 1000) { lastSeen = 0; ws?.close(); }
  }, 10000);
}
export function stopChat() {
  wanted = false; clearInterval(timer);
  const old = ws; ws = null; old?.close(); setState("off");
}
function open(url, previous) {
  const sock = new WebSocket(url);
  if (!previous) { ws = sock; setState("connecting"); }
  lastSeen = Date.now();
  sock.onmessage = async (e) => {
    lastSeen = Date.now();
    const m = JSON.parse(e.data), type = m.metadata.message_type;
    if (type === "session_welcome") {
      keepalive = m.payload.session.keepalive_timeout_seconds || 10;
      if (previous) { ws = sock; previous.close(); return; } // subscriptions carry over
      try {
        await helix("POST", "/eventsub/subscriptions", { body: {
          type: "channel.chat.message", version: "1",
          condition: { broadcaster_user_id: secrets.channel.id, user_id: secrets.bot.id },
          transport: { method: "websocket", session_id: m.payload.session.id },
        } });
        retry = 1000; setState("on");
      } catch (err) { log("error", "Couldn't read chat. " + err.message); sock.close(); }
    } else if (type === "session_reconnect") open(m.payload.session.reconnect_url, sock);
    else if (type === "revocation") { log("error", "Twitch removed chat access. Log in again on the Connect tab."); stopChat(); }
    else if (type === "notification") receive(m.payload.event);
  };
  sock.onclose = () => {
    if (sock !== ws || !wanted) return;
    setState("connecting");
    setTimeout(() => wanted && sock === ws && open("wss://eventsub.wss.twitch.tv/ws"), retry);
    retry = Math.min(retry * 2, 60000);
  };
}
function receive(ev) {
  if (sentIds.has(ev.message_id) || ev.chatter_user_id === secrets.bot?.id) return;
  // In a shared chat, ignore messages typed in someone else's channel.
  if (ev.source_broadcaster_user_id && ev.source_broadcaster_user_id !== ev.broadcaster_user_id) return;
  const badges = (ev.badges || []).map((b) => b.set_id);
  const role = ev.chatter_user_id === ev.broadcaster_user_id ? "streamer"
    : badges.includes("moderator") || badges.includes("lead_moderator") ? "mod" : "viewer";
  const msg = { id: ev.message_id, user: ev.chatter_user_login, name: ev.chatter_user_name, userId: ev.chatter_user_id, role, text: ev.message.text };
  chatLog.push(msg); if (chatLog.length > 200) chatLog.shift();
  handler(msg);
}

// Finds a real account even in practice mode, for choosing a helper.
export async function lookUp(name) {
  const login = String(name).trim().replace(/^@/, "").toLowerCase(); if (!/^\w{3,25}$/.test(login)) throw new Error("That doesn't look like a Twitch username.");
  const { data } = await helix("GET", "/users", { query: { login }, real: true }); if (!data[0]) throw new Error(`Twitch has nobody called ${login}.`); return data[0];
}
