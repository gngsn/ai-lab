import { cleanArt } from "./draw.js";
import { GLYPHS, glyphJSON } from "./glyphs.js";

/* ---------------- drawings: a symbol for the whole sentence (signage), plus a small symbol per key expression ---------------- */
const DRAW_EXAMPLES = GLYPHS.map((g) => `Example "${g.name}" (${g.meaning}): ${glyphJSON(g)}`).join("\n");

export const CONCEPTS = 4;

export function buildDrawPrompt({ sentence, meaning, scene, words, avoid }) {
  const list = (words || []).slice(0, 5);
  return `You draw small symbols for an English-expression card, in the style of hand-painted symbol sets (wellness glyphs, boho icons, ink doodles).
Style:
- One ink colour only. Bold brush strokes and solid shapes; no outlines filled with another colour.
- Symbolic, not literal: one simple object or sign stands for the feeling (a spiral for thinking, waves for calm, a sun of dots for a bright day, an eye with dots above it for noticing). No scenes, no backgrounds, no frames.
- Open strokes are welcome: lines do not have to close. Small round dots are the accents.
- Slightly organic and imperfect, like it was painted quickly with a brush.

Canvas: 200 x 200. Keep every coordinate between 10 and 190.
Each shape is one of:
  {"d": "<path>", "m": "<mode>"}   path uses ONLY absolute commands M L Q C Z (uppercase), numbers separated by spaces
  {"c": [cx, cy, r], "m": "<mode>"}  a circle
  {"e": [cx, cy, rx, ry], "m": "<mode>"}  an ellipse
Modes: "s" = a brush stroke along the path, "d" = a solid ink shape (dots, filled bowls, leaves, half suns).
Draw ${CONCEPTS} different concepts for the signage: each is a different idea or symbol for the same feeling (not the same symbol redrawn). Each concept: 1 to 4 strokes or solid shapes plus up to 6 small dots, as simple as the examples. Each small icon: 1 to 3 shapes plus up to 3 dots.
Never draw text: no letters, words, numbers or labels anywhere.

${DRAW_EXAMPLES}

The sentence: "${sentence}"
${meaning ? `What it means (Korean): ${meaning}\n` : ""}${scene ? `One possible symbol: ${scene}\n` : ""}${avoid && avoid.length ? `Already shown to the user, so use other ideas: ${avoid.map((a) => `"${a}"`).join(", ")}\n` : ""}Small icons are needed for: ${list.length ? list.map((w) => `"${w}"`).join(", ") : "(none)"}

Reply with ONLY this JSON:
{"concepts": [${Array.from({ length: CONCEPTS }, () => `{"concept": "그림 아이디어를 짧은 한국어로 (예: 나선 하나와 점)", "shapes": [shapes]}`).join(", ")}], "icons": {${list.map((w) => `"${w}": [shapes]`).join(", ")}}}`;
}

// options: up to four signage concepts that survived validation; signage is the picked one (the first by default)
export function cleanDrawing(raw, words) {
  const list = Array.isArray(raw && raw.concepts) ? raw.concepts : (raw && raw.signage ? [{ concept: "", shapes: raw.signage }] : []);
  const options = list.slice(0, CONCEPTS * 2).map((c) => {
    const art = cleanArt(c && c.shapes, 10);
    return art ? { concept: String((c && c.concept) || "").replace(/\s+/g, " ").trim().slice(0, 30), art } : null;
  }).filter(Boolean).slice(0, CONCEPTS);
  const signage = options.length ? options[0].art : null;
  const icons = {};
  const src = (raw && typeof raw.icons === "object" && raw.icons) || {};
  for (const w of (words || []).slice(0, 5)) {
    const art = cleanArt(src[w], 6);
    if (art) icons[w] = art;
  }
  return { options, pick: 0, signage, icons };
}
