/* Style examples for the drawing prompt: symbolic one-colour glyphs made of a few brush strokes,
   solid shapes and small dots (like hand-painted wellness or boho symbol sets). Coordinates are in a 200×200 box. */
const dots = (pts, r = 6) => pts.map(([x, y]) => ({ c: [x, y, r], m: "d" }));

export const GLYPHS = [
  { name: "mind", meaning: "thinking a lot, overthinking", shapes: [
    { d: "M104 98 Q116 98 116 86 Q116 70 98 70 Q76 70 76 94 Q76 122 104 122 Q136 122 136 90 Q136 54 98 54 Q58 54 56 94", m: "s" },
    ...dots([[46, 128]], 8),
  ] },
  { name: "light", meaning: "bright, hopeful, a good day", shapes: [
    { c: [100, 100, 34], m: "s" },
    ...dots([[100, 40], [142, 58], [160, 100], [142, 142], [100, 160], [58, 142], [40, 100], [58, 58]]),
  ] },
  { name: "awaken", meaning: "noticing, realising something", shapes: [
    { d: "M32 116 Q100 58 168 116 Q100 164 32 116 Z", m: "s" },
    { c: [100, 112, 15], m: "d" },
    ...dots([[66, 62], [100, 48], [134, 62]]),
  ] },
  { name: "peace", meaning: "calm, relaxed, flowing", shapes: [
    { d: "M34 72 Q58 54 82 72 Q106 90 130 72 Q154 54 170 70", m: "s" },
    { d: "M34 102 Q58 84 82 102 Q106 120 130 102 Q154 84 170 100", m: "s" },
    { d: "M34 132 Q58 114 82 132 Q106 150 130 132 Q154 114 170 130", m: "s" },
  ] },
  { name: "nostalgia", meaning: "memories coming back, a place from the past", shapes: [
    { d: "M40 112 L160 112 Q158 168 100 168 Q42 168 40 112 Z", m: "d" },
    { d: "M74 106 Q74 78 100 78 Q126 78 126 106 Z", m: "d" },
    ...dots([[100, 46], [66, 58], [134, 58]], 5),
  ] },
  { name: "growth", meaning: "getting better, learning, a fresh start", shapes: [
    { d: "M100 178 L100 72", m: "s" },
    { d: "M100 132 Q72 124 62 88", m: "s" },
    { d: "M100 118 Q128 110 140 76", m: "s" },
    ...dots([[100, 50]], 8),
  ] },
];

export const glyphJSON = (g) => JSON.stringify(g.shapes);
