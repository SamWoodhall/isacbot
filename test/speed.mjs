// Measures how fast ISAC is and what he uses, with the real installed app. It reports and never fails a build.
import { chromium } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const OUT = path.resolve("test/out"); fs.mkdirSync(OUT, { recursive: true });
const ps = (c) => execFileSync("powershell.exe", ["-NoProfile", "-Command", c], { encoding: "utf8" }).trim();
const DATA = path.join(ps("[Environment]::GetFolderPath('MyDocuments')"), "Isaac"), EXE = path.join(process.env.LOCALAPPDATA, "Programs", "isaac", "Isaac.exe"), CORES = os.cpus().length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, secs, gap = 1000) => { const t = Date.now(); while (Date.now() - t < secs * 1000) { try { const v = await f(); if (v) return v; } catch { /* not yet */ } await sleep(gap); } return null; };
const say = (...a) => console.log("SPEED", ...a), mid = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];
const quit = async () => { try { execFileSync("taskkill", ["/IM", "Isaac.exe", "/T", "/F"], { stdio: "ignore" }); } catch { /* not running */ } await sleep(2500); };
const json = async (u, o) => (await fetch("http://localhost:4747" + u, o)).json(), X = { "X-Isaac": "1", "Content-Type": "application/json" };
// Memory is the number Task Manager shows. Processor is a share of the whole PC.
function look() {
  const list = JSON.parse(ps(`$w=@{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | %{ $w[[int]$_.IDProcess]=[double]$_.WorkingSetPrivate }; ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | ?{ $_.Name -match '^(Isaac|whisper-server|claude)\\.exe$' -or $_.CommandLine -match 'spotify\\.ps1' } | %{ @{ n=$_.Name; c=[string]$_.CommandLine; cpu=([double]$_.KernelModeTime+[double]$_.UserModeTime)/1e7; mb=$w[[int]$_.ProcessId]/1MB } })`));
  const out = {}; for (const p of list) { const k = /^Isaac/.test(p.n) ? "app" : /whisper/.test(p.n) ? "speech" : /claude/.test(p.n) ? "claude" : "music"; (out[k] ||= { mb: 0, cpu: 0 }); out[k].mb += p.mb; out[k].cpu += p.cpu; }
  return { at: Date.now(), out };
}
async function measure(name, secs) {
  const a = look(); await sleep(secs * 1000); const b = look(), s = (b.at - a.at) / 1000;
  say(name + ":", Object.entries(b.out).map(([k, v]) => `${k} ${Math.round(v.mb)}MB ${(((v.cpu - (a.out[k]?.cpu || 0)) / s / CORES) * 100).toFixed(1)}%`).join(", "));
}
async function open(mic) {
  const t = Date.now(); spawn(EXE, ["--remote-debugging-port=9333", ...(mic ? ["--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + mic] : [])], { detached: true, stdio: "ignore" }).unref();
  const b = await until(() => chromium.connectOverCDP("http://127.0.0.1:9333"), 60, 50), p = await until(() => b.contexts()[0].pages()[0], 20, 50); await p.waitForSelector("nav button"); return { p, ms: Date.now() - t };
}
const settings = (o) => { const f = path.join(DATA, "my-isaac.json"); let s = {}; try { s = JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* new */ } fs.writeFileSync(f, JSON.stringify({ ...s, ...o }, null, 2)); };
const speak = (file, lines) => ps(`Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $f=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono); $s.SetOutputToWaveFile('${file}',$f); $b=New-Object System.Speech.Synthesis.PromptBuilder; ${lines.map(([t, gap]) => `$b.AppendText('${t}'); $b.AppendBreak([TimeSpan]::FromMilliseconds(${gap}));`).join(" ")} $s.Speak($b); $s.Dispose()`);
try {
  say(`PC: ${os.cpus()[0].model}, ${CORES} threads, ${Math.round(os.totalmem() / 2 ** 30)}GB, no graphics card`);
  execFileSync(path.resolve("dist/Isaac-Setup.exe"), ["/S"]); await sleep(3000); await quit();
  say("installed size:", ps(`[math]::Round((Get-ChildItem '${path.dirname(EXE)}' -Recurse -File | Measure-Object Length -Sum).Sum/1MB)`) + "MB");
  const opens = []; let p; for (let i = 0; i < 5; i++) { const o = await open(); p = o.p; opens.push(o.ms); if (i < 4) await quit(); } say("opens in ms:", opens.join(", "));
  await sleep(8000); await measure("window open, doing nothing", 30);
  await fetch("http://localhost:4747/api/do", { method: "POST", headers: X, body: JSON.stringify({ action: "shoutout", inputs: { user: "test" } }) }).catch(() => {});
  await p.click("#tabs >> text=Settings"); await p.evaluate(() => { for (const d of document.querySelectorAll("details.step")) if (/^(Voice|Claude)$/.test(d.querySelector("h3").textContent)) d.open = true; });
  await p.click('button:text-is("Set up voice")'); if (!(await until(async () => (await json("/api/whisper")).ready, 300))) throw new Error("voice didn't set up");
  // How long one spoken request takes to read
  const wavs = [["short", "Hey Isaac, clip that."], ["normal", "Hey Isaac, start a poll, left or right."], ["long", "Hey Isaac, pin a message that says the giveaway rules are in the discord, and keep it up for ten minutes."]];
  for (const [n, t] of wavs) {
    const f = path.join(OUT, n + ".wav"); speak(f, [[t, 100]]); const pcm = fs.readFileSync(f).subarray(46), times = []; let text = "";
    for (let i = 0; i < 8; i++) { const a = performance.now(); text = (await json("/api/hear", { method: "POST", headers: { ...X, "Content-Type": "application/octet-stream" }, body: pcm })).text; times.push(performance.now() - a); }
    say(`reads a ${(pcm.length / 32000).toFixed(1)}s request (${n}):`, `middle ${Math.round(mid(times))}ms, slowest ${Math.round(Math.max(...times))}ms`, JSON.stringify(text));
  }
  // Running a command with no Claude involved
  settings({ practice: true, commands: [{ name: "quick", description: "test", steps: [{ action: "say", with: { text: "hi" } }] }] }); await sleep(2500);
  const runs = []; let last; for (let i = 0; i < 10; i++) { const a = performance.now(); last = await json("/api/do", { method: "POST", headers: X, body: JSON.stringify({ command: "quick" }) }); runs.push(performance.now() - a); await sleep(150); } say("runs a command:", `middle ${Math.round(mid(runs))}ms`, JSON.stringify(last));
  await quit();
  // Listening: a quiet room, then somebody who never stops talking
  const silent = path.join(OUT, "silent.wav"), chatty = path.join(OUT, "chatty.wav"), head = Buffer.alloc(44), n = 16000 * 2 * 20; head.write("RIFF", 0); head.writeUInt32LE(36 + n, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(16000, 24); head.writeUInt32LE(32000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(n, 40); fs.writeFileSync(silent, Buffer.concat([head, Buffer.alloc(n)]));
  speak(chatty, [["Right, so we are going to push up on the left side here and see if anyone is home.", 900], ["Oh no, that is not good, he has seen me. Get behind the wall, get behind the wall.", 700], ["Thanks for the follow mate, hope you are having a good evening.", 1100], ["I think the shotgun is better for this bit, but the range on it is terrible.", 800]]);
  settings({ listenWhen: "launch" });
  for (const [name, f] of [["listening, quiet room", silent], ["listening, talking non-stop", chatty]]) {
    const o = await open(f); p = o.p; const reads = []; p.on("request", (r) => { if (/api\/hear/.test(r.url())) reads.push(r.postDataBuffer()?.length || 0); }); const on = await until(() => p.evaluate(async () => (await import("/js/voice.js")).listening), 60); say(name, "mic on:", !!on); await sleep(6000); reads.length = 0; await measure(name, 40); say("  speech engine was asked", reads.length, "times in 40s");
    say("  in the report:", JSON.stringify(await json("/api/usage")));
    if (f === silent) { ps("(Get-Process Isaac | Where-Object { $_.MainWindowHandle -ne 0 }).CloseMainWindow()"); await sleep(3000); say("after the X: window hidden", await p.evaluate(() => document.visibilityState), "| still listening", await p.evaluate(async () => (await import("/js/voice.js")).listening)); await measure("same, window closed to the clock", 30); }
    await quit();
  }
  // Extras
  p = (await open()).p; await json("/api/spotify", { method: "POST", headers: X, body: '{"do":"now"}' }).catch(() => {}); await sleep(3000); await measure("with the Spotify helper", 15);
  const inst = await p.click("#tabs >> text=Settings").then(() => p.evaluate(() => { for (const d of document.querySelectorAll("details.step")) if (d.querySelector("h3").textContent === "Claude") d.open = true; })).then(() => p.click("text=Install Claude's link")).then(() => until(() => p.isVisible("text=Sign in to Claude"), 240)).catch(() => null);
  const claude = path.join(os.homedir(), ".local", "bin", "claude.exe");
  if (inst && fs.existsSync(claude)) { const c = spawn(claude, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", "haiku", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"], { stdio: ["pipe", "ignore", "ignore"] }); await sleep(10000); say("claude still running:", c.exitCode === null); await measure("with Claude waiting (signed out)", 20); c.kill(); }
  await quit();
} catch (e) { say("stopped:", e.stack); }
await quit(); process.exit(0);
