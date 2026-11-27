/* Shown only when this view cannot save or ask Claude: an example card set and an example correction. */
import { EXAMPLES } from "./examples.js";
import { cleanCorrection } from "./correct.js";
import { defaultPicks } from "./cardmodel.js";
import { cleanArt } from "./draw.js";
import { GLYPHS } from "./glyphs.js";

const glyph = (i) => cleanArt(GLYPHS[i].shapes, 10);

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

const EYE = [["M30 112 Q100 56 170 112 Q100 160 30 112 Z", "s"], ["M88 110 a12 12 0 1 0 24 0 a12 12 0 1 0 -24 0 Z", "d"], ["M40 172 Q80 140 112 158 Q140 128 170 170", "s"]];
const LEAF = [["M54 150 Q50 64 150 50 Q154 140 54 150 Z", "d"], ["M36 172 L118 86", "s"]];

const ex = EXAMPLES[1];
const version = { ...cleanCorrection(ex.reply, ex.input), instruction: "" };
export const SAMPLE_WORK = {
  id: "sample", schema: 2, status: "draft", threadId: null, createdAt: 0, input: ex.input,
  versions: [version], vi: 0, which: version.recommend, picks: defaultPicks(version), breakAt: 0,
  drawing: {
    pick: 0,
    options: [
      { concept: "북한산 능선과 단풍잎", from: "Bukhansan, autumn", art: MOUNTAIN },
      { concept: "학교 앞 풍경을 보는 눈", from: "the view right in front of my uni", art: EYE },
      { concept: "가을 단풍잎 한 장", from: "autumn", art: LEAF },
      { concept: "산 하나만 크게", from: "Bukhansan", art: glyph(0).slice(0, 1) },
    ],
    signage: MOUNTAIN,
  },
  card: null, usedIn: [],
};
