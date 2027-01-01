// Hands the microphone to ear.js in 32ms pieces.
registerProcessor("ear", class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(512); this.n = 0; }
  process([input]) {
    if (input[0]) for (const s of input[0]) { this.buf[this.n++] = s; if (this.n === 512) { this.port.postMessage(this.buf.slice()); this.n = 0; } }
    return true;
  }
});
