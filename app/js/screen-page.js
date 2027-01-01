// Draws whatever ISAC has been asked to put on screen. Runs inside OBS.
const spots = {}, cards = new Map(); let items = [], skew = 0;
const spot = (p) => spots[p] ??= (() => { const d = document.createElement("div"); d.className = "spot " + ({ "top middle": "top middle", "bottom middle": "bottom middle", middle: "centre" }[p] || p); document.body.append(d); return d; })();
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
function clock(ms) { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, p = (n) => String(n).padStart(2, "0"); return (h ? h + ":" + p(m) : m) + ":" + p(s % 60); }
function draw() {
  const now = Date.now() + skew, live = items.filter((i) => !i.until || i.until > now);
  for (const [id, c] of cards) if (!live.some((i) => i.id === id)) { c.classList.add("out"); cards.delete(id); setTimeout(() => c.remove(), 400); }
  for (const i of live) {
    let c = cards.get(i.id), same = JSON.stringify([i.kind, i.text, i.image, i.position]);
    if (!c || c.same !== same) {
      c?.remove(); c = el("div", "card in " + i.kind); c.same = same; cards.set(i.id, c);
      if (i.kind === "image") { const g = el("img"); g.src = i.image; g.alt = ""; g.referrerPolicy = "no-referrer"; c.append(g); }
      if (i.text) c.append(el("p", "", i.text)); if (i.kind === "timer" || i.kind === "counter") c.append(el("div", "big"));
      spot(i.position).append(c); requestAnimationFrame(() => requestAnimationFrame(() => c.classList.remove("in")));
    }
    const big = c.querySelector(".big"); if (!big) continue;
    const t = i.kind === "timer" ? clock(i.ends - now) : String(i.value);
    if (big.textContent !== t) { if (i.kind === "counter" && big.textContent) { big.classList.remove("up"); void big.offsetWidth; big.classList.add("up"); } big.textContent = t; }
  }
}
new EventSource("/screen-feed").onmessage = (e) => { const m = JSON.parse(e.data); items = m.items; skew = m.now - Date.now(); if (/^#[0-9a-f]{6}$/i.test(m.color || "")) document.documentElement.style.setProperty("--c", m.color); draw(); };
setInterval(draw, 250);
