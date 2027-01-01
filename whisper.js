// Whisper: turns speech into text on this PC. Fast, private, no usage limits.
// Every download is a fixed version and is checked before it's used.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const WIN = process.platform === "win32";
const HOME = process.env.ISAAC_WHISPER || path.join(process.env.LOCALAPPDATA || path.join(process.env.HOME || ".", ".isaac"), WIN ? "Isaac/whisper" : "whisper");
const PORT = Number(process.env.ISAAC_WHISPER_PORT) || 4748;
const BUILD = "https://github.com/ggml-org/whisper.cpp/releases/download/b5454/"; // whisper.cpp 1.9.5
const MODEL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/";
const KITS = {
  // NVIDIA card: the large turbo model, on the graphics card
  gpu: { app: ["whisper-bin-win-cuda-12.4.0-x64.zip", "afef0b881c500958921c3f5523b50e59ee2ec9b6f5cbd25b324c51ed308a957a", 684913404], model: ["ggml-large-v3-turbo-q5_0.bin", "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2", 574041195] },
  // Anything else: a small model, on the processor
  cpu: { app: ["whisper-bin-x64.zip", "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb", 8928640], model: ["ggml-base.en-q5_1.bin", "4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f", 59721011] },
};
function pickKit() {
  try { return Number(execFileSync("nvidia-smi", ["--query-gpu=memory.total", "--format=csv,noheader,nounits"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).split("\n")[0]) >= 3500 ? "gpu" : "cpu"; } catch { return "cpu"; }
}
const note = path.join(HOME, "installed.json");
export function installed() { try { const n = JSON.parse(fs.readFileSync(note, "utf8")); return fs.existsSync(n.exe) && fs.existsSync(n.model) ? n : null; } catch { return null; } }

async function download(url, to, sha, size, say) {
  const part = to + ".part"; let have = 0;
  try { have = fs.statSync(part).size; } catch { /* starting fresh */ }
  if (have > size) { fs.rmSync(part); have = 0; }
  if (have < size) {
    const r = await fetch(url, { headers: have ? { Range: `bytes=${have}-` } : {} });
    if (!r.ok) throw new Error(`The download failed (${r.status}). Check the internet connection and try again.`);
    if (have && r.status !== 206) have = 0;
    const out = fs.createWriteStream(part, { flags: have ? "a" : "w" }); let last = -1;
    for await (const c of r.body) {
      have += c.length; if (!out.write(c)) await new Promise((ok) => out.once("drain", ok));
      const pc = Math.floor((have / size) * 100); if (pc !== last) say((last = pc));
    }
    await new Promise((ok, no) => { out.on("error", no); out.end(ok); });
  }
  const h = crypto.createHash("sha256"); for await (const c of fs.createReadStream(part)) h.update(c);
  if (h.digest("hex") !== sha) { fs.rmSync(part); throw new Error("The download was damaged. Run it again."); }
  fs.renameSync(part, to);
}
export async function install() {
  if (installed()) return installed();
  const kind = pickKit(), kit = KITS[kind], bin = path.join(HOME, "bin"); fs.mkdirSync(bin, { recursive: true });
  const say = (label) => (pc) => { progress = { label, pc }; };
  const model = path.join(HOME, kit.model[0]), zip = path.join(HOME, kit.app[0]);
  if (!fs.existsSync(model)) { await download(MODEL + kit.model[0], model, kit.model[1], kit.model[2], say("Speech model")); }
  if (!fs.existsSync(zip)) { await download(BUILD + kit.app[0], zip, kit.app[1], kit.app[2], say("Speech engine")); }
  execFileSync(WIN ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "unzip", WIN ? ["-xf", zip, "-C", bin, "--strip-components=1"] : ["-qjo", zip, "-d", bin], { windowsHide: true });
  for (const f of fs.readdirSync(bin)) if (!/^(whisper-server\.exe|whisper\.dll|ggml.*\.dll|cublas.*\.dll|cudart64.*\.dll|nvrtc.*\.dll)$/i.test(f)) fs.rmSync(path.join(bin, f), { recursive: true });
  fs.rmSync(zip);
  const n = { kind, exe: path.join(bin, "whisper-server.exe"), model }; fs.writeFileSync(note, JSON.stringify(n)); return n;
}

// ---- Running it ----
let proc = null, up = false, tries = 0, why = "";
let progress = null, setUpProblem = "";
export const state = () => { const n = installed(); return { ready: up, installed: !!n, kind: n?.kind || null, why, progress, problem: setUpProblem }; };
// Called from the Set up tab. Carries on where it left off if the download was interrupted.
export async function setUp() {
  if (progress) return;
  progress = { label: "Starting", pc: 0 }; setUpProblem = "";
  try { await install(); start(); } catch (e) { setUpProblem = e.message; } finally { progress = null; }
}
// Microsoft's runtime files come with the app, so there's nothing else to install.
function addRuntime(bin) {
  const from = process.env.ISAAC_RUNTIME; if (!from || !fs.existsSync(from)) return;
  for (const f of fs.readdirSync(from)) if (!fs.existsSync(path.join(bin, f))) fs.copyFileSync(path.join(from, f), path.join(bin, f));
}
export function start() {
  const n = installed(); if (!n || proc) return;
  why = "Starting up."; let tail = "";
  const pidFile = path.join(HOME, "running.pid"); // clears away a copy left over from a crash
  try { const old = fs.readFileSync(pidFile, "utf8"); if (WIN) execFileSync("taskkill", ["/F", "/FI", `PID eq ${Number(old)}`, "/FI", "IMAGENAME eq whisper-server.exe"], { windowsHide: true, stdio: "ignore" }); } catch { /* none */ }
  try { addRuntime(path.dirname(n.exe)); } catch { /* Windows may have them already */ }
  proc = spawn(n.exe, ["-m", n.model, "--host", "127.0.0.1", "--port", String(PORT), "-l", "en", "-sns", "-t", n.kind === "gpu" ? "2" : "4", ...(n.kind === "gpu" ? ["-fa"] : [])], { cwd: path.dirname(n.exe), windowsHide: true });
  try { fs.writeFileSync(pidFile, String(proc.pid)); } catch { /* fine */ }
  const read = (d) => { tail = (tail + d).slice(-4000); }; proc.stdout.on("data", read); proc.stderr.on("data", read);
  const gone = (e) => { if (!proc) return; proc = null; up = false; why = "The speech engine stopped. " + (e?.message || tail.trim().split("\n").pop() || ""); if (tries++ < 3) setTimeout(start, 3000); };
  proc.on("error", gone); proc.on("exit", () => gone());
  const me = proc;
  (async () => { // ready once it answers a moment of silence, which also warms up the graphics card
    for (let i = 0; i < 90 && proc === me; i++) { try { await hear(wav(new Int16Array(16000)), ""); up = true; tries = 0; why = n.kind === "gpu" && /no GPU found|failed to (load|initialize).*cuda/i.test(tail) ? "Running on the processor: the graphics card wasn't found. Update the NVIDIA driver." : ""; return; } catch { await new Promise((r) => setTimeout(r, 700)); } }
  })();
}
export const stop = () => { const p = proc; proc = null; up = false; p?.kill("SIGKILL"); };
export async function hear(audio, hints) {
  const f = new FormData(); f.append("file", new Blob([audio], { type: "audio/wav" }), "a.wav");
  for (const [k, v] of Object.entries({ temperature: "0", temperature_inc: "0", response_format: "json", prompt: hints })) f.append(k, v);
  const r = await fetch(`http://127.0.0.1:${PORT}/inference`, { method: "POST", body: f, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("The speech engine didn't answer.");
  return String((await r.json()).text || "").replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
}
export function wav(pcm) {
  const b = Buffer.alloc(44 + pcm.length * 2); b.write("RIFF"); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.length * 2).copy(b, 44); return b;
}
