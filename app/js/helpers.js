// Trusted helpers: people the streamer picks to look after ISAC from chat ("!isaac status").
// They're matched by Twitch user id, so a copied name doesn't work. None of this uses Claude.
import { settings, save, api } from "./store.js";
import { runCommand } from "./runner.js";
import { lowest } from "./actions.js";
import { dismiss, questions, notesReady } from "./answers.js";

export const isHelper = (m) => (settings.helpers || []).some((h) => h?.id && h.id === m.userId);
const HELP = "status, standby, wake, mic on, mic off, obs, questions on, questions off, clear, restart claude, or run and a command name";

// `app` has the parts that live in app.js.
export async function helperAsks(text, m, app) {
  const t = text.trim().toLowerCase();
  if (!t || t === "help") return `You can use: ${HELP}.`;
  if (t === "status") return app.status();
  if (t === "standby" || t === "stop") { app.standby(true); return "On standby. Nothing runs until you say wake."; }
  if (t === "wake" || t === "wake up") { app.standby(false); return "Awake."; }
  if (settings.standby) return "On standby. Use wake first.";
  if (t === "mic on") { app.mic(true); return "Turning the mic on."; }
  if (t === "mic off") { app.mic(false); return "Mic off."; }
  if (t === "obs") { app.obs(); return "Reconnecting to OBS."; }
  if (t === "questions on" || t === "questions off") { const on = t.endsWith("on"); if (on && !notesReady()) return "The streamer needs to take the contact details out of the Chat tab first."; save({ chatQuestions: on }); app.draw(); if (!on) dismiss(); return on ? "Chat can ask with !isac." : "Chat questions are off."; }
  if (t === "clear") { const n = questions().length; dismiss(); return `Cleared ${n} question${n === 1 ? "" : "s"}.`; }
  if (t === "restart claude") { await api("restart-claude", {}); app.warm(); return "Claude restarted."; }
  if (t.startsWith("run ")) {
    const name = t.slice(4).trim().replace(/\s+/g, "_"), c = settings.commands.find((x) => x.name.toLowerCase() === name);
    if (!c) return `There's no command called ${name}.`;
    if (Object.keys(c.inputs || {}).length) return "That one needs details, so only the streamer can run it.";
    // No bans, timeouts, raids, ads, title or category changes, or paying out predictions.
    if (c.steps.some((x) => x.action && lowest(x.action) === "streamer")) return "Only the streamer can run that one.";
    const r = await runCommand(c, {}, { role: "streamer", by: m.name }); return r.held ? "Waiting for the streamer to confirm." : "Done.";
  }
  return `I don't know that one. You can use: ${HELP}.`;
}
