// 채점 규칙 (원본 채점표):
//   역채점 문항은 6 - 응답, 하위요인은 3문항 합, 요인 총점은 하위요인 합,
//   최종 점수는 round(총점 × 1.11).
(function (root) {
  const SCALE = 1.11;

  function scaled(total) {
    return Math.round(total * SCALE);
  }

  // answers: 길이 90 배열, answers[i]는 (i+1)번 문항 응답 1–5
  function score(answers, data) {
    if (answers.length !== data.QUESTIONS.length) {
      throw new Error(`응답이 ${data.QUESTIONS.length}개여야 합니다 (받은 개수: ${answers.length})`);
    }
    answers.forEach((v, i) => {
      if (!Number.isInteger(v) || v < 1 || v > 5) {
        throw new Error(`${i + 1}번 문항 응답이 1–5가 아닙니다: ${v}`);
      }
    });

    return data.TRAITS.map((trait) => {
      const facets = trait.facets.map(([name, refs]) => {
        const items = refs.map((ref) => {
          const no = Math.abs(ref);
          const reverse = ref < 0;
          const raw = answers[no - 1];
          return { no, reverse, raw, scored: reverse ? 6 - raw : raw };
        });
        return { name, items, score: items.reduce((s, it) => s + it.scored, 0) };
      });
      const total = facets.reduce((s, f) => s + f.score, 0);
      const final = scaled(total);
      return {
        key: trait.key,
        name: trait.name,
        total,
        score: final,
        mean: trait.mean,
        diff: final - trait.mean,
        facets,
      };
    });
  }

  const api = { SCALE, scaled, score };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Big5Scoring = api;
})(this);
