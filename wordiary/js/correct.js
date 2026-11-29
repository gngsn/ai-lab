/* Correction v2: one reply carries everything the result screen shows, in the order the user reads it. */
import { EXAMPLES } from "./examples.js";

export const CONTEXT_TURNS = 6;

const SCHEMA = `{
  "closest": "the input fixed as little as possible: keep every idea, the order and the vibe; fix grammar and wording; keep or add a fitting emoji",
  "natural": "a more natural way a native speaker would text the same thing, or \\"\\" if closest is already the most natural",
  "meaningKo": "what the message says, in casual Korean 반말 the way they'd say it to a friend",
  "points": [{"en": "key expression used in your version", "ko": "한국어 뜻", "note": "왜 이렇게 고쳤는지 / 원래 표현과 비교 (짧게, 필요할 때만)"}],
  "alternatives": [{"en": "another natural way to say it", "ko": "한국어 뜻"}],
  "bonus": {"en": "one related word or phrase worth learning here", "ko": "한국어 뜻"} or null,
  "recommend": "closest" or "natural",
  "recommendWhy": "어느 버전이 이 상황에 왜 좋은지, 친구에게 말하듯 한 문장 + 이모지",
  "covered": ["each idea in their input, in Korean, a few words each"],
  "assumed": "the input was cut off or unclear: say in Korean how you read it; otherwise \\"\\"",
  "scene": "one concrete thing from the message that could be drawn (an object, place, person or action in it), a few English words"
}`;

const RULES = `Rules:
- Keep EVERYTHING they meant to say. Never drop an idea, a place, a time or a feeling. Every item in "covered" must appear in "closest".
- Korean words or names inside an English message become English: places in romanization (북한산 → Bukhansan), other words translated.
- If the input is in Korean, "closest" is the most direct natural English for it.
- Use the earlier messages to understand what they mean (who "it" is, what "same here" answers), but correct only the new input.
- If the input stops mid-sentence, finish only what is clearly meant and explain it in "assumed".
- Explanations are Korean 반말, short and warm, like a friend who is good at English. Emoji sparingly (🥹 ☀️ 🍂 😊).
- points: 1 to 5. alternatives: 0 to 3. Leave alternatives empty when natural already covers it.
- Never put the same sentence in closest and natural.`;

function contextBlock(context) {
  const turns = (context || []).filter((t) => t && (t.input || t.sent)).slice(-CONTEXT_TURNS);
  if (!turns.length) return "Earlier messages in this conversation: (none)";
  return "Earlier messages in this conversation (oldest first):\n" + turns.map((t, i) =>
    `${i + 1}. they wrote: ${JSON.stringify(t.input || "")}${t.sent ? `\n   version they picked: ${JSON.stringify(t.sent)}` : ""}`).join("\n");
}

function examplesBlock() {
  return EXAMPLES.map((ex, i) => `### Example ${i + 1}
${contextBlock(ex.context)}
Input: ${JSON.stringify(ex.input)}
Reply:
${JSON.stringify(ex.reply)}`).join("\n\n");
}

export function buildCorrectPrompt({ text, context }) {
  return `You are an English tutor for a Korean speaker who texts friends in English. They send you what they wrote (it may have mistakes, may be cut off, may mix Korean) or something in Korean they want to say. Help them say exactly what they mean.

${RULES}

Reply with ONLY one JSON object in this shape:
${SCHEMA}

${examplesBlock()}

### Now
${contextBlock(context)}
Input: ${JSON.stringify(text)}
Reply:`;
}

export function buildRefinePrompt({ text, context, current, instruction }) {
  return `You are an English tutor for a Korean speaker who texts friends in English. You already corrected their message; now they want it adjusted.

${RULES}
- Apply their request to both versions. Keep everything else they meant.

Reply with ONLY one JSON object in this shape:
${SCHEMA}

${contextBlock(context)}
Their original input: ${JSON.stringify(text)}
Your current reply: ${JSON.stringify(current)}
Their request (may be Korean): ${JSON.stringify(instruction)}
Reply:`;
}

/* ---------- validation (pure) ---------- */
const str = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n).trim();
const list = (v, max, fn) => (Array.isArray(v) ? v : []).map(fn).filter(Boolean).slice(0, max);

export function cleanCorrection(raw, input) {
  const r = raw && typeof raw === "object" ? raw : {};
  const closest = str(r.closest, 400) || str(r.natural, 400) || str(input, 400);
  let natural = str(r.natural, 400);
  if (natural.toLowerCase() === closest.toLowerCase()) natural = "";
  const pair = (p) => {
    const en = str(p && (p.en ?? p.t), 120);
    return en ? { en, ko: str(p.ko ?? p.d, 120) } : null;
  };
  const bonus = Array.isArray(r.bonus) ? list(r.bonus, 4, pair) : pair(r.bonus);
  return {
    closest,
    natural,
    meaningKo: str(r.meaningKo, 200),
    points: list(r.points, 5, (p) => { const b = pair(p); return b && { ...b, note: str(p.note, 160) }; }),
    alternatives: list(r.alternatives, 3, pair).filter((a) => a.en.toLowerCase() !== closest.toLowerCase() && a.en.toLowerCase() !== natural.toLowerCase()),
    bonus,
    recommend: natural && r.recommend !== "closest" ? "natural" : "closest",
    recommendWhy: str(r.recommendWhy, 200),
    covered: list(r.covered, 8, (c) => str(c, 40) || null),
    assumed: str(r.assumed, 200),
    scene: str(r.scene, 160),
  };
}

// the sentence the user picked from a version
export function sentenceOf(version, which) {
  return (which === "natural" && version.natural) ? version.natural : version.closest;
}

/* ---------- 기록: tidy a tutoring conversation from another AI into the same shape, without correcting anything again ---------- */
export const IMPORT_MAX_CHARS = 12000;

export function buildImportPrompt(pasted) {
  return `The user pasted an English-tutoring conversation they had with another AI. Each exchange is the user's own message (often after "Me:") and the tutor's answer (often after "Answer:"), but the labels may differ or be missing.

Turn every exchange into one item. Copy what the tutor wrote; do NOT correct anything yourself and do NOT add expressions the tutor did not give.
- input: the user's message exactly as written
- closest: the tutor's main corrected sentence
- natural: a second, "more natural" version if the tutor gave one, else ""
- meaningKo: the Korean meaning if the tutor gave one; if not, write it yourself in casual Korean 반말 (the only field you may write yourself, with covered)
- points: the tutor's explanation bullets as {"en": expression, "ko": Korean meaning, "note": the tutor's note}
- alternatives: other ways to say it that the tutor listed, as {"en", "ko"}
- bonus: extra words or phrases the tutor mentioned (e.g. "참고로 vivid dreams는…"), as a list of {"en", "ko"}, or []
- recommend: "natural" if the tutor recommended the second version, else "closest"; recommendWhy: the tutor's reason, as written
- covered: the ideas in the user's message, in Korean, a few words each
- assumed: "", scene: ""
Use "" or [] for anything the tutor did not give.

Reply with ONLY: {"items": [ {"input": "...", "closest": "...", "natural": "...", "meaningKo": "...", "points": [], "alternatives": [], "bonus": [], "recommend": "...", "recommendWhy": "...", "covered": [], "assumed": "", "scene": ""} ]}

Pasted conversation:
"""
${String(pasted).slice(0, IMPORT_MAX_CHARS)}
"""`;
}

export function cleanImport(raw) {
  const items = Array.isArray(raw && raw.items) ? raw.items : [];
  return items.slice(0, 20).map((it) => {
    const input = str(it && it.input, 600);
    return input ? { input, version: cleanCorrection(it, input) } : null;
  }).filter(Boolean);
}
