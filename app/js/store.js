// Settings live in my-isaac.json (safe to share, safe for Claude to edit).
// Twitch logins and the OBS password are encrypted by Windows and kept by the app (main.js).
export const DEFAULTS = {
  name: "ISAC",
  wakePhrases: ["hey isaac", "ok isaac", "yo isaac"],
  knowledge: "",
  practice: true,
  standby: false,
  listenWhen: "obs", // obs | launch | manual
  language: "en-GB",
  mic: "", // empty = the PC's default microphone
  chatConfirm: true, // post one short line in chat after each request
  answersInChat: true, // post answers to his questions in chat. Off = only shown in the app
  chatQuestions: false, // let chat ask with askWord. They wait until he says "answer that"
  askWord: "!ask",
  chatDo: "", // custom instructions for answers: tone and habits
  chatDont: "", // what he must never say
  chatAbout: "", // what chat can be told about the streamer. Public
  seChannel: "", // StreamElements channel to read commands from. Public, no login
  seDirect: true, // ISAC posts simple command replies himself, from his bot account
  seOff: [], seOn: [], // which of those commands he's switched off or on
  socials: {}, // twitch, youtube, twitter, tiktok, instagram, discord
  customLinks: [], // [{ name, url }]
  wakeHeard: [], // other ways Whisper hears the wake phrase in his voice, from the voice check
  helpers: [], // trusted helpers: [{ id, login }], added in Settings
  commandsFrom: "bot", // who types commands like !spin: bot | streamer
  chatWord: "!isaac",
  blockedWords: [],
  mishears: {}, // speech fixes: { "heard": "meant" }
  accent: "#ff7a1a",
  obsAddress: "ws://127.0.0.1:4455",
  clientId: "",
  actions: {}, // per-action switches: { clip: { on, confirm } }
  commands: [],
  links: {}, // set in the file only, see CLAUDE.md
};
const K = "isaac.secrets";
const read = () => { if (window.isaacApp) return isaacApp.logins() || {}; try { return JSON.parse(localStorage.getItem(K)) || {}; } catch { return {}; } };
export const settings = structuredClone(DEFAULTS);
export const secrets = { obsPassword: "", streamer: null, bot: null, channel: null, ...read() };

export async function api(path, body, method = "POST") {
  const r = await fetch("/api/" + path, body === undefined ? {} : { method, headers: { "Content-Type": "application/json", "X-Isaac": "1" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "ISAC's server isn't answering.");
  return d;
}
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
export async function loadSettings() { const d = await api("settings"); Object.assign(settings, structuredClone(DEFAULTS), d); if (settings.name === "Isaac") settings.name = "ISAC"; delete settings.model; delete settings.builderModel;
  // 1.3 had a form here. Carry its answers over.
  if (settings.chatNotes) { if (!settings.chatAbout) settings.chatAbout = Object.entries(settings.chatNotes).filter(([, v]) => String(v || "").trim()).map(([k, v]) => `${{ name: "Name", streams: "I stream", likes: "I like", schedule: "When I'm live", setup: "My setup", links: "Where to find me", extra: "Also" }[k] || k}: ${v}`).join("\n"); delete settings.chatNotes; }
  if (settings.chatOffLimits !== undefined) { if (!settings.chatDont) settings.chatDont = settings.chatOffLimits; delete settings.chatOffLimits; }
  listeners.forEach((f) => f()); }
let saving;
export function save(patch = {}) {
  Object.assign(settings, patch); clearTimeout(saving);
  saving = setTimeout(() => api("settings", settings, "PUT").catch((e) => log("error", e.message)), 150);
  listeners.forEach((f) => f());
}
export function saveSecrets(patch = {}) { Object.assign(secrets, patch); if (window.isaacApp) { if (!isaacApp.saveLogins(secrets)) log("error", "Windows wouldn't save your logins, so you'll have to connect again next time."); } else try { localStorage.setItem(K, JSON.stringify(secrets)); } catch { /* blocked */ } listeners.forEach((f) => f()); }

// Activity log shown on Home.
const logListeners = new Set();
export const onLog = (fn) => logListeners.add(fn);
export const log = (kind, text) => logListeners.forEach((f) => f({ kind, text, at: new Date() }));
