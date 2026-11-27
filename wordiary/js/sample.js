/* Shown only when this view cannot save or ask Claude: an example card set and an example correction. */
import { EXAMPLES } from "./examples.js";
import { cleanCorrection } from "./correct.js";
import { defaultPicks } from "./cardmodel.js";
import { cleanArt } from "./draw.js";
import { GLYPHS } from "./glyphs.js";

const glyph = (name) => cleanArt(GLYPHS.find((g) => g.name === name).shapes, 10);

export const SAMPLE_SET = [
  { ko: "너 관찰력 좋다", en: "You're really observant.", icon: "eye",
    alt: [{ t: "You have a good eye.", d: "You notice details / You have good judgment." }, { t: "You're good at noticing little things." }, { t: "You catch on quickly.", d: "You understand situations quickly." }, { t: "Nothing gets past you.", d: "You notice everything. It's hard to hide things from you." }], tip: [] },
  { ko: "이틀 동안 너무 재밌었는데, 이젠 좀 쉬어야겠어", en: "The past two days have been so much fun, but I think I need to recharge now.", icon: "battery",
    alt: [], tip: [{ t: "Recharge", d: "Rest and regain your energy." }, { t: "The past two days / The last two days", d: "Both are natural ways to refer to the recent two-day period." }] },
];

const MOUNTAIN = [["M22 152 Q58 70 96 112 Q126 58 178 152", "s"],
      ["M118 162 Q132 138 156 140 Q144 164 118 162 Z", "d"],
      ["M100 44 a7 7 0 1 0 14 0 a7 7 0 1 0 -14 0 Z", "d"],
      ["M66 58 a5 5 0 1 0 10 0 a5 5 0 1 0 -10 0 Z", "d"],
      ["M138 58 a5 5 0 1 0 10 0 a5 5 0 1 0 -10 0 Z", "d"],
];

const ex = EXAMPLES[1];
const version = { ...cleanCorrection(ex.reply, ex.input), instruction: "" };
export const SAMPLE_WORK = {
  id: "sample", schema: 2, status: "draft", threadId: null, createdAt: 0, input: ex.input,
  versions: [version], vi: 0, which: version.recommend, picks: defaultPicks(version), breakAt: 0,
  drawing: {
    pick: 0,
    options: [
      { concept: "산 능선과 떨어지는 잎", art: MOUNTAIN },
      { concept: "그릇에서 떠오르는 해", art: glyph("nostalgia") },
      { concept: "점으로 된 밝은 해", art: glyph("light") },
      { concept: "잔잔한 물결", art: glyph("peace") },
    ],
    signage: MOUNTAIN,
    icons: {
      "beautiful scenery": [["M24 140 Q60 70 98 108 Q128 62 176 140", "s"]],
      "I especially love how it looks in autumn": [["M60 150 Q60 60 150 50 Q150 140 60 150 Z", "d"], ["M40 170 L110 96", "s"]],
    },
  },
  card: null, usedIn: [],
};
