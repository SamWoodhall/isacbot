// The waveform on the Live tab. Control panel only: nothing here goes on stream.
(() => {
  let color = "#ff7a1a", name = "Isaac";
  const parts = new Set();
  const send = (m) => {
    if (/^#[0-9a-f]{6}$/i.test(m.color || "")) color = m.color;
    if (m.name) name = m.name;
    parts.forEach((p) => p.signal(m));
  };
  new EventSource("/events").onmessage = (e) => { try { send(JSON.parse(e.data)); } catch (err) { console.error("Isaac", err); } };

  const CSS = `:host{display:block;--c:var(--isaac-color,var(--live,#ff7a1a));--t:var(--isaac-text,#f7f1ea);--g:var(--isaac-background,rgba(14,13,12,.86));font-family:var(--isaac-font,Saira,"Arial Narrow",sans-serif);font-weight:500;color:var(--t)}*{box-sizing:border-box;margin:0}.box{background:var(--g);clip-path:polygon(0 0,calc(100% - 18px) 0,100% 18px,100% 100%,18px 100%,0 calc(100% - 18px))}@media(prefers-reduced-motion:reduce){*{animation-duration:.01s!important;transition-duration:.01s!important}}`;
  class Part extends HTMLElement {
    constructor(css, html) { super(); this.root = this.attachShadow({ mode: "open" }); this.root.innerHTML = `<style>${CSS}${css}</style>${html}`; this.$ = (s) => this.root.querySelector(s); }
    connectedCallback() { parts.add(this); this.started?.(); }
    disconnectedCallback() { parts.delete(this); this.stopped?.(); }
    signal(m) { this.style.setProperty("--live", color); this.on(m); }
  }

  // The speech pattern. New sound starts in the middle and travels outwards.
  customElements.define("isaac-voice", class extends Part {
    constructor() {
      super(`.box{padding:14px 22px 18px;opacity:0;transform:translateY(12px);transition:opacity .25s,transform .35s cubic-bezier(.2,.9,.2,1)}:host([always]) .box,.box.on{opacity:1;transform:none}:host([bare]) .box{background:none;clip-path:none;padding:0}.h{display:flex;justify-content:space-between;align-items:baseline;font-weight:700;font-size:1.25em;letter-spacing:.2em;color:var(--c);text-transform:uppercase}.s{font-size:.66em;letter-spacing:.08em;color:var(--t);opacity:.8;text-transform:none;font-weight:500}canvas{display:block;width:100%;height:var(--isaac-wave-height,120px)}.l{font-size:1.45em;line-height:1.28;overflow-wrap:anywhere;margin-top:4px}.l:empty{display:none}:host([no-text]) .l,:host([no-name]) .h{display:none}`,
        `<div class="box" part="panel"><div class="h" part="heading"><span class="n"></span><span class="s"></span></div><canvas part="wave"></canvas><p class="l" part="text"></p></div>`);
      this.hist = new Float32Array(64); this.state = "idle"; this.level = 0; this.target = 0; this.hideAt = 0; this.lastBeat = 0; this.lastPush = 0;
    }
    started() { this.$(".n").textContent = name; const f = (t) => { this.draw(t); this.raf = requestAnimationFrame(f); }; this.raf = requestAnimationFrame(f); }
    stopped() { cancelAnimationFrame(this.raf); }
    on(m) {
      this.$(".n").textContent = name;
      if (m.type === "state") {
        this.state = m.state;
        this.$(".s").textContent = { listening: "Listening", working: "Working", done: "Done", failed: "Didn't work" }[m.state] || "";
        this.$(".l").textContent = m.line || "";
        this.hideAt = m.state === "idle" ? 0 : Date.now() + ({ done: 1300, failed: 1300 }[m.state] || 20000);
        if (m.state === "done") this.target = 1;
      } else if (m.type === "word") this.target = Math.min(1, 0.55 + m.length * 0.05);
    }
    draw(t) {
      if (this.hideAt && Date.now() > this.hideAt) { this.hideAt = 0; this.state = "idle"; }
      if (this.state === "working" && t - this.lastBeat > 260) { this.lastBeat = t; this.target = 0.55 + Math.random() * 0.45; }
      this.target *= 0.96; this.level += (this.target - this.level) * 0.5;
      if (t - this.lastPush > 26) {
        this.lastPush = t; this.hist.copyWithin(1, 0);
        const rest = this.state === "listening" ? 0.1 + 0.05 * Math.sin(t / 170) : 0.02;
        this.hist[0] = Math.max(rest, this.state === "idle" || this.state === "failed" ? 0 : this.level * (0.35 + 0.65 * Math.abs(Math.sin(t / 47) * Math.cos(t / 113))));
      }
      const c = this.$("canvas"), r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight; if (!w) return;
      if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
      const g = c.getContext("2d"); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
      g.fillStyle = getComputedStyle(c).getPropertyValue("--c") || color;
      const step = 8, n = Math.min(63, Math.floor(w / 2 / step));
      this.slide = (this.slide || 0) + ({ working: 1.6, listening: 0.35 }[this.state] || 0.06);
      for (let i = -1; i < w / 12 + 1; i++) {
        const k = i + Math.floor(this.slide / 12), x = i * 12 - (this.slide % 12) + 12, long = k % 5 === 0;
        g.globalAlpha = (long ? 0.6 : 0.28) * Math.max(0, 1 - Math.abs(x / w - 0.5) * 1.9);
        g.fillRect(x, 0, 1, long ? 11 : 6);
      }
      g.globalAlpha = 0.9; g.beginPath(); g.moveTo(w / 2 - 6, 21); g.lineTo(w / 2 + 6, 21); g.lineTo(w / 2, 13); g.fill();
      const top = 26, mid = top + (h - top) / 2;
      for (let i = 0; i <= n; i++) {
        const fade = 1 - (i / (n + 1)) ** 1.6, v = Math.min(1, this.hist[i] * 1.75) * fade, bar = Math.max(2, v * (h - top - 14));
        g.globalAlpha = 0.3 + 0.7 * Math.min(1, v * 2.6);
        for (const x of i ? [w / 2 + i * step, w / 2 - i * step] : [w / 2]) {
          g.fillRect(x - 1.75, mid - bar / 2, 3.5, bar);
          if (v > 0.12) { g.globalAlpha *= 0.55; g.fillRect(x - 1.75, mid - bar / 2 - 6, 3.5, 2.5); g.fillRect(x - 1.75, mid + bar / 2 + 3.5, 3.5, 2.5); g.globalAlpha /= 0.55; }
        }
      }
    }
  });

})();
