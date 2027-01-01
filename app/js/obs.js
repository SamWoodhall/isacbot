// OBS control (its built-in WebSocket server) and signals for the HUD.
import { settings, secrets, log, api } from "./store.js";

let ws, wanted = false, seq = 0, retryTimer;
const waiting = new Map();
export let obsState = "off";
export let obsProblem = ""; // shown under OBS on the Set up tab
let stateHandler = () => {};
export const onObsState = (fn) => (stateHandler = fn);
const setState = (s, problem = "") => { if (s !== obsState || problem !== obsProblem) { const changed = s !== obsState; obsState = s; obsProblem = problem; stateHandler(s, changed); } };
const isLocal = (a) => /^ws:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(a);
const whyNot = () => isLocal(settings.obsAddress)
  ? `Nothing answered at ${settings.obsAddress}. Check OBS is open on this PC, "Enable WebSocket server" is ticked and applied, and the port matches. Isaac tries again every 10 seconds.`
  : "Isaac can only reach OBS on this PC. Set the address to ws://127.0.0.1:4455, even if OBS shows a different IP, then press Connect.";

const sha = async (t) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))));

export function startObs() {
  stopObs(); wanted = true; connect();
}
export function stopObs() {
  wanted = false; clearTimeout(retryTimer);
  const old = ws; ws = null; old?.close(); setState("off");
}
function connect() {
  let sock;
  if (/^wss?:\/\//i.test(settings.obsAddress) && !isLocal(settings.obsAddress)) return setState("off", whyNot());
  try { sock = new WebSocket(settings.obsAddress); } catch { log("error", "The OBS address isn't valid."); setState("off", "That address isn't valid. It should look like ws://127.0.0.1:4455"); return; }
  ws = sock; if (obsState === "off") setState("connecting");
  sock.onmessage = async (e) => {
    const { op, d } = JSON.parse(e.data);
    if (op === 0) {
      const id = { rpcVersion: 1, eventSubscriptions: 0 };
      if (d.authentication) id.authentication = await sha((await sha(secrets.obsPassword + d.authentication.salt)) + d.authentication.challenge);
      sock.send(JSON.stringify({ op: 1, d: id }));
    } else if (op === 2) setState("on");
    else if (op === 7) {
      const w = waiting.get(d.requestId); waiting.delete(d.requestId);
      if (d.requestStatus.result) w?.ok(d.responseData || {});
      else w?.no(new Error(`OBS said no: ${d.requestStatus.comment || d.requestStatus.code}`));
    }
  };
  sock.onclose = (e) => {
    if (sock !== ws) return;
    waiting.forEach((w) => w.no(new Error("OBS disconnected."))); waiting.clear();
    if (e.code === 4009) { log("error", "OBS rejected the password. Check it on the Set up tab."); wanted = false; setState("off", "OBS rejected the password. Copy it again from Show Connect Info, then press Connect."); return; }
    setState("connecting", whyNot());
    if (wanted) retryTimer = setTimeout(connect, 10000); // keeps trying until OBS opens
  };
}
export function obs(requestType, requestData) {
  if (obsState !== "on") {
    if (settings.practice) { log("practice", `OBS ${requestType} ${JSON.stringify(requestData || {})}`); return Promise.resolve({}); }
    return Promise.reject(new Error("OBS isn't connected."));
  }
  const requestId = String(++seq);
  return new Promise((ok, no) => {
    waiting.set(requestId, { ok, no });
    ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }));
    setTimeout(() => { if (waiting.delete(requestId)) no(new Error("OBS didn't answer.")); }, 8000);
  });
}
export async function sceneNames() {
  if (obsState !== "on") return [];
  try { return (await obs("GetSceneList")).scenes.map((s) => s.sceneName).reverse(); } catch { return []; }
}

// Signals for the HUD and overlay. The local server passes them on.
export function overlay(type, data = {}) {
  return api("signal", { type, color: settings.accent, name: settings.name, ...data }).catch(() => {});
}
