// The Windows app: window, tray icon, saved logins, updates and starting with Windows.
// The work itself is in server.js (this PC only) and app/ (the control panel).
import { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, session, safeStorage, nativeImage, clipboard } from "electron";
import updater from "electron-updater";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = import.meta.dirname, WIN = process.platform === "win32";
if (process.env.ISAAC_PROFILE) app.setPath("userData", process.env.ISAAC_PROFILE); // for tests
if (!app.requestSingleInstanceLock()) app.exit(0);
app.setAppUserModelId("com.samwoodhall.isaac");

const SAVED = app.getPath("userData"), LOGINS = path.join(SAVED, "logins.bin"), PLACE = path.join(SAVED, "window.json");
// His settings and his Claude's guides: easy to find, and never touched by an update or uninstall.
const DATA = (process.env.ISAAC_DATA ||= path.join(app.getPath("documents"), "Isaac"));
if (app.isPackaged) process.env.ISAAC_RUNTIME = path.join(process.resourcesPath, "runtime");
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
const put = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + ".tmp", d); fs.renameSync(f + ".tmp", f); };

// ---- Files his Claude reads. Refreshed when the version changes. ----
function copyGuides() {
  const mark = path.join(SAVED, "guides.json"); if (readJson(mark)?.version === app.getVersion() && fs.existsSync(path.join(DATA, "CLAUDE.md"))) return;
  const walk = (from, to) => { fs.mkdirSync(to, { recursive: true }); for (const e of fs.readdirSync(from, { withFileTypes: true })) { const a = path.join(from, e.name), b = path.join(to, e.name); e.isDirectory() ? walk(a, b) : fs.writeFileSync(b, fs.readFileSync(a)); } };
  walk(path.join(ROOT, "guides"), DATA); put(mark, JSON.stringify({ version: app.getVersion() }));
}
// Brings settings over from the older version that ran from a folder, and stops it starting with Windows.
function moveFromOld() {
  if (!WIN) return;
  const link = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Isaac.lnk");
  let old; try { old = shell.readShortcutLink(link); } catch { return; }
  if (!/Start Isaac\.bat$/i.test(old.target)) return;
  const was = path.join(path.dirname(old.target), "my-isaac.json"), now = path.join(DATA, "my-isaac.json");
  if (fs.existsSync(was) && !fs.existsSync(now)) { fs.mkdirSync(DATA, { recursive: true }); fs.copyFileSync(was, now); }
  shell.trashItem(link).catch(() => {}); startsWithWindows(true);
}
// Old folders can be anywhere, and there's often more than one copy, so look for them instead of asking.
const SKIP = /^(node_modules|appdata|windows|program files.*|\$.*|\..*|backups|reference)$/i;
function search(from, depth) {
  const got = []; let left = 6000;
  const walk = (dir, d) => {
    if (left-- <= 0) return; let all; try { all = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (all.some((e) => e.name === "my-isaac.json" && e.isFile()) && path.resolve(dir) !== path.resolve(DATA)) got.push(dir);
    if (d > 0) for (const e of all) if (e.isDirectory() && !SKIP.test(e.name) && path.resolve(dir, e.name) !== path.resolve(DATA, "backups")) walk(path.join(dir, e.name), d - 1);
  };
  walk(from, depth); return got;
}
// Reads a settings file however it was saved: Notepad can save in a different encoding, and hand edits often leave a spare comma.
function readOld(file) {
  const raw = fs.readFileSync(file); let t = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString("utf16le") : raw.toString("utf8"); t = t.replace(/^\uFEFF/, "");
  let s; try { s = JSON.parse(t); } catch (e) { try { s = JSON.parse(t.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (m, str) => str || "")); } catch { throw new Error("The settings file in that folder has a typo in it, so it can't be read: " + e.message); } }
  if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("The settings file in that folder isn't ISAC's."); return s;
}
const count = (s) => ({ commands: Array.isArray(s.commands) ? s.commands.length : 0, links: Object.keys(s.links || {}).length });
const describe = (dir) => { const f = path.join(dir, "my-isaac.json"), s = readOld(f); return { dir, ...count(s), twitch: !!s.clientId, when: fs.statSync(f).mtimeMs }; };
let found = [];
function findOld() {
  const places = [], sure = [];
  for (const k of ["desktop", "downloads", "documents", "home"]) try { places.push([app.getPath(k), k === "home" ? 2 : 3]); } catch { /* not there */ }
  if (WIN) for (const l of [path.join(app.getPath("desktop"), "Isaac.lnk"), path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Isaac.lnk")]) try { const t = shell.readShortcutLink(l).target; if (/Start Isaac\.bat$/i.test(t)) sure.push(path.dirname(t)); } catch { /* no shortcut */ }
  const dirs = new Set([...sure.flatMap((d) => search(d, 0)), ...places.flatMap(([d, n]) => search(d, n))].map((d) => path.resolve(d)));
  found = [...dirs].map((d) => { try { return describe(d); } catch { return null; } }).filter(Boolean).sort((a, b) => b.when - a.when).slice(0, 6);
  return found;
}
const empty = (v) => v === undefined || v === null || v === "" || (typeof v === "object" && !Object.keys(v).length);
function importFrom(chosen) {
  let from = search(chosen, 4).concat(search(path.dirname(chosen), 0)); // the folder itself, anything inside it, or one up
  const ok = []; let bad; for (const d of from) try { ok.push(describe(d)); } catch (e) { bad = e; }
  if (!ok.length) {
    if (bad) throw bad;
    if (path.resolve(chosen) === path.resolve(DATA)) throw new Error("That's the folder ISAC already uses, so those settings are already in.");
    throw new Error(fs.existsSync(path.join(chosen, "Start Isaac.bat")) || fs.existsSync(path.join(chosen, "Isaac", "Start Isaac.bat")) ? "That copy of ISAC was never set up, so there's nothing in it. You may have another copy somewhere else." : "There's no ISAC setup in that folder. Look for the one with my-isaac.json in it.");
  }
  from = ok.sort((a, b) => b.commands + b.links - a.commands - a.links || b.when - a.when)[0].dir;
  const s = readOld(path.join(from, "my-isaac.json")), file = path.join(DATA, "my-isaac.json"); let now = {};
  if (fs.existsSync(file)) { now = readOld(file); fs.copyFileSync(file, path.join(DATA, "my-isaac-before-import.json")); }
  delete s.mic; // the old version ran in a browser, which names microphones differently
  for (const k of ["practice", "standby"]) delete s[k]; // whether he's live is up to this app
  for (const k of Object.keys(s)) if (empty(s[k]) && !empty(now[k])) delete s[k]; // blanks never wipe what's set up here
  const all = { ...now, ...s, practice: now.practice ?? true, links: { ...now.links, ...s.links }, mishears: { ...now.mishears, ...s.mishears } }; // adds to what's here, and the old one wins if both have it
  if (Array.isArray(now.commands)) all.commands = [...(s.commands || []), ...now.commands.filter((c) => !(s.commands || []).some((o) => o.name === c.name))];
  put(file, JSON.stringify(all, null, 2) + "\n");
  const notes = path.join(from, "NOTES.md"); if (fs.existsSync(notes) && !fs.existsSync(path.join(DATA, "NOTES.md"))) fs.copyFileSync(notes, path.join(DATA, "NOTES.md"));
  return { ...count(s), twitch: !!s.clientId, obs: !empty(s.obsAddress), words: Object.keys(s.mishears || {}).length, from };
}
const startsWithWindows = (on) => { if (on !== undefined) app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] }); return app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin; };

// ---- Logins: encrypted for this Windows user ----
const readLogins = () => { try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(LOGINS))); } catch { return null; } };
const saveLogins = (o) => { try { put(LOGINS, safeStorage.encryptString(JSON.stringify(o))); return true; } catch { return false; } };

// ---- Updates ----
const { autoUpdater } = updater; autoUpdater.autoDownload = false; autoUpdater.autoInstallOnAppQuit = true;
let update = { stage: "none" };
const tell = (u) => { update = { ...update, ...u }; win?.webContents.send("update", update); };
const notes = (n) => (Array.isArray(n) ? n.map((x) => x.note).join("\n") : String(n || "")).replace(/<\/(li|p|h\d)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").split("\n").map((l) => l.replace(/^[-*\s]+/, "").trim()).filter(Boolean).slice(0, 8).map((l) => l.slice(0, 200));
autoUpdater.on("update-available", (i) => tell({ stage: "ready", version: i.version, notes: notes(i.releaseNotes), problem: "" }));
autoUpdater.on("update-not-available", () => tell({ stage: "latest", problem: "" }));
autoUpdater.on("download-progress", (p) => tell({ stage: "downloading", pc: Math.floor(p.percent) }));
autoUpdater.on("update-downloaded", () => tell({ stage: "downloaded" }));
autoUpdater.on("error", (e) => tell({ stage: update.stage === "downloading" ? "ready" : update.stage, problem: "Couldn't update: " + String(e?.message || e).split("\n")[0].slice(0, 200) }));
const check = () => (app.isPackaged || process.env.ISAAC_TEST_UPDATES ? autoUpdater.checkForUpdates() : Promise.resolve()).catch(() => {});

// ---- Window and tray ----
let win, tray, quitting = false, server, told = false;
function openWindow(hidden) {
  const at = readJson(PLACE) || {};
  win = new BrowserWindow({ width: at.width || 1240, height: at.height || 860, minWidth: 380, minHeight: 480, show: false, title: "ISAC", backgroundColor: "#131415", autoHideMenuBar: true, icon: path.join(ROOT, "build", "icon.png"),
    webPreferences: { preload: path.join(ROOT, "preload.cjs"), backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required", spellcheck: false } });
  win.webContents.setUserAgent(win.webContents.getUserAgent() + " IsaacApp");
  // Links open in the normal browser. This window only ever shows Isaac.
  const outside = (u) => { if (/^https:\/\//.test(u)) shell.openExternal(u); };
  win.webContents.setWindowOpenHandler(({ url }) => (outside(url), { action: "deny" }));
  win.webContents.on("will-navigate", (e, u) => { if (!u.startsWith(server.url)) { e.preventDefault(); outside(u); } });
  win.webContents.on("render-process-gone", () => setTimeout(() => !quitting && win.reload(), 1000));
  win.once("ready-to-show", () => { if (!hidden) win.show(); });
  win.on("close", (e) => {
    if (!win.isMaximized() && !win.isMinimized()) try { const { width, height } = win.getBounds(); put(PLACE, JSON.stringify({ width, height })); } catch { /* fine */ }
    if (quitting) return;
    e.preventDefault(); win.hide(); // stays by the clock, so commands keep working
    if (!told && !readJson(path.join(SAVED, "told.json"))) { told = true; try { put(path.join(SAVED, "told.json"), "{}"); } catch { /* fine */ } tray?.displayBalloon?.({ title: "ISAC's still listening", content: "He's in the icons by the clock. Right-click him there to quit." }); }
  });
  win.loadURL(server.url);
}
const show = () => { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); };
function addTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ROOT, "build", WIN ? "icon.ico" : "tray.png"))); tray.setToolTip("ISAC"); tray.on("click", show);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: "Open ISAC", click: show }, { label: "Open his folder", click: () => shell.openPath(DATA) }, { type: "separator" }, { label: "Quit ISAC", click: () => app.quit() }]));
}

// ---- What the control panel can ask the app for. Only Isaac's own page can ask. ----
const own = (e) => { if (new URL(e.senderFrame.url).origin + "/" !== server.url) throw new Error("Not allowed."); };
ipcMain.on("logins", (e) => { own(e); e.returnValue = readLogins(); });
ipcMain.on("save-logins", (e, o) => { own(e); e.returnValue = saveLogins(o); });
const ASKS = {
  ...(process.env.ISAAC_PROFILE ? { importTest: (p) => importFrom(p), findTest: (p) => (found = search(p, 3).map(describe)) } : {}), // tests can't click a folder picker
  about: () => ({ version: app.getVersion(), windows: os.version() + " " + os.release(), memory: Math.round(os.totalmem() / 2 ** 30) + " GB", folder: DATA, startsWithWindows: startsWithWindows(), update }),
  check: async () => { await check(); return update; },
  download: () => { tell({ stage: "downloading", pc: 0 }); autoUpdater.downloadUpdate().catch(() => {}); },
  restart: () => { quitting = true; server.stop(); autoUpdater.quitAndInstall(true, true); },
  startWithWindows: (on) => startsWithWindows(!!on),
  openFolder: () => shell.openPath(DATA),
  signIn: (u) => { if (!/^https:\/\/id\.twitch\.tv\/oauth2\/authorize\?/.test(u)) throw new Error("Not a Twitch sign-in."); return shell.openExternal(u); },
  copy: (t) => clipboard.writeText(String(t).slice(0, 50000)),
  show,
  // Copies what's useful from an older ISAC folder. The old folder is only read.
  findOld: () => findOld(),
  importFound: (i) => { const f = found[Number(i)]; if (!f) throw new Error("Look for it again first."); return importFrom(f.dir); },
  importOld: async () => {
    const r = await dialog.showOpenDialog(win, { title: "Choose your old ISAC folder", defaultPath: app.getPath("downloads"), buttonLabel: "Import", properties: ["openDirectory"] });
    return r.canceled ? null : importFrom(r.filePaths[0]);
  },
};
ipcMain.handle("ask", (e, what, value) => { own(e); if (!Object.hasOwn(ASKS, what)) throw new Error("Unknown."); return ASKS[what](value); });

app.on("second-instance", show);
app.on("before-quit", () => { quitting = true; });
app.on("will-quit", () => server?.stop());
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  if (!WIN && process.env.ISAAC_PROFILE) safeStorage.setUsePlainTextEncryption?.(true); // tests on Linux
  const problem = (m) => { dialog.showErrorBox("ISAC couldn't start", m); app.exit(1); };
  try { moveFromOld(); } catch { /* the Set up tab has a button for it */ }
  try { copyGuides(); } catch (e) { return problem(`He can't save to ${DATA}.\n\n${e.message}`); }
  server = await import("./server.js");
  // Microphone for Isaac's own page. Nothing else is allowed.
  session.defaultSession.setPermissionRequestHandler((wc, what, ok, d) => ok(what === "media" && d.requestingUrl.startsWith(server.url) && !(d.mediaTypes || []).includes("video")));
  session.defaultSession.setPermissionCheckHandler((wc, what, origin) => what === "media" && origin.replace(/\/?$/, "/") === server.url);
  try { await server.start(); } catch (e) { return problem(e.code === "EADDRINUSE" ? "Another copy of ISAC is already running. Close the old black window, then open him again." : e.message); }
  addTray(); openWindow(process.argv.includes("--hidden"));
  // Looks for an update when he opens. Tries again if the internet isn't up yet.
  for (let i = 0; i < 4 && update.stage === "none"; i++) { await check(); if (update.stage === "none") await new Promise((r) => setTimeout(r, 30000)); }
});
