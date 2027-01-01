// How quick ISAC is and what he uses, for the report. Nothing here runs until someone asks for the report:
// while he's working it only notes how long things took. It never keeps what was said.
import { execFile } from "node:child_process";
import os from "node:os";

const WIN = process.platform === "win32", TEN = 600000, times = { speech: [], claude: [] }, opened = Date.now();
export async function timed(kind, job) {
  const at = Date.now(), t = performance.now(), r = await job(), l = times[kind]; // only counts what worked
  l.push({ at, ms: performance.now() - t }); if (l.length > 2000) l.splice(0, 500); return r;
}
const sum = (l) => l.reduce((a, b) => a + b, 0), round = Math.round;
function timing(list) {
  if (!list.length) return null;
  const ms = list.map((x) => x.ms).sort((a, b) => a - b); return { times: ms.length, middle: round(ms[ms.length >> 1]), slowest: round(ms.at(-1)) };
}
const run = (exe, args) => new Promise((ok) => {
  const env = { ...process.env }; for (const k of Object.keys(env)) if (/^PSModulePath$/i.test(k)) delete env[k]; // see installClaude in server.js
  execFile(exe, args, { encoding: "utf8", windowsHide: true, timeout: 20000, maxBuffer: 2e7, env }, (e, out) => ok(e ? null : out.trim()));
});
// Memory is the number Task Manager shows. Graphics memory comes from the same place.
const PS = `$w=@{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { $w[[int]$_.IDProcess]=[double]$_.WorkingSetPrivate }
$g=@{}; try { Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -ErrorAction Stop | ForEach-Object { if ($_.Name -match '^pid_(\\d+)_') { $g[[int]$Matches[1]]+=[double]$_.DedicatedUsage } } } catch {}
$all=@(Get-CimInstance Win32_Process | Where-Object { $_.CreationDate } | ForEach-Object { @{ id=[int]$_.ProcessId; up=[int]$_.ParentProcessId; n=$_.Name; born=([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(); cpu=([double]$_.KernelModeTime+[double]$_.UserModeTime)/1e7; mb=$w[[int]$_.ProcessId]/1MB; gpu=$g[[int]$_.ProcessId]/1MB } })
ConvertTo-Json -Compress -Depth 3 @{ me=$PID; all=$all }`;
async function processes() {
  const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS]); if (!out) return null;
  const { me, all } = JSON.parse(out), mine = new Map(), root = all.find((p) => p.id === process.pid); if (!root) return null;
  mine.set(root.id, root); // him, and everything he started
  for (let more = true; more; ) { more = false; for (const p of all) if (!mine.has(p.id) && p.id !== me && mine.has(p.up) && p.born >= mine.get(p.up).born) { mine.set(p.id, p); more = true; } }
  const now = Date.now(), r = {};
  for (const p of mine.values()) {
    const k = /^whisper/i.test(p.n) ? "speech" : /^(claude|node)/i.test(p.n) ? "claude" : /^powershell/i.test(p.n) ? "spotify" : "app", o = (r[k] ||= { mb: 0, cpu: 0, gpu: 0 });
    o.mb += p.mb || 0; o.gpu += p.gpu || 0; o.cpu += p.cpu / Math.max(1, (now - p.born) / 1000) / os.cpus().length * 100;
  }
  for (const o of Object.values(r)) { o.mb = round(o.mb); o.gpu = round(o.gpu); o.cpu = round(o.cpu * 10) / 10; }
  return r;
}
async function card() {
  const out = await run("nvidia-smi", ["--query-gpu=name,driver_version,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"]); if (!out) return null;
  const [name, driver, busy, used, total] = out.split("\n")[0].split(",").map((x) => x.trim()); return { name, driver, busy: Number(busy), used: Number(used), total: Number(total) };
}
export async function usage() {
  const now = Date.now(), span = Math.min(TEN, now - opened), recent = times.speech.filter((x) => x.at > now - TEN);
  const [p, c] = await Promise.all([WIN ? processes().catch(() => null) : null, card().catch(() => null)]);
  return { openMinutes: round((now - opened) / 60000), cores: os.cpus().length, cpu: os.cpus()[0]?.model.trim(), processes: p, card: c, speech: timing(times.speech), claude: timing(times.claude),
    recent: { minutes: Math.max(1, round(span / 60000)), times: recent.length, busy: round((sum(recent.map((x) => x.ms)) / span) * 1000) / 10 } };
}
