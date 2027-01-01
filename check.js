// node check.js            checks my-isaac.json
// node check.js --actions  lists everything ISAC can do
import fs from "node:fs";
import path from "node:path";
globalThis.location ??= { origin: "", pathname: "" }; globalThis.window ??= {};
const { settings, DEFAULTS } = await import("./app/js/store.js");
const { checkPack, catalogue } = await import("./app/js/packs.js");
if (process.argv.includes("--actions")) { console.log(catalogue()); process.exit(0); }
let file; const problems = [];
try { file = JSON.parse(fs.readFileSync(path.join(process.env.ISAAC_DATA || import.meta.dirname, "my-isaac.json"), "utf8").replace(/^\uFEFF/, "")); }
catch (e) { console.error(e.code === "ENOENT" ? "my-isaac.json doesn't exist yet. Copy my-isaac.example.json." : "Not valid JSON: " + e.message); process.exit(1); }
for (const k of Object.keys(file)) if (!(k in DEFAULTS) && !["allowedPages", "model", "builderModel", "chatNotes", "chatOffLimits"].includes(k)) problems.push(`Unknown setting "${k}".`);
settings.commands = []; settings.chatWord = file.chatWord || settings.chatWord;
if (file.commands?.length) problems.push(...checkPack({ isaacPack: 1, commands: file.commands, actions: file.actions || {} }).problems);
for (const [n, l] of Object.entries(file.links || {})) {
  if (!/^[\w-]{1,40}$/.test(n)) problems.push(`Link "${n}": use letters, numbers, - and _ only.`);
  if (!/^(https?|wss?):\/\//.test(l.url || "")) problems.push(`Link "${n}": needs a url.`);
  if (!l.about) problems.push(`Link "${n}": needs "about", so ISAC knows when to use it.`);
  if (l.type === "websocket" && !l.message) problems.push(`Link "${n}": a websocket link needs a message.`);
}
for (const c of file.commands || []) for (const s of c.steps || []) if (s.action === "use_link" && !/\{/.test(s.with?.link || "") && !file.links?.[s.with?.link]) problems.push(`Command "${c.name}": there's no link called "${s.with?.link}".`);
if (problems.length) { console.error("Problems:\n- " + problems.join("\n- ")); process.exit(1); }
console.log(`All good. ${(file.commands || []).length} commands, ${Object.keys(file.links || {}).length} links.`);
