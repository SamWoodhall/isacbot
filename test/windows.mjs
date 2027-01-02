import os from "node:os";
// Installs the built app on Windows and checks it does what it says.
import { chromium } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs"; import path from "node:path";
const OUT = path.resolve("test/out"); fs.mkdirSync(OUT, { recursive: true });
const ps = (c) => execFileSync("powershell.exe", ["-NoProfile", "-Command", c], { encoding: "utf8" }).trim();
const DATA = path.join(ps("[Environment]::GetFolderPath('MyDocuments')"), "Isaac"), EXE = path.join(process.env.LOCALAPPDATA, "Programs", "isaac", "Isaac.exe"), SAVED = path.join(process.env.APPDATA, "Isaac");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let bad = 0;
const ok = (n, v, x = "") => { console.log(v ? "ok   " : "FAIL ", n, v ? "" : x); if (!v) bad++; };
const until = async (f, secs) => { for (let i = 0; i < secs; i++) { try { const v = await f(); if (v) return v; } catch { /* not yet */ } await sleep(1000); } return null; };
// Opens Settings and one of its steps. Works on the older layout too, for the update test.
const step = async (p, name) => { await p.click("#tabs >> text=/^(Set up|Settings)$/"); await sleep(300); await p.evaluate((n) => { for (const d of document.querySelectorAll("details.step")) if (d.querySelector("h3").textContent === n) d.open = true; }, name); await sleep(200); };
const quit = async () => { try { execFileSync("taskkill", ["/IM", "Isaac.exe", "/T", "/F"], { stdio: "ignore" }); } catch { /* not running */ } await sleep(2500); };
async function open() {
  spawn(EXE, ["--remote-debugging-port=9333"], { detached: true, stdio: "ignore", env: { ...process.env, ISAAC_MEDIA_APP: "testplayer" } }).unref();
  const b = await until(() => chromium.connectOverCDP("http://127.0.0.1:9333"), 60); if (!b) throw new Error("Isaac didn't open");
  const p = await until(() => b.contexts()[0].pages()[0], 20); await p.waitForSelector("nav button", { timeout: 30000 }); await sleep(1500); return p;
}
try {
  execFileSync(path.resolve(process.argv[2] || "dist/Isaac-Setup.exe"), ["/S"]); await sleep(3000); await quit();
  ok("installed without admin", fs.existsSync(EXE));
  ok("Microsoft runtime files included", fs.readdirSync(path.join(path.dirname(EXE), "resources", "runtime")).length === 4);
  ok("Start menu says ISAC", fs.existsSync(path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "ISAC.lnk")));
  let p = await open(); const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  ok("welcome offers importing", await p.isVisible("text=Import my old ISAC")); await p.screenshot({ path: path.join(OUT, "home.png") }); await step(p, "Claude"); await p.screenshot({ path: path.join(OUT, "setup.png"), fullPage: true });
  ok("guides in Documents", fs.existsSync(path.join(DATA, "CLAUDE.md")));
  await step(p, "Twitch app"); await p.fill('.step:has(h3:text("Twitch app")) input', "abc123"); await p.keyboard.press("Tab");
  await step(p, "OBS"); await p.fill(".step:has(#obs-why) input[type=password]", "topsecret"); await p.keyboard.press("Tab"); await sleep(1000);
  ok("settings saved", JSON.parse(fs.readFileSync(path.join(DATA, "my-isaac.json"), "utf8")).clientId === "abc123");
  ok("logins encrypted", !fs.readFileSync(path.join(SAVED, "logins.bin")).includes("topsecret"));
  const check = await (await fetch("http://localhost:4747/api/check")).json(); ok("settings check", /All good/.test(check.result), check.result);
  // Claude's link, with the real installer
  await step(p, "Claude"); await p.click("text=Install Claude's link"); ok("Claude's link installs", await until(() => p.isVisible("text=Sign in to Claude"), 240), await p.innerText("#view"));
  // Voice, with the real download and real speech
  await step(p, "Voice"); await p.click('button:text-is("Set up voice")'); const ready = await until(async () => (await (await fetch("http://localhost:4747/api/whisper")).json()).ready, 300);
  ok("voice sets up", ready, JSON.stringify(await (await fetch("http://localhost:4747/api/whisper")).json()));
  if (ready) {
    const wav = path.join(OUT, "say.wav");
    ps(`Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $f=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono); $s.SetOutputToWaveFile('${wav}',$f); $s.Speak('Hey Isaac, start a poll, left or right.'); $s.Dispose()`);
    const r = await (await fetch("http://localhost:4747/api/hear", { method: "POST", headers: { "X-Isaac": "1", "Content-Type": "application/octet-stream" }, body: fs.readFileSync(wav).subarray(46) })).json();
    console.log("     heard:", JSON.stringify(r)); ok("understands speech", /poll/i.test(r.text || ""));
  }
  // An old version left in Downloads, as people really have it
  const old = path.join(os.homedir(), "Downloads", "Isaac", "Isaac"); fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, "my-isaac.json"), JSON.stringify({ name: "Isaac", model: "haiku", mic: "fromabrowser", practice: false, mishears: { spain: "spin" }, commands: [{ name: "old_one", description: "d", steps: [{ action: "say", with: { text: "x" } }] }], links: { old_link: { about: "a", url: "http://127.0.0.1:3000/x" } } }));
  const mine = () => JSON.parse(fs.readFileSync(path.join(DATA, "my-isaac.json"), "utf8")), was = mine();
  await p.click("#tabs >> text=Settings"); await p.click(".settings nav >> text=Connections"); await p.click('text="Import old setup"'); await p.click('#olds >> text="Import this"', { timeout: 20000 }); await sleep(1500);
  ok("old setup found and imported", mine().commands.some((c) => c.name === "old_one") && mine().links.old_link && mine().mishears.spain === "spin" && !mine().mic && (was.clientId || "") === (mine().clientId || "")); await p.screenshot({ path: path.join(OUT, "import.png") });
  // His overlay, and the real StreamElements list
  const view = await chromium.launch({ channel: "msedge" }), ov = await view.newPage(); await ov.goto("http://localhost:4747/screen"); await sleep(800);
  await p.click(".settings nav >> text=On screen"); await p.click('text="Test it"'); ok("overlay shows things", await until(async () => (await ov.innerText("body")).trim(), 6)); await p.screenshot({ path: path.join(OUT, "screen.png") }); await view.close();
  await p.click(".settings nav >> text=Connections"); await step(p, "StreamElements"); await p.fill("[name=se]", "streamelements"); await p.click('.step:has([name=se]) button:text-is("Connect")'); await sleep(7000);
  console.log("     StreamElements:", await p.innerText("#toast").catch(() => ""), "| saved:", JSON.parse(fs.readFileSync(path.join(DATA, "my-isaac.json"), "utf8")).seChannel);
  // Music. A tiny app stands in for Spotify, because it uses the same Windows media controls.
  const fw = "C:/Windows/Microsoft.NET/Framework64/v4.0.30319/", kit = "C:/Program Files (x86)/Windows Kits/10/UnionMetadata/", gac = "C:/Windows/Microsoft.NET/assembly/GAC_MSIL/System.Runtime/", tune = path.join(OUT, "testplayer.exe");
  const v = fs.readdirSync(kit).filter((d) => /^10/.test(d) && fs.existsSync(kit + d + "/Windows.winmd")).at(-1);
  execFileSync(fw + "csc.exe", ["/nologo", "/target:winexe", "/out:" + tune, `/r:${kit}${v}/Windows.winmd`, `/r:${fw}System.Runtime.WindowsRuntime.dll`, `/r:${fw}System.Runtime.InteropServices.WindowsRuntime.dll`, `/r:${gac}${fs.readdirSync(gac)[0]}/System.Runtime.dll`, "/r:System.Windows.Forms.dll", path.resolve("test/player.cs")], { stdio: "inherit" });
  const player = spawn(tune);
  const music = async (what) => (await fetch("http://localhost:4747/api/spotify", { method: "POST", headers: { "X-Isaac": "1", "Content-Type": "application/json" }, body: JSON.stringify({ do: what }) })).json();
  const on = await until(async () => { const r = await music("now"); return r.title && r; }, 40); console.log("     now:", JSON.stringify(on || await music("now")));
  ok("music: reads the song", on?.title === "Track 1" && on.artist === "Test Band");
  const t0 = Date.now(), skipped = await music("next"); console.log("     skip:", JSON.stringify(skipped), Date.now() - t0 + "ms"); ok("music: skips", skipped.title === "Track 2");
  await music("pause"); await sleep(800); ok("music: pauses", (await music("now")).playing === false); await music("play"); await sleep(800); ok("music: plays", (await music("now")).playing === true);
  player.kill(); await sleep(1500); ok("music: says when it's closed", /isn't playing on this PC/.test((await music("next")).error || ""));
  await p.click(".settings nav >> text=About"); await p.click('text="Copy report"'); await until(async () => (await p.innerText("#report")).includes("Recent errors"), 40); const report = await p.innerText("#report"); console.log(report); ok("report shows speed and use", /ISAC: \d+MB memory/.test(report) && /Speech engine: \d+MB memory/.test(report) && /Speech to text: middle \d+ms/.test(report)); ok("report has no secrets", !/topsecret|abc123/.test(report));
  await p.screenshot({ path: path.join(OUT, "after.png"), fullPage: true }); ok("no errors in the window", !errors.length, errors.join("; "));
  await quit(); p = await open(); await step(p, "OBS");
  ok("logins kept after restart", (await p.inputValue(".step:has(#obs-why) input[type=password]")) === "topsecret");
  await quit(); execFileSync(path.join(path.dirname(EXE), "Uninstall Isaac.exe"), ["/S"]); await until(() => !fs.existsSync(EXE), 30);
  ok("uninstalls, and keeps his settings", !fs.existsSync(EXE) && fs.existsSync(path.join(DATA, "my-isaac.json")));
} catch (e) { ok("finished", false, e.stack); }
await quit(); console.log(bad ? `${bad} failed` : "All passed"); process.exit(bad ? 1 : 0);
