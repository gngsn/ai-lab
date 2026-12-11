const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const data = require(path.join(__dirname, "../js/data.js"));
const { score, scaled } = require(path.join(__dirname, "../js/scoring.js"));

const allRefs = data.TRAITS.flatMap((t) => t.facets.flatMap(([, refs]) => refs));

test("90문항, 선택지 5개", () => {
  assert.equal(data.QUESTIONS.length, 90);
  assert.equal(data.CHOICES.length, 5);
});

test("채점표가 1–90번을 한 번씩만 쓴다", () => {
  const nos = allRefs.map(Math.abs).sort((a, b) => a - b);
  assert.deepEqual(nos, Array.from({ length: 90 }, (_, i) => i + 1));
});

test("5개 요인 × 6개 하위요인 × 3문항", () => {
  assert.equal(data.TRAITS.length, 5);
  for (const t of data.TRAITS) {
    assert.equal(t.facets.length, 6, t.name);
    for (const [name, refs] of t.facets) assert.equal(refs.length, 3, name);
  }
});

test("역채점 문항은 원본 채점표의 15개", () => {
  const reversed = allRefs.filter((r) => r < 0).map(Math.abs).sort((a, b) => a - b);
  assert.deepEqual(reversed, [7, 8, 12, 20, 32, 34, 38, 41, 47, 62, 73, 80, 81, 82, 83]);
});

test("원본 예시: 총점 80 → 89", () => {
  assert.equal(scaled(80), 89);
});

test("역채점이 모두 최솟값이 되게 답하면 모든 요인이 20점", () => {
  const answers = Array(90).fill(1);
  for (const r of allRefs) if (r < 0) answers[-r - 1] = 5;
  for (const t of score(answers, data)) {
    assert.equal(t.total, 18, t.name);
    assert.equal(t.score, 20, t.name);
  }
});

test("역채점이 모두 최댓값이 되게 답하면 모든 요인이 100점", () => {
  const answers = Array(90).fill(5);
  for (const r of allRefs) if (r < 0) answers[-r - 1] = 1;
  for (const t of score(answers, data)) {
    assert.equal(t.total, 90, t.name);
    assert.equal(t.score, 100, t.name);
  }
});

test("모두 3(보통)이면 총점 54, 최종 60", () => {
  const result = score(Array(90).fill(3), data);
  for (const t of result) {
    assert.equal(t.total, 54);
    assert.equal(t.score, 60);
  }
  const o = result.find((t) => t.key === "openness");
  assert.equal(o.diff, 0);
  const e = result.find((t) => t.key === "extraversion");
  assert.equal(e.diff, 10);
});

test("역채점: *12에 1이라고 답하면 예술성에 5점이 들어간다", () => {
  const answers = Array(90).fill(3);
  answers[11] = 1;
  const art = score(answers, data)[0].facets.find((f) => f.name === "예술성");
  assert.deepEqual(art.items[0], { no: 12, reverse: true, raw: 1, scored: 5 });
  assert.equal(art.score, 11);
});

test("잘못된 응답은 거부한다", () => {
  assert.throws(() => score(Array(89).fill(3), data));
  const bad = Array(90).fill(3);
  bad[4] = 0;
  assert.throws(() => score(bad, data), /5번 문항/);
  bad[4] = null;
  assert.throws(() => score(bad, data));
});
