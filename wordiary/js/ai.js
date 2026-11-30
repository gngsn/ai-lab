import { cleanArt } from "./draw.js";
import { GLYPHS, glyphJSON } from "./glyphs.js";

/* ---------------- drawing: 1 to 4 concepts (the user picks how many), each drawn from words in the sentence ---------------- */
const DRAW_EXAMPLES = GLYPHS.map((g) => `Sentence: ${JSON.stringify(g.sentence)}\nOne concept: ${glyphJSON(g)}`).join("\n\n");

export const CONCEPTS = 4;   // the most one request may ask for
export const clampCount = (n) => Math.min(CONCEPTS, Math.max(1, Math.round(Number(n)) || CONCEPTS));

export function buildDrawPrompt({ sentence, meaning, scene, avoid, hint, count = CONCEPTS }) {
  const n = clampCount(count);
  const many = n > 1;
  return `You draw the picture for an English-expression card. The picture must clearly belong to THIS sentence: someone who reads the sentence should see at once why this picture goes with it.

${hint ? `THE USER TOLD YOU WHAT TO DRAW: ${JSON.stringify(hint)} (may be Korean).
${many ? `All ${n} concepts must draw exactly that, recognisably. Make them ${n} different takes on it: a different pose, angle, crop, or one small detail from the sentence added.` : "Draw exactly that, recognisably."} Do not switch to another subject. The rules below about choosing from the sentence only apply to those small details.

` : ""}How to choose what to draw:
1. Find the concrete things in the sentence: objects, places, people, actions (for "I spilled coffee on my laptop this morning": a coffee cup, a splash, a laptop, a rising sun for the morning).
2. For each concept, pick a different word or phrase from the sentence ("from") and draw that thing itself, as literally as a few strokes allow.
3. Only when the sentence has nothing concrete, draw the main action or a familiar sign for it. Never fall back to a generic symbol (sparkles, a sun, a heart, a flower) unless the sentence talks about it.
4. Check each concept: does it show something that is actually in the sentence? If not, replace it.

Style (keep it, but the subject comes from the sentence):
- One ink colour. Bold brush strokes and solid shapes, small round dots as accents. No outlines filled with another colour.
- Very simple, like a hand-painted icon: 1 to 4 strokes or solid shapes plus up to 6 dots. No background, no frame, no scene around it.
- Never draw text: no letters, words, numbers or labels anywhere.
${many ? `- The ${n} concepts must show different things from the sentence, not the same drawing redrawn.` : "- Draw exactly one concept."}

Canvas: 200 x 200. Keep every coordinate between 10 and 190.
Each shape is one of:
  {"d": "<path>", "m": "<mode>"}   path uses ONLY absolute commands M L Q C Z (uppercase), numbers separated by spaces
  {"c": [cx, cy, r], "m": "<mode>"}  a circle
  {"e": [cx, cy, rx, ry], "m": "<mode>"}  an ellipse
Modes: "s" = a brush stroke along the path, "d" = a solid ink shape.

Examples of choosing from the sentence (for the style and the reasoning only; do not reuse these drawings):
${DRAW_EXAMPLES}

Now the sentence: ${JSON.stringify(sentence)}
${meaning ? `What it means (Korean): ${meaning}\n` : ""}${scene ? `A concrete thing from it that could be drawn: ${scene}\n` : ""}${avoid && avoid.length ? `Already shown to the user, so draw other things from the sentence: ${avoid.map((a) => JSON.stringify(a)).join(", ")}\n` : ""}
Reply with ONLY this JSON:
{"concepts": [${Array.from({ length: n }, () => `{"from": "the words in the sentence this shows", "concept": "무엇을 그렸는지 짧은 한국어로", "shapes": [shapes]}`).join(", ")}]}`;
}

// options: up to `count` concepts that survived validation; signage is the picked one (the first by default)
export function cleanDrawing(raw, count = CONCEPTS) {
  const n = clampCount(count);
  const list = Array.isArray(raw && raw.concepts) ? raw.concepts : (raw && raw.signage ? [{ concept: "", shapes: raw.signage }] : []);
  const text = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n).trim();
  const options = list.slice(0, n * 2).map((c) => {
    const art = cleanArt(c && c.shapes, 10);
    return art ? { concept: text(c.concept, 30), from: text(c.from, 60), art } : null;
  }).filter(Boolean).slice(0, n);
  return { options, pick: 0, signage: options.length ? options[0].art : null };
}
