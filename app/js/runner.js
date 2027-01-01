// The gate. Nothing runs without passing through here: permission checks,
// the optional confirm step and custom commands. Claude can't skip any of it.
import { ACTIONS, allowed, higher, lowest, rule, clean } from "./actions.js";
import { settings, log } from "./store.js";

let pending = null;
let pendingHandler = () => {};
export const onPending = (fn) => (pendingHandler = fn);
const setPending = (p) => { pending = p; pendingHandler(p); };
export const getPending = () => (pending && pending.expires > Date.now() ? pending : null);

const readable = (args) => Object.entries(args).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" / ") : v}`).join(", ");
function hold(label, by, run) {
  const p = getPending();
  const items = [...(p?.items || []), { label, by, run }];
  const next = { items, expires: Date.now() + 30000 };
  setPending(next);
  setTimeout(() => { if (pending === next) { setPending(null); log("info", "Confirmation timed out. Nothing was run."); } }, 30000);
  return { held: label };
}
export async function confirm() {
  const p = getPending(); setPending(null);
  if (!p) return "Nothing is waiting.";
  const results = [];
  for (const i of p.items) {
    try { results.push(await i.run()); log("done", i.label); } catch (e) { results.push(e.message); log("error", `${i.label}. ${e.message}`); }
  }
  return results.join(" ");
}
export function cancel() { const had = getPending(); setPending(null); if (had) log("info", "Cancelled."); return had ? "Cancelled." : "Nothing is waiting."; }

// ctx = { role, by }
export async function runAction(id, raw, ctx) {
  const a = ACTIONS[id];
  if (!a) throw new Error("I don't have that ability.");
  const r = rule(id);
  if (settings.standby) throw new Error("Isaac is on standby.");
  if (!r.on) throw new Error(`${a.label} is switched off.`);
  if (!allowed(ctx.role, lowest(id))) throw new Error(`Only the ${lowest(id)} can do that.`);
  const args = clean(id, raw);
  const label = a.label + (readable(args) ? `: ${readable(args)}` : "");
  const go = () => a.run(args, ctx);
  if (r.confirm) return hold(label, ctx.by, go);
  const out = await go(); log("done", label); return out;
}

// ---- Custom commands ------------------------------------------------------
export function commandRule(cmd) {
  let who = cmd.who || "streamer", confirm = !!cmd.confirm;
  for (const s of cmd.steps) {
    if (!s.action) continue;
    const r = rule(s.action);
    if (r.confirm) confirm = true;
    who = higher(who, lowest(s.action)); // raised automatically if a step needs it
  }
  return { who, confirm };
}
const fill = (v, vars) => Array.isArray(v) ? v.map((x) => fill(x, vars)) : typeof v === "string" ? v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : v;

export async function runCommand(cmd, inputs, ctx) {
  if (settings.standby) throw new Error("Isaac is on standby.");
  const r = commandRule(cmd);
  if (!allowed(ctx.role, r.who)) throw new Error(`Only the ${r.who} can do that.`);
  const vars = { user: ctx.by, ...inputs };
  for (const k of Object.keys(cmd.inputs || {})) if (!vars[k]) throw new Error(`${cmd.name} needs "${k}".`);
  // Check every step before running the first, so it never stops halfway over a typo.
  const steps = cmd.steps.map((s) => {
    if (s.wait) return { wait: Math.min(60, Math.max(0, Number(s.wait) || 0)) };
    if (!rule(s.action).on) throw new Error(`${ACTIONS[s.action].label} is switched off.`);
    return { id: s.action, args: clean(s.action, fill(s.with || {}, vars)) };
  });
  const go = async () => {
    for (const s of steps) {
      if (settings.standby) throw new Error("Stopped: Isaac was put on standby.");
      if (s.wait) await new Promise((ok) => setTimeout(ok, s.wait * 1000));
      else await ACTIONS[s.id].run(s.args, ctx);
    }
    return `${cmd.name} done.`;
  };
  if (r.confirm) return hold(`Command ${cmd.name}`, ctx.by, go);
  const out = await go(); log("done", `Command ${cmd.name}`); return out;
}

// Exact chat triggers such as !discord. Instant and free: Claude isn't used.
const lastUsed = new Map();
export async function runTrigger(msg) {
  const [word, ...rest] = msg.text.trim().split(/\s+/);
  const cmd = settings.commands.find((c) => c.trigger && c.trigger.toLowerCase() === word.toLowerCase());
  if (!cmd) return false;
  if (!allowed(msg.role, commandRule(cmd).who)) return true;
  if (msg.role === "viewer" && Date.now() - (lastUsed.get(cmd.name) || 0) < (cmd.cooldown ?? 15) * 1000) return true;
  lastUsed.set(cmd.name, Date.now());
  const keys = Object.keys(cmd.inputs || {}), text = rest.join(" ");
  const values = keys.length > 1 ? text.split("|").map((x) => x.trim()) : [text];
  try { await runCommand(cmd, Object.fromEntries(keys.map((k, i) => [k, values[i] || ""])), { role: msg.role, by: msg.name }); }
  catch (e) { log("error", `${cmd.trigger}: ${e.message}`); }
  return true;
}
