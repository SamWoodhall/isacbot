// The voice check. Whisper can't be retrained here, so ISAC learns how it mishears this voice and corrects for it.
const COMMON = new Set("a an the to of in on at is it i you he she we they and or but for with that this what who how do does did go get got can will would my your his her our me him them so no yes not up down out off one two was were be been are as if then there here just like all".split(" "));
export const norm = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim();
function apart(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 0; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
export const alike = (a, b) => 1 - apart(a, b) / Math.max(a.length, b.length, 1);
// A new spelling of "hey isaac", if it's close enough that normal talking won't set him off.
export function learnWake(heard, phrase) {
  const h = norm(heard), n = h.split(" "); if (n.length < 2 || n.length > 4 || h.length < 6) return "";
  return alike(h.replace(/ /g, ""), norm(phrase).replace(/ /g, "")) >= (/^(hey|hay|hi|ok|okay|yo) /.test(h) ? 0.38 : 0.55) && !n.slice(1).every((w) => COMMON.has(w)) ? h : "";
}
// What was heard against what he read out. Returns [heard, meant] pairs worth correcting.
export function learnWords(heard, meant) {
  const h = norm(heard).split(" "), m = norm(meant).split(" "); if (!h[0] || h.join(" ") === m.join(" ")) return [];
  if (alike(h.join(""), m.join("")) < 0.45) return []; // he said something else
  let a = 0, b = 0; while (a < h.length && a < m.length && h[a] === m[a]) a++; while (b < h.length - a && b < m.length - a && h[h.length - 1 - b] === m[m.length - 1 - b]) b++;
  let hs = h.slice(a, h.length - b), ms = m.slice(a, m.length - b); if (!hs.length || !ms.length) return [];
  // Everyday words need a distinctive neighbour ("spin the will"), or the fix would fire in normal talk.
  const weak = () => !hs.some((w) => !COMMON.has(w) && w.length > 4) || (hs.length === 1 && hs[0].length < 6);
  for (let i = a - 1; i >= 0 && weak(); i--) { hs = [h[i], ...hs]; ms = [m[i], ...ms]; if (!COMMON.has(h[i]) && h[i].length > 3) break; }
  for (let i = h.length - b, j = m.length - b; i < h.length && hs.every((w) => COMMON.has(w) || w.length < 4); i++, j++) { hs.push(h[i]); ms.push(m[j]); }
  if (hs.length < 2 && weak()) return [];
  return [[hs.join(" "), ms.join(" ")]];
}
