// Ears: the wake phrase, and speech to text. Isaac never talks.
// Uses Whisper on this PC (ear.js).
import { settings, log, api } from "./store.js";
import { openEar } from "./ear.js";
import { overlay } from "./obs.js";
import { fixWords, bestGuess, hints } from "./words.js";

export let engine = ""; // "whisper" or "chrome" while listening
let ear = null, lastPulse = 0;

const SR = window.isaacApp ? null : window.SpeechRecognition || window.webkitSpeechRecognition; // only when working on him in Chrome
export const voiceSupported = !!(SR || navigator.mediaDevices);
export let listening = false;
let rec, wanted = false, awakeUntil = 0, failures = 0, live = false;
let onHeard = () => {}, onState = () => {}, onPartial = () => {};
export const setVoiceHandlers = (h) => { onHeard = h.heard; onState = h.state; onPartial = h.partial; };

const norm = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim();
// Speech recognition spells the name lots of ways.
const variants = (p) => p.replace(/^(?:hey|ok|yo)\b/, (w) => ({ hey: "(?:hey|hay|hei|hi|hate|a|they)", ok: "(?:ok|okay)", yo: "(?:yo|your)" }[w]))
  .replace("isaac", "(?:isaacs?|isaac's|isaak|isaack|issac|isac|izaac|izac|izak|eisack|isaiah|(?:eye|i|ice|eyes|is) ?(?:sack|sac|zack|zac|ack|sick))");
export function findWake(text) {
  const t = norm(text);
  let best = null;
  for (const [p, learnt] of [...settings.wakePhrases.map((w) => [w]), ...(settings.wakeHeard || []).map((w) => [w, true])]) {
    if (!norm(p)) continue;
    const m = new RegExp(`(?:^| )${learnt ? norm(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : variants(norm(p))}(?: |$)`).exec(t);
    if (m && (!best || m.index < best.index)) best = { index: m.index, words: t.slice(0, m.index + m[0].length).trim().split(" ").length };
  }
  // Everything after his name, with its punctuation, which helps Claude.
  return best && text.trim().split(/\s+/).slice(best.words).join(" ").replace(/^[^\p{L}\p{N}!]+/u, "");
}

export async function startListening() {
  if (wanted) return;
  wanted = true; failures = 0;
  let w = await api("whisper").catch(() => ({}));
  for (let i = 0; w.installed && !w.ready && wanted && i < 40; i++) { if (!i) log("info", "Warming up Whisper."); await new Promise((ok) => setTimeout(ok, 1000)); w = await api("whisper").catch(() => ({})); }
  if (!wanted) return;
  if (w.ready) { if (w.why) log("error", w.why); return beginWhisper(); }
  chrome(w.installed ? "Voice didn't start. " + (w.why || "") : "Voice isn't set up yet. Press Set up voice in Settings.");
}
function chrome(why) { if (SR) { log("info", why); begin(); } else { wanted = false; log("error", why); onState(); } }
// If Whisper stops mid-stream, give it a few seconds to come back.
function again(err) { if (SR) return chrome(err.message); log("error", "Voice stopped. Starting it again. " + err.message); wanted = false; setTimeout(startListening, 4000); }
async function beginWhisper() {
  try {
    const e = await openEar({ onLost: () => log("error", "Couldn't find the microphone you picked, so ISAC's using your PC's default one. Choose it again in Settings, Voice."),
      mic: settings.mic, hints,
      onTalking: (on) => {
        if (!on) return;
        if (asking) pause(); // still going, or on to something else
        if ((live || asking || Date.now() < awakeUntil) && Date.now() - lastPulse > 170) { lastPulse = Date.now(); overlay("word", { length: 2 + Math.floor(Math.random() * 7) }); }
      },
      onPeek: (t) => { onPartial(t); if (!live && (Date.now() < awakeUntil || findWake(t) !== null)) { live = true; onState("awake"); } },
      onText: (t, span) => settle([t], span),
      onFail: (err) => { ear = null; listening = false; onState(); if (wanted) again(err); },
    });
    if (!wanted) return e.close();
    ear = e; engine = "whisper"; listening = true; onState();
  } catch (err) {
    wanted = false; onState();
    log("error", err.name === "NotAllowedError" ? "The microphone is blocked. In Windows Settings, open Privacy, Microphone, and let desktop apps use it." : err.name === "NotFoundError" || err.name === "OverconstrainedError" ? "That microphone isn't there. Pick another in Settings." : "The microphone wouldn't start. " + err.message);
  }
}
function settle(guesses, span) {
  onPartial(""); const was = live; live = false;
  if (!heardFinal(guesses, span) && was && !asking) overlay("state", { state: "idle" });
}
function begin() {
  rec = new SR();
  rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 5; rec.lang = settings.language;
  rec.onstart = () => { listening = true; engine = "chrome"; onState(); };
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const text = e.results[i][0].transcript.trim();
      if (!e.results[i].isFinal) {
        onPartial(text);
        // The bar comes on as soon as his name is heard, and moves with each word.
        if (!live && (Date.now() < awakeUntil || findWake(text) !== null)) { live = true; onState("awake"); }
        if (asking) hold(1600); // still talking, so wait for the rest
        if (live || asking) overlay("word", { length: Math.min(12, text.split(" ").pop().length) });
        continue;
      }
      failures = 0; settle(Array.from({ length: e.results[i].length }, (_, k) => e.results[i][k].transcript.trim()));
    }
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") { wanted = false; log("error", "The microphone is blocked. In Windows Settings, open Privacy, Microphone, and let desktop apps use it."); }
    else if (e.error === "audio-capture") { wanted = false; log("error", "No microphone found."); }
    else if (e.error !== "no-speech" && e.error !== "aborted") { failures++; if (failures === 3) log("error", `Speech recognition keeps dropping (${e.error}). Still trying.`); }
  };
  rec.onend = () => { // Chrome ends sessions regularly, so start again
    listening = false; onState();
    if (wanted) setTimeout(() => wanted && !listening && begin(), Math.min(250 * 2 ** failures, 15000));
  };
  try { rec.start(); } catch { /* already running */ }
}
export function stopListening() { wanted = false; awakeUntil = 0; live = false; rec?.stop(); if (ear) { ear.close(); ear = null; listening = false; onState(); } }

// Gets every guess Chrome made. Returns true if it was meant for Isaac.
function heardFinal(guesses, span) {
  guesses = guesses.filter(Boolean); if (!guesses.length) { if (asking) { if (span) asking.end = span.end; pause(); } return false; }
  const rests = guesses.map(findWake).filter((r) => r !== null);
  if (asking && span && span.start - asking.end >= 900) flush(); // a new sentence, not the rest of the last one
  if (asking) { // the rest of a sentence he paused in
    if (rests.length) flush(); else { const start = bestGuess(asking.guesses); asking.guesses = guesses.map((g) => start.replace(/[.]+$/, "") + " " + g); if (span) asking.end = span.end; pause(); return true; }
  }
  if (!rests.length) {
    const awake = Date.now() < awakeUntil, said = guesses;
    if (awake) { awakeUntil = 0; gather(said, span); return true; }
    onHeard(guesses[0], false); return false;
  }
  const asks = rests.filter(Boolean);
  if (asks.length) { awakeUntil = 0; gather(asks, span); } else wake();
  return true;
}
// Chrome cuts a sentence at every pause, so wait a beat before acting on it.
let asking = null;
const hold = (ms) => { clearTimeout(asking.timer); asking.timer = setTimeout(flush, ms); };
function gather(guesses, span) { asking = { guesses, end: span?.end }; pause(); }
// Acts 0.9 seconds after he stops talking, unless he carries on.
function pause() {
  if (!ear || asking.end === undefined) return hold(1000);
  if (ear.carriedOn(asking.end)) return hold(15000);
  const left = asking.end + 1000 - performance.now(); left <= 0 ? flush() : hold(left);
}
function flush() { const a = asking; asking = null; if (a) { clearTimeout(a.timer); send(a.guesses); } }
function send(guesses) {
  const raw = bestGuess(guesses), text = fixWords(raw);
  onHeard(text, true, { raw, others: [...new Set(guesses.map(fixWords))].filter((g) => g !== text).slice(0, 3) });
}
export function wake() { awakeUntil = Date.now() + 9000; onState("awake"); setTimeout(() => onState(), 9100); }
