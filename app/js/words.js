// Fixes words that speech recognition gets wrong, like "start a pole".
// Only used on speech, never on typed text. Add general fixes to FIXES.
// Streamer-specific ones go in "mishears" in my-isaac.json: { "heard": "meant" }.
import { settings } from "./store.js";

const DO = "(?:start|run|running|create|make|launch|begin|open|do|set up|put up|throw up|end|stop|close|finish|cancel)";
const A = "(?:(?:a|an|the|another|new|that|this|our) )*";
const FIXES = [
  // Polls. "North pole" and friends are left alone.
  [/(?<!\b(?:north|south|flag|fishing|totem|tent) )\b(?:pole|poles|pohl|poll's)\b/g, "poll"],
  [new RegExp(`\\b(${DO} ${A})(?:pol|paul|pull|pool|paw|pull up|bowl|pull's)\\b`, "g"), "$1poll"],
  // Predictions
  [/\b(?:pre diction|pre-diction|predication|predictions?|prediction's|per diction|pretty action)\b/g, "prediction"],
  [new RegExp(`\\b(${DO} ${A})(?:production|addiction|addition|protection|projection|perfection|reduction|predict|predicting)\\b`, "g"), "$1prediction"],
  // Wheel
  [/\b(spin|spinning|spend|spun|span|spinner|skin) (?:the |a |that )?(?:wheel|wheels|we'll|will|wheal|weal|real|reel|whale|well|while)\b/g, "spin the wheel"],
  [/\bspin (?:it|the thing)\b/g, "spin the wheel"],
  [new RegExp(`\\b(start|run|create|make|open) to (?=poll|prediction|raid|clip)`, "g"), "$1 a "],
  // Pins
  [/\b(?:on pin|un pin|and pin|un-pin|unpinned|unpen|done pin)\b/g, "unpin"],
  [/^(?:please |can you |could you )?(?:pen|bin|ping|pinned|pain|pins) (?=(?:the|a|this|that|my|our|message)\b)/g, "pin "],
  // Clips
  [/\b(?:click|clips|klip|flip|cliff|quip|clip's|eclipse) (that|this|it)\b/g, "clip $1"],
  [new RegExp(`\\b(${DO} ${A})(?:click|cliff|klip)\\b`, "g"), "$1clip"],
  // Raids and ads
  [new RegExp(`\\b(${DO} ${A})(?:rate|rage|ray|raids|raced|rayed|aid)\\b`, "g"), "$1raid"],
  [/^(?:rate|rayed|rage|braid) (?=\w)/g, "raid "],
  [/\b(run|play|start|running) (?:an?|the|some) (?:add|adds|had|app|at|and|ed|odd)\b/g, "$1 an ad"],
  [/\b(?:add|at|and) break\b/g, "ad break"],
  // Scenes and cameras
  [/\b(?:seen|seem|sin|seine)\b(?=$| please)/g, "scene"],
  [/\b(full ?screen|game|main|small|big|face) (?:calm|can|come|camp|cams|kam|scam|cam's|comes)\b/g, "$1 cam"],
  [/\bfull ?(?:screen|scream|stream|green|scheme)\b/g, "full screen"],
  [/\b(?:obese|oh bs|o b s|obs's)\b/g, "obs"],
  // Chat modes, shoutouts, timeouts, titles
  [/\b(?:slow mowed|snow mode|slow mo|slo mo|slow motor|slow load|slow mode's|so mode)\b/g, "slow mode"],
  [/\b(?:remote|a mode|emo|email|emoji|emotes|e mode|a mote) only\b/g, "emote only"],
  [/\b(?:sub|subs|some|sob|subscriber|submarine) only\b/g, "subscribers only"],
  [/\b(?:shout out|shout-out|shut out|shoutouts|shadow|shout it|shoot out)(?= (?:to|for|2|two)\b)/g, "shoutout"],
  [/\b(give|do|send) (a |an )?(?:shout out|shout-out|shut out|shadow)\b/g, "$1 $2shoutout"],
  [/\b(?:time out|time-out|timed out|time art|time at|dime out)\b/g, "timeout"],
  [/\b(change|set|update|new) (the |my |stream |our )*(?:tidal|tile|titles|tight all|tightle)\b/g, "$1 $2title"],
  [/\b(?:announce meant|an ounce|a nouns|announced)\b/g, "announce"],
];
const LONE = { pole: "poll", poles: "poll", production: "prediction", click: "clip", spin: "spin the wheel" };
const safe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function fixWords(text) {
  let t = text.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
  for (const [heard, meant] of Object.entries(settings.mishears || {})) if (heard.trim()) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${safe(heard.trim().toLowerCase())}(?![\\p{L}\\p{N}])`, "gu"), () => meant);
  if (LONE[t]) return LONE[t];
  // Leave dictated words alone: messages, and new titles.
  if (/^(?:please |can you )?(?:say|tell (?:chat|them|everyone)|post|type|announce)\b/.test(t)) return t;
  const title = /^(.*\b(?:title|tidal|tile|titles)\b.*?\bto )(.+)$/.exec(t);
  if (title) return apply(title[1]).trim() + " " + title[2];
  return apply(t);
}
function apply(t) {
  for (const [from, to] of FIXES) t = t.replace(from, to);
  return t.replace(/\s+/g, " ").trim();
}

// Chrome gives several guesses. Prefer the one that sounds most like a command.
const KNOWN = ["poll", "prediction", "spin", "wheel", "pin", "unpin", "clip", "raid", "ad break", "scene", "cam", "full screen", "slow mode", "only", "shoutout", "timeout", "ban", "title", "category", "announce", "replay", "mute", "game", "skip", "song", "music"];
export function bestGuess(guesses) {
  const names = settings.commands.map((c) => c.name.replace(/_/g, " "));
  const score = (t) => { const f = ` ${fixWords(t)} `; return [...KNOWN, ...names].filter((k) => f.includes(` ${k} `)).length; };
  return guesses.reduce((best, g, i) => { const s = score(g) - i * 0.4; return s > best.s ? { g, s } : best; }, { g: guesses[0], s: -Infinity }).g;
}
// Examples for Whisper, so it expects "start a poll" and not "start a pole".
// Never include the wake phrase: on a noisy moment Whisper can echo its hints back,
// and without "Hey Isaac" an echo does nothing.
export const hints = () => {
  const mine = [...settings.commands.map((c) => c.name.replace(/_/g, " ")), ...Object.values(settings.mishears || {}), ...new Set(settings.knowledge.match(/\b[A-Z][\w']+/g) || [])];
  return ("Start a poll, left or right? Run a prediction. Spin the wheel. Clip that. Pin that. Run an ad. Full screen cam. Slow mode on. Start a raid. Give a shoutout. Skip this song. " + mine.join(", ")).slice(0, 600) + ".";
};
