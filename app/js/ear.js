// Listens for Whisper: spots when someone is talking and sends just that bit to be read.
const RATE = 16000, FRAME = 512; // 32ms

export async function openEar({ mic, hints, onTalking, onPeek, onText, onFail, onLost }) {
  const open = (id) => navigator.mediaDevices.getUserMedia({ audio: { deviceId: id ? { exact: id } : undefined, channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
  // The chosen microphone may be unplugged, or saved by another version. Use the PC's default one rather than not listening.
  const stream = await open(mic).catch((e) => { if (!mic || !["OverconstrainedError", "NotFoundError"].includes(e.name)) throw e; onLost?.(); return open(""); });
  const ctx = new AudioContext({ sampleRate: RATE }); await ctx.resume();
  await ctx.audioWorklet.addModule("js/ear-worklet.js");
  const node = new AudioWorkletNode(ctx, "ear", { numberOfOutputs: 0 }); ctx.createMediaStreamSource(stream).connect(node);

  let before = [], said = null, quiet = 0, loud = 0, floor = 0.004, peeked = false, busy = 0, closed = false;
  const spans = []; // when each thing he said started and ended
  const read = async (frames) => {
    const pcm = new Int16Array(frames.length * FRAME); frames.forEach((f, i) => f.forEach((s, k) => (pcm[i * FRAME + k] = Math.max(-1, Math.min(1, s)) * 32767)));
    const r = await fetch("/api/hear?hints=" + encodeURIComponent(hints()), { method: "POST", headers: { "X-Isaac": "1", "Content-Type": "application/octet-stream" }, body: pcm });
    const d = await r.json(); if (!r.ok) throw new Error(d.error); return d.text;
  };
  const fail = (e) => { if (!closed) { close(); onFail(e); } };
  let order = Promise.resolve();
  function finish() {
    const f = said, span = spans.at(-1); said = null; quiet = 0; peeked = false; onTalking(false);
    if (loud < 6) { spans.pop(); return; } // a click or a cough
    busy++; order = order.then(() => read(f)).then((t) => { if (!closed) onText(t, span); }).catch(fail).finally(() => busy--);
  }
  node.port.onmessage = ({ data: f }) => {
    if (closed) return;
    let e = 0; for (const s of f) e += s * s; e = Math.sqrt(e / FRAME);
    if (!said) floor = Math.min(0.03, floor * 0.97 + Math.min(e, floor * 3) * 0.03); // learns the room's background noise
    const talking = e > Math.max(0.006, floor * (said ? 1.9 : 2.8));
    if (!said) {
      before.push(f); if (before.length > 12) before.shift(); // keeps the start of the first word
      loud = talking ? loud + 1 : 0;
      if (loud >= 3) { said = before; before = []; quiet = 0; const now = performance.now(); spans.push({ start: now - 96, end: now }); if (spans.length > 12) spans.shift(); onTalking(true, e); }
      return;
    }
    said.push(f); if (talking) { loud++; quiet = 0; spans.at(-1).end = performance.now(); onTalking(true, e); } else quiet++;
    // Once in each sentence, take an early look for the name so the bar comes on sooner. Only once, because every look is work for the graphics card.
    if (!peeked && said.length > 45 && !busy) { peeked = true; busy++; read(said.slice(-95)).then((t) => !closed && said && onPeek(t)).catch(() => {}).finally(() => busy--); }
    if (quiet > 17 || said.length > 600) finish(); // about half a second of quiet, or 19 seconds
  };
  stream.getAudioTracks()[0].onended = () => fail(new Error("The microphone was unplugged."));
  function close() { closed = true; stream.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {}); }
  // Did he carry on within a moment of this time?
  return { close, carriedOn: (end) => spans.some((s) => s.start > end && s.start - end < 900) };
}
export async function microphones() { try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications"); } catch { return []; } }
