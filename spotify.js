// Spotify, through Windows' own media controls: the same ones the keys on a keyboard use.
// No login, no Spotify developer app, and it only ever touches Spotify, never a video or a game.
// Spotify has to be playing on this PC.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const WIN = process.platform === "win32", APP = process.env.ISAAC_MEDIA_APP || "spotify"; // the other name is for tests
const SCRIPT = String.raw`param([string]$app)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if (-not $t.Wait(4000)) { throw 'Spotify took too long.' }; $t.Result }
$manager = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$props = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
function Song($s) { $p = Await ($s.TryGetMediaPropertiesAsync()) $props; @{ title = [string]$p.Title; artist = [string]$p.Artist; playing = ([string]$s.GetPlaybackInfo().PlaybackStatus -eq 'Playing') } }
while ($null -ne ($ask = [Console]::In.ReadLine())) {
  try {
    $s = (Await ($manager::RequestAsync()) $manager).GetSessions() | Where-Object { $_.SourceAppUserModelId -match $app } | Select-Object -First 1
    if (-not $s) { $out = @{ error = 'closed' } }
    else {
      $was = Song $s; $ok = $true
      switch ($ask) {
        'next' { $ok = Await ($s.TrySkipNextAsync()) ([bool]) }
        'previous' { $ok = Await ($s.TrySkipPreviousAsync()) ([bool]) }
        'pause' { $ok = Await ($s.TryPauseAsync()) ([bool]) }
        'play' { $ok = Await ($s.TryPlayAsync()) ([bool]) }
      }
      $now = $was
      if ($ask -eq 'next' -or $ask -eq 'previous') { for ($i = 0; $i -lt 8 -and $now.title -eq $was.title; $i++) { Start-Sleep -Milliseconds 200; $now = Song $s } }
      $out = $now; $out.ok = $ok
    }
  } catch { $out = @{ error = $_.Exception.Message } }
  [Console]::Out.WriteLine((ConvertTo-Json $out -Compress)); [Console]::Out.Flush()
}
`;
let proc = null, buf = "", waiting = [], idle;
function open() {
  const dir = path.join(process.env.LOCALAPPDATA || ".", "Isaac"), file = path.join(dir, "spotify.ps1");
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, "\ufeff" + SCRIPT);
  const env = { ...process.env }; for (const k of Object.keys(env)) if (/^PSModulePath$/i.test(k)) delete env[k]; // see installClaude in server.js
  const p = proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file, APP], { env, windowsHide: true });
  buf = ""; let err = "";
  p.stdout.setEncoding("utf8"); p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l.startsWith("{")) waiting.shift()?.ok(JSON.parse(l)); } });
  p.stderr.on("data", (d) => (err = (err + d).slice(-300))); p.stdin.on("error", () => {});
  const gone = () => { if (proc !== p) return; proc = null; for (const w of waiting.splice(0)) w.no(new Error("Windows' media controls didn't answer. " + err.trim())); };
  p.on("error", gone); p.on("exit", gone);
}
export const stop = () => { clearTimeout(idle); const p = proc; proc = null; p?.kill(); };
// what: now, next, previous, pause or play
export async function spotify(what) {
  if (!["now", "next", "previous", "pause", "play"].includes(what)) throw new Error("Spotify can't do that from here.");
  if (!WIN) throw new Error("Spotify control only works on Windows.");
  if (!proc) open();
  clearTimeout(idle); idle = setTimeout(stop, 600000); idle.unref?.(); // closes after 10 quiet minutes
  const r = await new Promise((ok, no) => { const w = { ok, no }; waiting.push(w); setTimeout(() => { if (waiting.includes(w)) { const p = proc; proc = null; waiting = waiting.filter((x) => x !== w); p?.kill(); no(new Error("Spotify didn't answer.")); } }, 15000); proc.stdin.write(what + "\n"); });
  if (r.error === "closed") throw new Error("Spotify isn't playing on this PC. Open it and press play once.");
  if (r.error) throw new Error(r.error);
  if (!r.ok) throw new Error(what === "next" || what === "previous" ? "Spotify wouldn't skip. Free accounts only get a few skips an hour." : "Spotify wouldn't do that.");
  return { title: r.title, artist: r.artist, playing: r.playing };
}
