// The waveform on Home. Control panel only: nothing here goes on stream.
(() => {
  let color = "#ff7a1a", state = "idle", target = 0, hideAt = 0;
  new EventSource("/events").onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (/^#[0-9a-f]{6}$/i.test(m.color || "")) color = m.color;
    if (m.type === "word") target = Math.min(1, 0.55 + m.length * 0.05);
    if (m.type === "state") { state = m.state; if (state === "done") target = 1; hideAt = Date.now() + (state === "done" || state === "failed" ? 1300 : 20000); }
    window.dispatchEvent(new CustomEvent("isac", { detail: m })); // app.js shows the words
  };
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  customElements.define("isaac-voice", class extends HTMLElement {
    connectedCallback() {
      this.canvas = document.createElement("canvas"); this.canvas.style.cssText = "display:block;width:100%;height:100%"; this.replaceChildren(this.canvas);
      this.past = new Float32Array(40); this.level = 0; this.pushed = 0; this.beat = 0;
      const f = (t) => { this.draw(t); this.raf = requestAnimationFrame(f); }; this.raf = requestAnimationFrame(f);
    }
    disconnectedCallback() { cancelAnimationFrame(this.raf); }
    draw(t) {
      if (hideAt && Date.now() > hideAt) { hideAt = 0; state = "idle"; }
      const on = this.getAttribute("mode") !== "off";
      if (state === "working" && t - this.beat > 260) { this.beat = t; target = 0.5 + Math.random() * 0.5; }
      target *= 0.96; this.level += (target - this.level) * 0.5;
      // New sound starts in the middle and travels outwards.
      if (t - this.pushed > 30) { this.pushed = t; this.past.copyWithin(1, 0); this.past[0] = state === "idle" || state === "failed" ? 0 : this.level * (0.4 + 0.6 * Math.abs(Math.sin(t / 47) * Math.cos(t / 113))); }
      const c = this.canvas, r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight; if (!w) return;
      if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
      const g = c.getContext("2d"), gap = 10, n = Math.min(20, Math.floor(w / 2 / gap) - 1), time = still.matches ? 0 : t;
      g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = on ? color : "#4a4d50";
      for (let i = 0; i <= n; i++) {
        const fall = Math.cos((i / (n + 1)) * Math.PI / 2) ** 1.4;
        const rest = on ? fall * (0.34 + 0.16 * Math.sin(i * 2.1 + time / 900) + 0.08 * Math.sin(i * 0.9 - time / 600)) : 0;
        const tall = Math.max(5, Math.min(1, Math.max(rest, this.past[i] * 1.5 * (0.35 + 0.65 * fall))) * h);
        for (const x of i ? [w / 2 + i * gap, w / 2 - i * gap] : [w / 2]) { g.beginPath(); g.roundRect(x - 2.5, (h - tall) / 2, 5, tall, 2.5); g.fill(); }
      }
    }
  });
})();
