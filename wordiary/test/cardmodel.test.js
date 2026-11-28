import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCard, pagesOf, itemCount, cardFromPicks, defaultPicks, addItem, removeItem, carryMine, bonusesOf } from "../js/cardmodel.js";
import { cleanCorrection } from "../js/correct.js";
import { EXAMPLES } from "../js/examples.js";

const legacy = { ko: "너 관찰력 좋다", en: "You're really observant.", icon: "eye",
  alt: [{ t: "You have a good eye.", d: "You notice details" }, "Nothing gets past you."], tip: [{ t: "observant", d: "notices things" }] };

test("old cards read as v2 with alt and tip sections", () => {
  const c = normalizeCard(legacy);
  assert.equal(c.v, 2); assert.equal(c.icon, "eye"); assert.equal(c.sign, null);
  assert.deepEqual(c.sections.map((x) => [x.type, x.items.length]), [["alt", 2], ["point", 1]]);
  assert.equal(c.sections[0].items[1].t, "Nothing gets past you.");
  assert.equal(itemCount(legacy), 3);
  assert.equal(normalizeCard(null).sections.length, 0);
});

test("a card without breakAt is one page", () => {
  assert.deepEqual(pagesOf(legacy).map((p) => [p.part, p.parts]), [[1, 1]]);
  assert.equal(pagesOf({ ...normalizeCard(legacy), breakAt: 3 }).length, 1, "break after the last item is no break");
  assert.equal(pagesOf({ ...normalizeCard(legacy), breakAt: 0 }).length, 1);
});

test("breakAt moves the remaining items, keeping their section type", () => {
  const pages = pagesOf({ ...normalizeCard(legacy), breakAt: 1 });
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[0].card.sections.map((x) => [x.type, x.items.map((i) => i.t)]), [["alt", ["You have a good eye."]]]);
  assert.deepEqual(pages[1].card.sections.map((x) => [x.type, x.items.length]), [["alt", 1], ["point", 1]]);
  assert.equal(pages[1].card.en, "You're really observant.");
});

test("cardFromPicks builds sections from what was checked", () => {
  const version = cleanCorrection(EXAMPLES[3].reply, EXAMPLES[3].input);
  const picks = defaultPicks(version);
  assert.deepEqual(picks.points, [true, true, true]); assert.deepEqual(picks.bonus, [true]);
  const drawing = { signage: [["M10 10 L20 20", "s"]] };
  const card = cardFromPicks({ version, which: "natural", picks: { ...picks, alternatives: [], other: true }, drawing });
  assert.equal(card.en, version.natural);
  assert.equal(card.ko, version.meaningKo);
  assert.deepEqual(card.sign, { art: drawing.signage });
  assert.deepEqual(card.sections.map((x) => x.type), ["point", "alt", "bonus"]);
  assert.equal(card.sections[0].items[0].art, undefined);
  assert.equal(card.sections[1].items[0].t, version.closest, "the other version becomes the first alternative");
  const closest = cardFromPicks({ version, which: "closest", picks: { points: [], alternatives: [], bonus: false }, drawing: null });
  assert.equal(closest.en, version.closest); assert.equal(closest.sections.length, 0); assert.equal(closest.sign, null);
});

test("old stored picks (bonus as one boolean) still put the bonus on the card", () => {
  const version = cleanCorrection(EXAMPLES[3].reply, EXAMPLES[3].input);
  const card = cardFromPicks({ version, which: "closest", picks: { points: [], alternatives: [], bonus: true }, drawing: null });
  assert.deepEqual(card.sections, [{ type: "bonus", items: [{ t: "vivid dreams", d: "생생하고 현실처럼 느껴지는 꿈" }] }]);
});

test("the user can add points, alternatives and several bonus items, checked by default", () => {
  let version = cleanCorrection(EXAMPLES[3].reply, EXAMPLES[3].input);
  let picks = defaultPicks(version);
  ({ version, picks } = addItem(version, picks, "bonus", { en: " lucid dream ", ko: "자각몽" }));
  ({ version, picks } = addItem(version, picks, "alternatives", { en: "My dreams are wild.", ko: "" }));
  ({ version, picks } = addItem(version, picks, "points", { en: "way more", ko: "훨씬 더" }));
  assert.equal(addItem(version, picks, "points", { en: "  " }), null, "empty expression is ignored");
  assert.deepEqual(bonusesOf(version).map((b) => b.en), ["vivid dreams", "lucid dream"]);
  assert.equal(version.points.at(-1).mine, true);
  const card = cardFromPicks({ version, which: "natural", picks, drawing: null });
  assert.deepEqual(card.sections.map((s) => [s.type, s.items.map((i) => i.t)]), [
    ["point", ["I've noticed", "my dreams", "way more imaginative than other people's", "way more"]],
    ["alt", ["My dreams are wild."]],
    ["bonus", ["vivid dreams", "lucid dream"]],
  ]);
  ({ version, picks } = removeItem(version, picks, "bonus", 0));
  assert.deepEqual(bonusesOf(version).map((b) => b.en), ["lucid dream"]);
  assert.deepEqual(picks.bonus, [true]);
});

test("a refine keeps the user's own items and whether they were checked", () => {
  const from0 = cleanCorrection(EXAMPLES[3].reply, EXAMPLES[3].input);
  let { version: from, picks: fromPicks } = addItem(from0, defaultPicks(from0), "alternatives", { en: "Mine A", ko: "가" });
  ({ version: from, picks: fromPicks } = addItem(from, fromPicks, "bonus", { en: "Mine B", ko: "나" }));
  fromPicks = { ...fromPicks, bonus: [true, false] };
  const to = cleanCorrection(EXAMPLES[2].reply, EXAMPLES[2].input);
  const { version, picks } = carryMine(from, fromPicks, to, defaultPicks(to));
  assert.deepEqual(version.alternatives.map((a) => a.en).slice(-1), ["Mine A"]);
  assert.equal(picks.alternatives.at(-1), true);
  assert.deepEqual(bonusesOf(version).map((b) => b.en), ["Mine B"]);
  assert.deepEqual(picks.bonus, [false]);
});
