// ISAC's local server. Runs on this PC only. No packages to install.
//  - serves the control panel
//  - talks to Claude through Claude Code, using the streamer's own plan login
//  - passes signals to the HUD and takes requests from other local tools
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as whisper from "./whisper.js";
import { timed, usage } from "./usage.js";
import { spotify, stop as stopSpotify } from "./spotify.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(ROOT, "app");
// His own settings live outside the app, so updates never touch them.
const DATA = process.env.ISAAC_DATA || ROOT, SETTINGS = path.join(DATA, "my-isaac.json");
const PORT = Number(process.env.ISAAC_PORT) || 4747, ORIGIN = `http://localhost:${PORT}`;
const WIN = process.platform === "win32";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".json": "application/json", ".txt": "text/plain" };

// ---- Settings file ----------------------------------------------------
function readSettings() {
  try { return JSON.parse(fs.readFileSync(SETTINGS, "utf8").replace(/^\uFEFF/, "")); }
  catch (e) { if (e.code === "ENOENT") return {}; throw new Error("my-isaac.json has a typo in it: " + e.message); }
}
let lastWrite = "";
function writeSettings(next) {
  const now = readSettings();
  // Links and allowed pages can only be changed in the file, never from the web page.
  for (const k of ["links", "allowedPages"]) { delete next[k]; if (now[k]) next[k] = now[k]; }
  const copies = path.join(DATA, "backups");
  try {
    const today = path.join(copies, `my-isaac-${new Date().toISOString().slice(0, 10)}.json`);
    if (fs.existsSync(SETTINGS) && !fs.existsSync(today)) {
      fs.mkdirSync(copies, { recursive: true }); fs.copyFileSync(SETTINGS, today);
      for (const f of fs.readdirSync(copies).filter((f) => /^my-isaac-\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(0, -7)) fs.rmSync(path.join(copies, f));
    }
  } catch { /* a missed backup shouldn't stop a save */ }
  lastWrite = JSON.stringify(next, null, 2) + "\n";
  fs.writeFileSync(SETTINGS + ".tmp", lastWrite); fs.renameSync(SETTINGS + ".tmp", SETTINGS);
}
fs.watchFile(SETTINGS, { interval: 1000 }, () => {
  let t; try { t = fs.readFileSync(SETTINGS, "utf8"); } catch { return; }
  if (t !== lastWrite) { lastWrite = t; broadcast("panel", { type: "settings-changed" }); }
});

// ---- Claude, through Claude Code ----------------------------------------
function findClaude() {
  if (process.env.ISAAC_CLAUDE) return process.env.ISAAC_CLAUDE;
  const home = os.homedir(), name = WIN ? "claude.exe" : "claude";
  const spots = [path.join(home, ".local", "bin", name)];
  if (WIN) spots.push(path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", name));
  for (const s of spots) if (fs.existsSync(s)) return s;
  try {
    for (const l of execFileSync(WIN ? "where" : "which", ["claude"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(/\r?\n/).filter(Boolean)) {
      if (!WIN || /\.exe$/i.test(l)) return l;
      const npm = path.join(path.dirname(l), "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
      if (fs.existsSync(npm)) return npm;
    }
  } catch { /* not installed */ }
  return null;
}
// Strip anything that could switch Claude Code onto a paid API key.
function planOnlyEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDECODE$)/i.test(k)) delete env[k];
  return env;
}
const run = (exe, args) => new Promise((ok) => {
  const js = /\.m?js$/.test(exe);
  execFile(js ? process.execPath : exe, js ? [exe, ...args] : args, { env: { ...planOnlyEnv(), ...(js ? { ELECTRON_RUN_AS_NODE: "1" } : {}) }, timeout: 20000, windowsHide: true }, (_e, out) => ok(out || ""));
});
// The official installer from claude.ai. No Node.js, Git or admin rights needed.
let installing = null;
const installClaude = () => (installing ??= new Promise((ok, no) => {
  if (findClaude()) return ok();
  if (!WIN) return no(new Error("This part only runs on Windows."));
  const env = planOnlyEnv(); for (const k of Object.keys(env)) if (/^PSModulePath$/i.test(k)) delete env[k]; // PowerShell 7's copy breaks the older one
  execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"], { env, timeout: 600000, windowsHide: true }, (e, out, err) => {
    statusCache = null; findClaude() ? ok() : no(new Error("Claude's link didn't install. " + String(err || out || e?.message || "").trim().slice(-300)));
  });
}).finally(() => (installing = null)));
// Runs check.js with the app's own engine, because this PC may not have Node.js.
const checkFile = (args) => new Promise((ok) => execFile(process.execPath, [path.join(ROOT, "check.js"), ...args], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ISAAC_DATA: DATA }, timeout: 20000, windowsHide: true }, (_e, out, err) => ok((out + err).trim())));
// Only ISAC's own window gets the control panel. A normal browser gets the "you're signed in" page.
const isApp = (req) => !!process.env.ISAAC_BROWSER || /\bIsaacApp\b/.test(req.headers["user-agent"] || "");
let statusCache = null;
async function claudeStatus(fresh) {
  if (!fresh && statusCache && Date.now() - statusCache.at < 60000) return statusCache.v;
  const exe = findClaude();
  let v;
  if (!exe) v = { ok: false, why: "ISAC's link to Claude isn't installed yet." };
  else {
    let s = {}; try { s = JSON.parse(await run(exe, ["auth", "status"])); } catch { /* unreadable */ }
    const plan = s.subscriptionType || null;
    if (!s.loggedIn) v = { ok: false, login: true, why: "ISAC isn't signed in to Claude." };
    else if (s.authMethod !== "claude.ai" && !plan) v = { ok: false, login: true, why: "ISAC is signed in with a paid API account. Sign in with your Claude plan instead." };
    else v = { ok: true, plan, exe };
  }
  statusCache = { at: Date.now(), v }; return v;
}

// A Claude Code process that stays warm, so replies start quickly.
class Brain {
  constructor(exe, { system, schema, search }) {
    this.turns = 0; this.used = Date.now(); this.dead = false; this.buf = ""; this.err = "";
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-"));
    const sp = path.join(this.dir, "system.txt"); fs.writeFileSync(sp, system);
    const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", MODEL, "--effort", "low",
      "--system-prompt-file", sp, "--tools", ...(search ? ["WebSearch", "--allowedTools", "WebSearch"] : [""]), "--restricted", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--json-schema", JSON.stringify(schema)];
    const js = /\.m?js$/.test(exe);
    this.p = spawn(js ? process.execPath : exe, js ? [exe, ...args] : args, { cwd: this.dir, env: { ...planOnlyEnv(), ...(js ? { ELECTRON_RUN_AS_NODE: "1" } : {}) }, windowsHide: true });
    this.p.stdout.setEncoding("utf8"); this.p.stdout.on("data", (d) => this.read(d));
    this.p.stderr.on("data", (d) => (this.err = (this.err + d).slice(-600)));
    this.p.stdin.on("error", () => {});
    this.p.on("error", (e) => this.end(e.message)); this.p.on("exit", () => this.end(this.err || "Claude Code stopped."));
  }
  read(d) {
    this.buf += d; let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.type === "system" && m.subtype === "init" && m.apiKeySource && m.apiKeySource !== "none") { this.end("Claude Code tried to use a paid API key, so ISAC stopped it."); this.kill(); }
      if (m.type === "result") this.finish(m);
    }
  }
  finish(m) {
    const job = this.job; this.job = null; if (!job) return; clearTimeout(job.t);
    if (m.is_error || m.subtype !== "success") { const t = String(m.result || "Claude couldn't answer that."); if (/log ?in|auth/i.test(t)) statusCache = null; return job.no(new Error(t)); }
    let out = m.structured_output;
    if (!out) { const t = String(m.result || ""); try { out = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)); } catch { out = { reply: t, actions: [] }; } }
    job.ok(out);
  }
  send(text) {
    this.turns++; this.used = Date.now();
    return new Promise((ok, no) => {
      this.job = { ok, no, t: setTimeout(() => { this.end("Claude took too long."); this.kill(); }, 90000) };
      this.p.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n");
    });
  }
  end(why) { if (this.dead) return; this.dead = true; if (this.job) { clearTimeout(this.job.t); this.job.no(new Error(why)); this.job = null; } fs.rm(this.dir, { recursive: true, force: true }, () => {}); }
  kill() { this.end("Restarted."); this.p.kill(); }
}
const brains = new Map(); // slot -> { key, brain }
const MODEL = "haiku"; // always, to go easy on his plan. Nothing in the settings can change it
async function brainFor({ slot, system, schema, fresh, search }) {
  search = search === true; // web search, or no tools at all. Nothing else can be switched on from the panel
  const st = await claudeStatus(); if (!st.ok) throw new Error(st.why);
  const key = JSON.stringify([system, schema, search]);
  const have = brains.get(slot);
  if (have && !have.brain.dead && have.key === key && have.brain.turns < 25 && !(fresh && have.brain.turns)) return have.brain;
  have?.brain.kill();
  const brain = new Brain(st.exe, { system, schema, search }); brains.set(slot, { key, brain }); return brain;
}
// One at a time for each slot, so a slow web search never holds up a command.
const lines = new Map();
const askClaude = (b) => { const j = (lines.get(b.slot) || Promise.resolve()).then(async () => (await brainFor(b)).send(b.text)); lines.set(b.slot, j.catch(() => {})); return j; };
// The question brains close after 10 quiet minutes to free their memory. The command one stays ready.
setInterval(() => { for (const [slot, { brain }] of brains) if (slot !== "live" && !brain.job && !brain.dead && Date.now() - brain.used > 600000) { brain.kill(); brains.delete(slot); } }, 60000).unref();

// ---- Live signals (Server-Sent Events) -------------------------------------
const clients = { hud: new Set(), panel: new Set(), screen: new Set() };
// What ISAC has on his own overlay. Kept here so OBS can reload without losing it.
let screenItems = [];
const screenNow = () => { const now = Date.now(); screenItems = screenItems.filter((i) => !i.until || i.until > now); return { items: screenItems, now, color: readSettings().accent }; };
function broadcast(to, msg) { const s = `data: ${JSON.stringify(msg)}\n\n`; for (const r of clients[to]) r.write(s); }
function stream(to, req, res) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", ...(to === "hud" ? { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Private-Network": "true" } : {}) });
  res.write("retry: 2000\n\n"); clients[to].add(res);
  if (to === "screen") res.write(`data: ${JSON.stringify(screenNow())}\n\n`);
  req.on("close", () => clients[to].delete(res));
}
setInterval(() => { for (const s of Object.values(clients)) for (const r of s) r.write(": still here\n\n"); }, 20000).unref();

// ---- Links: calls out to tools the streamer already uses ----------------------
async function callLink(name, data) {
  const l = (readSettings().links || {})[name];
  if (!l) throw new Error(`There's no link called "${name}" in my-isaac.json.`);
  const fill = (v, enc) => typeof v === "string" ? v.replace(/\{(\w+)\}/g, (m, k) => (k in data ? (enc ? encodeURIComponent(data[k]) : String(data[k])) : m)) : Array.isArray(v) ? v.map((x) => fill(x)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v;
  if (l.type === "websocket") return new Promise((ok, no) => {
    const ws = new WebSocket(fill(l.url, true)), t = setTimeout(() => { ws.close(); no(new Error(`${name} didn't answer.`)); }, 6000);
    ws.onerror = () => { clearTimeout(t); no(new Error(`Couldn't reach ${name}. Is it running?`)); };
    ws.onopen = () => { ws.send(JSON.stringify(fill(l.message))); setTimeout(() => { clearTimeout(t); ws.close(); ok("Sent."); }, 250); };
  });
  let r; const method = l.method || (l.body ? "POST" : "GET");
  try { r = await fetch(fill(l.url, true), { method, headers: { ...(l.body ? { "Content-Type": "application/json" } : {}), ...l.headers }, body: l.body ? JSON.stringify(fill(l.body)) : undefined, signal: AbortSignal.timeout(8000) }); }
  catch { throw new Error(`Couldn't reach ${name}. Is it running?`); }
  if (!r.ok) throw new Error(`${name} answered with error ${r.status}.`);
  return (await r.text()).slice(0, 500) || "Done.";
}

// ---- Requests from other tools: POST /api/do -----------------------------------
const waiting = new Map(); let seq = 0;
function relay(body) {
  if (!clients.panel.size) return Promise.reject(Object.assign(new Error("ISAC's window isn't open."), { code: 503 }));
  const id = ++seq;
  return new Promise((ok, no) => {
    waiting.set(id, { ok, no });
    const [first] = clients.panel; first.write(`data: ${JSON.stringify({ type: "do", id, body })}\n\n`);
    setTimeout(() => { if (waiting.delete(id)) no(new Error("ISAC didn't answer in time.")); }, 90000);
  });
}

// ---- Web server -----------------------------------------------------------------
const body = (req) => new Promise((ok, no) => { let s = ""; req.setEncoding("utf8"); req.on("data", (d) => { s += d; if (s.length > 1e6) { no(new Error("Too big.")); req.destroy(); } }); req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { no(new Error("That isn't valid JSON.")); } }); });
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN), p = url.pathname, origin = req.headers.origin;
  const json = (code, o) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  // Only answer to this PC's own address (stops other websites reaching in).
  if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return json(403, { error: "Wrong address." });
  try {
    if (p === "/events") return stream("hud", req, res);
    if (p.startsWith("/api/")) {
      const own = !origin || origin === ORIGIN || origin === `http://127.0.0.1:${PORT}`;
      let guest = false;
      if (!own && p === "/api/do") guest = (readSettings().allowedPages || []).includes(origin);
      if (guest) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Access-Control-Allow-Headers", "content-type, x-isaac"); res.setHeader("Access-Control-Allow-Private-Network", "true"); if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); } }
      if (!own && !guest) return json(403, { error: "That page isn't allowed. Add its address to allowedPages in my-isaac.json." });
      if (p === "/api/panel") return req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin" ? json(403, {}) : stream("panel", req, res);
      if (req.method !== "GET" && req.headers["x-isaac"] !== "1") return json(403, { error: "Add the header X-Isaac: 1." });
      if (p === "/api/settings" && req.method === "GET") return json(200, readSettings());
      if (p === "/api/settings" && req.method === "PUT") { writeSettings(await body(req)); return json(200, { ok: true }); }
      if (p === "/api/claude" && req.method === "GET") { const { exe, ...s } = await claudeStatus(url.searchParams.has("fresh")); return json(200, s); }
      if (p === "/api/login" && req.method === "POST") {
        const exe = findClaude(); if (!exe) throw new Error("Claude Code isn't installed.");
        const c = WIN ? spawn("cmd.exe", ["/c", "start", "Sign in to Claude", exe, "auth", "login", "--claudeai"], { env: planOnlyEnv(), detached: true, stdio: "ignore" }) : spawn(exe, ["auth", "login", "--claudeai"], { env: planOnlyEnv(), detached: true, stdio: "ignore" });
        c.on("error", () => {}); c.unref(); statusCache = null; return json(200, { ok: true });
      }
      if (p === "/api/claude/install" && req.method === "POST") { await installClaude(); return json(200, { ok: true }); }
      if (p === "/api/check" && req.method === "GET") return json(200, { result: await checkFile(url.searchParams.has("actions") ? ["--actions"] : []) });
      if (p === "/api/login-return" && req.method === "POST") {
        if (origin !== ORIGIN) return json(403, { error: "Wrong page." });
        const b = await body(req); broadcast("panel", { type: "login", hash: String(b.hash || "").slice(0, 2000), search: String(b.search || "").slice(0, 500) });
        return json(200, { ok: clients.panel.size > 0 });
      }
      if (p === "/api/whisper" && req.method === "GET") return json(200, whisper.state());
      if (p === "/api/whisper/install" && req.method === "POST") { whisper.setUp(); return json(200, whisper.state()); }
      if (p === "/api/hear" && req.method === "POST") {
        if (!whisper.state().ready) throw new Error("The speech engine isn't ready.");
        const parts = []; let n = 0; for await (const c of req) { n += c.length; if (n > 1.5e6) throw new Error("That was too long."); parts.push(c); }
        const b = Buffer.concat(parts), pcm = new Int16Array(b.length >> 1); for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16LE(i * 2);
        return json(200, { text: await timed("speech", () => whisper.hear(whisper.wav(pcm), (url.searchParams.get("hints") || "").slice(0, 700))) });
      }
      if (p === "/api/ask" && req.method === "POST") { const b = await body(req); return json(200, await (b.slot === "live" ? timed("claude", () => askClaude(b)) : askClaude(b))); }
      if (p === "/api/restart-claude" && req.method === "POST") { for (const { brain } of brains.values()) brain.kill(); brains.clear(); statusCache = null; return json(200, { ok: true }); }
      if (p === "/api/warm" && req.method === "POST") { await brainFor(await body(req)); return json(200, { ok: true }); }
      if (p === "/api/signal" && req.method === "POST") {
        const m = await body(req);
        broadcast("hud", m); return json(200, { ok: true, listeners: clients.hud.size });
      }
      if (p === "/api/screen" && req.method === "GET") return json(200, { ...screenNow(), watching: clients.screen.size });
      if (p === "/api/screen" && req.method === "POST") { const b = await body(req); screenItems = (Array.isArray(b.items) ? b.items : []).slice(-8); broadcast("screen", screenNow()); return json(200, { ...screenNow(), watching: clients.screen.size }); }
      if (p === "/api/usage" && req.method === "GET") return json(200, await usage());
      if (p === "/api/spotify" && req.method === "POST") return json(200, await spotify((await body(req)).do));
      if (p === "/api/link" && req.method === "POST") { const b = await body(req); return json(200, { result: await callLink(b.link, b.data || {}) }); }
      if (p === "/api/do" && req.method === "POST") return json(200, { result: await relay(await body(req)) });
      if (p === "/api/done" && req.method === "POST") { const b = await body(req), w = waiting.get(b.id); waiting.delete(b.id); b.error ? w?.no(new Error(b.error)) : w?.ok(b.result); return json(200, {}); }
      return json(404, { error: "Nothing here." });
    }
    if (p === "/screen-feed") return stream("screen", req, res);
    // His Claude can restyle the overlay with this file. Missing is fine.
    if (p === "/overlay.css") { let css = ""; try { css = fs.readFileSync(path.join(DATA, "overlay.css")); } catch { /* none yet */ } res.writeHead(200, { "Content-Type": "text/css", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); return res.end(css); }
    const file = path.normalize(path.join(APP, p === "/screen" ? "screen.html" : p === "/" ? (isApp(req) ? "index.html" : "return.html") : decodeURIComponent(p)));
    if (!file.startsWith(APP + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(404, { error: "Not found." });
    res.writeHead(200, { "Content-Type": (TYPES[path.extname(file)] || "application/octet-stream") + (/\.(html|js|css)$/.test(file) ? "; charset=utf-8" : ""), "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
    fs.createReadStream(file).pipe(res);
  } catch (e) { if (!res.headersSent) json(e.code === 503 ? 503 : 500, { error: e.message }); }
});

export const url = ORIGIN + "/";
export const start = () => new Promise((ok, no) => { server.once("error", no); server.listen(PORT, "127.0.0.1", () => { whisper.start(); ok(); }); });
export function stop() { for (const { brain } of brains.values()) brain.kill(); whisper.stop(); stopSpotify(); server.closeAllConnections?.(); server.close(); }

// "node server.js" runs ISAC without the app, for working on him.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await start().catch((e) => { console.error(e.message); process.exit(1); });
  console.log("ISAC is running at " + url + " (set ISAAC_BROWSER=1 to open him in a browser)");
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => { stop(); process.exit(0); });
  process.on("exit", () => whisper.stop());
}
