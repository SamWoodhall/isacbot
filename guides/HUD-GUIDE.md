# ISAC's waveform bar: design brief for Claude

This guide is for the bar that shows when ISAC is active. (Timers, counters and messages go on his own overlay, see `CLAUDE.md`.) He sends signals, and you build the visual into the streamer's own HUD, in the HUD's own style. Keep it to this one thing.

## The idea
**Whenever ISAC is active, a waveform bar animates across the HUD or across the chat window, whichever is cleanest. When he's done, it's gone.**

No panels, pop-ups, captions, logos or alerts. The movement alone says "ISAC's on".

`reference/waveform-bar-positions.png` shows it in both spots on a blank stream.

## Tell the streamer this comes with choices
Explain the idea in a sentence or two, then offer these with your recommendation. Look at his HUD first so the recommendation is about HIS layout. Let him pick, or say "you choose".

| Choice | Recommended | Other options |
|---|---|---|
| **Where** | Whichever of these is cleanest: along the top edge of the chat window, or across the full width of the HUD on an edge it already has | Under the camera frame |
| **Colour** | Orange `#ff7a1a`, to match ISAC's own tactical look | His HUD's accent colour |
| **Height** | 40 to 60px at 1080p | Thinner for a subtle look |
| **Shape** | Thin upright bars mirrored around a centre line | One continuous line, or blocks |
| **Direction** | Starts in the middle and travels out to both ends | Left to right |

How to judge "cleanest":
- It lines up with an edge that's already there, so it looks part of the HUD.
- It never covers chat text, the camera, the wheel, or the game's own health, ammo and map.
- It works in both the game scene and the full screen cam. If the chat window isn't in both, use the HUD edge, or give it a spot in each.
- Between two good spots, pick the chat window: that's where viewers are already looking when ISAC replies.

## How it should behave
| ISAC is | Signal | The bar |
|---|---|---|
| Idle | `state: "idle"` | Invisible, takes up no space |
| Listening | `state: "listening"`, then `word` | Fades in the moment his name is heard, then jumps with each word the streamer says |
| Working | `state: "working"` | Full waveform, moving by itself |
| Finished | `state: "done"` | One last swell, then fades out |
| It didn't work | `state: "failed"` | Goes flat, then fades out. No red, no message: the reason is on ISAC's own screen |

- Fade in over about 0.2s, fade out over about 0.4s.
- Keep it up for about 1.2 seconds after `done`, because most requests are quick.
- Hide it if nothing arrives for 20 seconds, so it can never get stuck on screen.
- ISAC makes no sound, so don't add any.

## The signals
`http://localhost:4747/events` is a live stream (Server-Sent Events). Every message is JSON.

| type | Fields |
|---|---|
| `state` | `state`: `idle`, `listening`, `working`, `done` or `failed`. `line`: the request, or the result. Not needed for the bar |
| `word` | `length`: sent as the streamer says each word of a request |
| `answer` | `question`, `answer`, and `viewer` if chat asked. Sent when he answers a question. Optional: only needed if the streamer wants answers shown on screen |
| `custom` | `event`, `value`: sent by ISAC's `hud_event` action, for triggering things his HUD already does |

All of them carry `color`, the colour picked in ISAC's settings. If ISAC isn't running, nothing arrives and the HUD carries on as normal. `EventSource` reconnects by itself.

## Working starting point
This is tested. Rewrite it to suit the HUD's own code and framework, and put `#isaac-bar` where the streamer picked.

```html
<canvas id="isaac-bar"></canvas>
<style>
  /* Example: top edge of the chat window. The parent needs position: relative. */
  #isaac-bar { position: absolute; left: 0; bottom: 100%; width: 100%; height: 48px; opacity: 0; transition: opacity .4s; pointer-events: none; }
  #isaac-bar.on { opacity: 1; transition-duration: .2s; }
</style>
<script>
(() => {
  const bar = document.getElementById("isaac-bar"), ctx = bar.getContext("2d");
  const wave = new Float32Array(400);       // wave[0] is the middle; older sound moves outwards
  let state = "idle", color = "#ff7a1a", level = 0, target = 0, lastBeat = 0, lastPush = 0, hideAt = 0;

  new EventSource("http://localhost:4747/events").onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (/^#[0-9a-f]{6}$/i.test(m.color || "")) color = m.color;
    if (m.type === "word") { target = Math.min(1, 0.55 + m.length * 0.05); hideAt = Date.now() + 20000; }
    if (m.type !== "state") return;
    state = m.state;
    if (state === "done") target = 1;
    hideAt = Date.now() + (state === "idle" ? 0 : state === "done" || state === "failed" ? 1200 : 20000);
    if (state !== "idle") bar.classList.add("on");
  };

  function draw(t) {
    requestAnimationFrame(draw);
    if (hideAt && Date.now() >= hideAt) { hideAt = 0; state = "idle"; bar.classList.remove("on"); }
    if (state === "working" && t - lastBeat > 260) { lastBeat = t; target = 0.55 + Math.random() * 0.45; }
    target *= 0.96; level += (target - level) * 0.5;
    if (t - lastPush > 16) {
      lastPush = t; wave.copyWithin(1, 0);
      const sound = Math.min(1, level * 1.7 * (0.35 + 0.65 * Math.abs(Math.sin(t / 47) * Math.cos(t / 113))));
      wave[0] = state === "idle" || state === "failed" ? 0 : Math.max(sound, state === "listening" ? 0.14 + 0.08 * Math.sin(t / 170) : 0);
    }
    const w = bar.clientWidth, h = bar.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w) return;
    if (bar.width !== Math.round(w * dpr)) bar.width = Math.round(w * dpr);
    if (bar.height !== Math.round(h * dpr)) bar.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); ctx.fillStyle = color;
    const gap = 7, count = Math.floor(w / 2 / gap), speed = Math.max(1, Math.min(4, Math.round(count / 60)));
    for (let i = 0; i <= count; i++) {
      const v = wave[Math.min(399, Math.floor(i / speed))] * (1 - (i / (count + 1)) ** 3), tall = Math.max(2, v * h);
      ctx.globalAlpha = 0.35 + 0.65 * Math.min(1, v * 2.5);
      ctx.fillRect(w / 2 + i * gap - 1.5, (h - tall) / 2, 3, tall);
      if (i) ctx.fillRect(w / 2 - i * gap - 1.5, (h - tall) / 2, 3, tall);
    }
  }
  requestAnimationFrame(draw);
})();
</script>
```

## Building it
1. Back up the HUD file.
2. If the HUD has a Content-Security-Policy, add `http://localhost:4747` to `connect-src`.
3. If the HUD is hosted online (https), test this inside OBS early. Some browsers block online pages from reaching `localhost`. If it's blocked, load the HUD from the PC, or make the bar its own small local Browser Source laid over the HUD.
4. Add it, then press **Test the HUD bar** on ISAC's Settings. It runs through listening, working and finishing.
5. Check both scenes, over bright and dark gameplay. If the bar gets lost over bright gameplay, put a soft dark strip behind it.
6. Show the streamer, and ask about colour, height and position before calling it done.

## Telling ISAC what the HUD did
For things like the wheel's result, see "Their setup to ISAC" in CLAUDE.md. Send it with `.catch(() => {})` so the HUD keeps working when ISAC is closed:
```js
fetch("http://localhost:4747/api/do", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Isaac": "1" },
  body: JSON.stringify({ notice: "The wheel landed on full screen cam" }),
}).catch(() => {});
```
Add the HUD's origin to `allowedPages` in `my-isaac.json` first.
