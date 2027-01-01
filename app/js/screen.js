// What ISAC has put on his own overlay (screen.html). It's the only thing on stream he can change.
import { api, settings } from "./store.js";
import { blocked } from "./twitch.js";
export let items = [], watching = 0, changed = () => {};
export const onScreen = (fn) => (changed = fn);
export async function refresh() { const d = await api("screen"), same = JSON.stringify([d.items, d.watching > 0]) === JSON.stringify([items, watching > 0]); items = d.items; watching = d.watching; if (!same) changed(); return d; }
const key = (n) => String(n || "").toLowerCase().trim().slice(0, 40);
const check = (t) => { if (blocked(t)) throw new Error("That contains a blocked word, so it wasn't shown."); return t; };
async function put(next) { const d = await api("screen", { items: next }); items = d.items; watching = d.watching; changed(); if (!watching) throw new Error("It's ready, but the overlay isn't open in OBS. Add the link from Settings, under On screen."); }
export async function show({ name, kind, text = "", minutes, start, image, position, seconds }) {
  const id = key(name || kind), now = Date.now(), was = items.find((i) => i.id === id);
  if (kind === "timer" && !minutes) throw new Error("How long should the timer be?");
  if (kind === "image" && !/^https:\/\/\S+$/i.test(image || "")) throw new Error("Pictures need a link that starts with https. Paste it in the box on Home.");
  if (kind === "message" && !text.trim()) throw new Error("What should it say?");
  const item = { id, kind, text: check(text.trim().slice(0, 160)), position: position || was?.position || "top right", ...(kind === "timer" ? { ends: now + minutes * 60000 } : {}), ...(kind === "counter" ? { value: start ?? 0 } : {}), ...(kind === "image" ? { image } : {}), ...(seconds ? { until: now + seconds * 1000 } : {}) };
  await put([...items.filter((i) => i.id !== id), item].slice(-8)); return kind === "timer" ? `${minutes} minute timer on screen.` : kind === "counter" ? `${text || name} counter on screen.` : "It's on screen.";
}
const find = (name) => { const k = key(name); const i = items.find((x) => x.id === k) || items.find((x) => x.id.includes(k) || x.text.toLowerCase().includes(k)) || (items.length === 1 && items[0]); if (!i) throw new Error("That isn't on screen."); return i; };
export async function change({ name, add, text, position }) {
  const i = find(name), next = { ...i }; if (add !== undefined) { if (i.kind === "counter") next.value = i.value + add; else if (i.kind === "timer") next.ends = Math.max(Date.now(), i.ends) + add * 60000; else throw new Error("Only counters and timers can go up or down."); }
  if (text) next.text = check(text.slice(0, 160)); if (position) next.position = position;
  await put(items.map((x) => (x === i ? next : x))); return i.kind === "counter" && add !== undefined ? `${i.text || i.id}: ${next.value}.` : "Changed.";
}
export async function remove(name) { if (/^(all|everything|it all)$/.test(key(name))) { await put([]).catch(() => {}); return "Screen cleared."; } const i = find(name); await put(items.filter((x) => x !== i)).catch(() => {}); return "Taken off screen."; }
export const forClaude = () => items.length ? `On his overlay now: ${items.map((i) => `${i.id} (${i.kind}${i.kind === "counter" ? " " + i.value : ""})`).join(", ")}` : "";
export const link = () => "http://localhost:" + location.port + "/screen";
