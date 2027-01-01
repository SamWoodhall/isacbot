// Settings live in my-isaac.json (safe to share, safe for Claude to edit).
// Twitch logins and the OBS password are encrypted by Windows and kept by the app (main.js).
export const DEFAULTS = {
  name: "Isaac",
  wakePhrases: ["hey isaac", "ok isaac", "yo isaac"],
  knowledge: "",
  model: "haiku",
  builderModel: "sonnet",
  practice: true,
  standby: false,
  listenWhen: "obs", // obs | launch | manual
  language: "en-GB",
  mic: "", // empty = the PC's default microphone
  chatConfirm: true, // post one short line in chat after each request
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
  if (!r.ok) throw new Error(d.error || "Isaac's server isn't answering.");
  return d;
}
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
export async function loadSettings() { const d = await api("settings"); Object.assign(settings, structuredClone(DEFAULTS), d); listeners.forEach((f) => f()); }
let saving;
export function save(patch = {}) {
  Object.assign(settings, patch); clearTimeout(saving);
  saving = setTimeout(() => api("settings", settings, "PUT").catch((e) => log("error", e.message)), 150);
  listeners.forEach((f) => f());
}
export function saveSecrets(patch = {}) { Object.assign(secrets, patch); if (window.isaacApp) { if (!isaacApp.saveLogins(secrets)) log("error", "Windows wouldn't save your logins, so you'll have to connect again next time."); } else try { localStorage.setItem(K, JSON.stringify(secrets)); } catch { /* blocked */ } listeners.forEach((f) => f()); }

// Activity log shown on the Live tab.
const logListeners = new Set();
export const onLog = (fn) => logListeners.add(fn);
export const log = (kind, text) => logListeners.forEach((f) => f({ kind, text, at: new Date() }));
