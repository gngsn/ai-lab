/* Examples for the drawing prompt. Each one shows how a drawing comes from words in the sentence:
   pick the concrete thing the sentence talks about, then draw it as a few brush strokes, solid shapes and dots.
   Coordinates are in a 200×200 box. */
const dots = (pts, r = 6) => pts.map(([x, y]) => ({ c: [x, y, r], m: "d" }));

export const GLYPHS = [
  {
    sentence: "My uni is close to Bukhansan, so the scenery is beautiful. I especially love how it looks in autumn!",
    from: "Bukhansan, autumn",
    concept: "북한산 능선과 단풍잎",
    shapes: [
      { d: "M22 152 Q58 70 96 112 Q126 58 178 152", m: "s" },
      { d: "M118 162 Q132 138 156 140 Q144 164 118 162 Z", m: "d" },
    ],
  },
  {
    sentence: "I've noticed that my dreams are way more imaginative than other people's.",
    from: "my dreams",
    concept: "꿈을 뜻하는 초승달과 별",
    shapes: [
      { d: "M118 36 Q56 50 60 110 Q66 166 132 164 Q92 146 92 104 Q92 62 118 36 Z", m: "d" },
      ...dots([[150, 60], [168, 100], [148, 136]], 6),
    ],
  },
  {
    sentence: "I think it has something to do with how much I think about things.",
    from: "think about things",
    concept: "생각이 감기는 나선",
    shapes: [
      { d: "M104 98 Q116 98 116 86 Q116 70 98 70 Q76 70 76 94 Q76 122 104 122 Q136 122 136 90 Q136 54 98 54 Q58 54 56 94", m: "s" },
      ...dots([[46, 128]], 8),
    ],
  },
  {
    sentence: "The past two days were so much fun, but I need to recharge now.",
    from: "recharge",
    concept: "충전 중인 배터리",
    shapes: [
      { d: "M30 64 L150 64 Q160 64 160 74 L160 126 Q160 136 150 136 L30 136 Q20 136 20 126 L20 74 Q20 64 30 64 Z", m: "s" },
      { d: "M160 88 L176 88 L176 112 L160 112", m: "s" },
      { d: "M98 74 L70 104 L94 104 L82 128 L118 94 L94 94 Z", m: "d" },
    ],
  },
];

export const glyphJSON = (g) => JSON.stringify({ from: g.from, concept: g.concept, shapes: g.shapes });
