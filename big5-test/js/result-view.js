// 결과 화면 렌더링. 검사 페이지(app.js)와 날짜별 결과 페이지(results/*.html)가 함께 쓴다.
(function (root) {
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "style") node.style.cssText = v;
      else node.setAttribute(k, v);
    }
    node.append(...children);
    return node;
  }

  // 요인 점수는 20–100, 하위요인은 3–15. 막대는 최솟값을 왼쪽 끝으로 둔다.
  const traitPct = (v) => ((v - 20) / 80) * 100;
  const facetPct = (v) => ((v - 3) / 12) * 100;

  function formatDiff(diff) {
    if (diff === 0) return "평균과 같음";
    return `평균보다 ${diff > 0 ? "+" : "−"}${Math.abs(diff)}`;
  }

  function renderTraits(container, result, { open = false } = {}) {
    for (const t of result) {
      const facets = el("div", { class: "facets" });
      for (const f of t.facets) {
        facets.append(el("div", { class: "facet" },
          el("div", { class: "facet-row" }, el("span", {}, f.name), el("b", {}, `${f.score} / 15`)),
          el("div", { class: "bar" }, el("div", { class: "bar-fill", style: `width:${facetPct(f.score)}%` })),
          el("div", { class: "items" }, f.items.map((it) => `${it.reverse ? "*" : ""}${it.no}: ${it.scored}`).join(" · ")),
        ));
      }
      const details = el("details", { class: "trait" },
        el("summary", {},
          el("div", { class: "trait-head" },
            el("span", { class: "chev", "aria-hidden": "true" }, "▶"),
            el("span", { class: "trait-name" }, t.name),
            el("span", { class: "trait-score" }, String(t.score)),
            el("span", { class: "trait-diff" }, formatDiff(t.diff)),
          ),
          el("div", { class: "bar", role: "img", "aria-label": `${t.name} ${t.score}점, 평균 ${t.mean}점` },
            el("div", { class: "bar-fill", style: `width:${traitPct(t.score)}%` }),
            el("div", { class: "bar-mean", style: `left:calc(${traitPct(t.mean)}% - 1px)`, title: `평균 ${t.mean}` }),
          ),
          el("div", { class: "bar-scale" }, el("span", {}, `총점 ${t.total} × 1.11`), el("span", {}, `평균 ${t.mean}`)),
        ),
        facets,
      );
      details.open = open;
      container.append(details);
    }
  }

  // 30개 하위요인을 점수 높은 순으로. 같은 점수는 원래 순서 유지.
  function renderFacetRanking(container, result) {
    const rows = result.flatMap((t) => t.facets.map((f) => ({ trait: t.name, name: f.name, score: f.score })));
    rows.sort((a, b) => b.score - a.score);
    const list = el("ol", { class: "ranking" });
    for (const r of rows) {
      list.append(el("li", {},
        el("span", { class: "rank-name" }, r.name, el("small", {}, r.trait)),
        el("span", { class: "bar" }, el("span", { class: "bar-fill", style: `width:${facetPct(r.score)}%` })),
        el("b", {}, String(r.score)),
      ));
    }
    container.append(list);
  }

  function renderRaw(container, result, questions) {
    const lookup = {};
    for (const t of result) for (const f of t.facets) for (const it of f.items) lookup[it.no] = { trait: t.name, facet: f.name, ...it };
    const tbody = el("tbody");
    questions.forEach((text, i) => {
      const r = lookup[i + 1];
      tbody.append(el("tr", {},
        el("td", { class: "num" }, `${r.reverse ? "*" : ""}${i + 1}`),
        el("td", {}, text),
        el("td", {}, `${r.trait} · ${r.facet}`),
        el("td", { class: "num" }, String(r.raw)),
        el("td", { class: "num" }, String(r.scored)),
      ));
    });
    container.append(el("table", {},
      el("thead", {}, el("tr", {}, ...["번호", "문항", "요인 · 하위요인", "응답", "점수"].map((h) => el("th", {}, h)))),
      tbody,
    ));
  }

  root.Big5ResultView = { renderTraits, renderFacetRanking, renderRaw, formatDiff };
})(this);
