(function () {
  const { QUESTIONS, CHOICES, TRAITS } = window.BIG5_DATA;
  const { score } = window.Big5Scoring;
  const TOTAL = QUESTIONS.length;
  const STORAGE_KEY = "big5-test:v1";
  const ADVANCE_DELAY = 180;

  const app = document.getElementById("app");
  let state = load();
  let advanceTimer = null;

  // ---------- storage ----------
  function emptyState() {
    return { answers: Array(TOTAL).fill(null), index: 0 };
  }
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved && Array.isArray(saved.answers) && saved.answers.length === TOTAL) {
        return { answers: saved.answers, index: Math.min(Math.max(saved.index | 0, 0), TOTAL - 1) };
      }
    } catch (_) { /* 손상된 저장값은 무시 */ }
    return emptyState();
  }
  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
  const answeredCount = () => state.answers.filter((v) => v !== null).length;
  const isComplete = () => answeredCount() === TOTAL;
  const firstUnanswered = () => state.answers.findIndex((v) => v === null);

  // ---------- helpers ----------
  function mount(id) {
    const node = document.getElementById(id).content.cloneNode(true);
    app.replaceChildren(node);
    window.scrollTo(0, 0);
    return {
      slot: (name) => app.querySelector(`[data-slot="${name}"]`),
      on: (action, fn) => app.querySelectorAll(`[data-action="${action}"]`).forEach((b) => b.addEventListener("click", fn)),
    };
  }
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
  function button(label, cls, onClick) {
    const b = el("button", { type: "button", class: cls }, label);
    b.addEventListener("click", onClick);
    return b;
  }

  // ---------- screens ----------
  let screen = "intro";

  function showIntro() {
    screen = "intro";
    const { slot } = mount("tpl-intro");
    const actions = slot("actions");
    const n = answeredCount();
    if (n === TOTAL) {
      actions.append(
        button("결과 보기", "btn", showResult),
        button("처음부터", "btn ghost", restart),
      );
    } else if (n > 0) {
      actions.append(
        button(`이어서 하기 (${n} / ${TOTAL})`, "btn", () => { state.index = firstUnanswered(); showQuiz(); }),
        button("처음부터", "btn ghost", restart),
      );
    } else {
      actions.append(button("시작하기", "btn", showQuiz));
    }
  }

  function showQuiz() {
    screen = "quiz";
    const { slot, on } = mount("tpl-quiz");
    on("prev", () => go(state.index - 1));
    on("next", () => go(state.index + 1));

    const choices = slot("choices");
    CHOICES.forEach((label, i) => {
      const b = el("button", { type: "button", class: "choice", role: "radio", "data-value": String(i + 1) },
        el("span", { class: "key" }, String(i + 1)), label);
      b.addEventListener("click", () => answer(i + 1));
      choices.append(b);
    });
    renderQuestion();
  }

  function renderQuestion() {
    const i = state.index;
    const current = state.answers[i];
    const done = answeredCount();
    const q = (name) => app.querySelector(`[data-slot="${name}"]`);

    q("no").textContent = `Q${i + 1}`;
    q("text").textContent = QUESTIONS[i];
    q("count").textContent = `${done} / ${TOTAL}`;
    q("fill").style.width = `${(done / TOTAL) * 100}%`;
    q("bar").setAttribute("aria-valuenow", String(done));
    app.querySelectorAll(".choice").forEach((b) => {
      b.setAttribute("aria-checked", String(Number(b.dataset.value) === current));
    });
    app.querySelector('[data-action="prev"]').disabled = i === 0;
    app.querySelector('[data-action="next"]').disabled = current === null || (i === TOTAL - 1 && !isComplete());
  }

  function answer(value) {
    clearTimeout(advanceTimer);
    const wasComplete = isComplete();
    state.answers[state.index] = value;
    save();
    renderQuestion();
    // 이 응답으로 90문항이 처음 다 채워졌거나 마지막 문항이면 결과로.
    // 다 답한 뒤 돌아가서 고치는 중이면 다음 문항으로만 이동.
    const finished = isComplete() && (!wasComplete || state.index === TOTAL - 1);
    advanceTimer = setTimeout(() => (finished ? showResult() : go(state.index + 1)), ADVANCE_DELAY);
  }

  function go(index) {
    clearTimeout(advanceTimer);
    if (index < 0) return;
    if (index >= TOTAL) {
      if (isComplete()) showResult();
      return;
    }
    // 아직 답하지 않은 문항 너머로는 건너뛰지 않는다
    const gap = firstUnanswered();
    if (gap !== -1 && index > gap) index = gap;
    state.index = index;
    save();
    renderQuestion();
  }

  function restart() {
    clearTimeout(advanceTimer);
    state = emptyState();
    save();
    showQuiz();
  }

  function showResult() {
    if (!isComplete()) { showQuiz(); return; }
    screen = "result";
    const { slot, on } = mount("tpl-result");
    const result = score(state.answers, window.BIG5_DATA);
    window.Big5ResultView.renderTraits(slot("traits"), result);
    window.Big5ResultView.renderRaw(slot("raw"), result, QUESTIONS);

    on("copy", async () => {
      const payload = {
        takenAt: new Date().toISOString(),
        answers: state.answers,
        traits: result.map((t) => ({
          name: t.name, score: t.score, total: t.total, mean: t.mean, diff: t.diff,
          facets: Object.fromEntries(t.facets.map((f) => [f.name, f.score])),
        })),
      };
      const toast = slot("toast");
      try {
        await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
        toast.textContent = "클립보드에 복사했습니다.";
      } catch (_) {
        toast.textContent = "복사하지 못했습니다. 브라우저가 클립보드 접근을 막았습니다.";
      }
    });
    on("restart", restart);
  }

  // ---------- keyboard ----------
  document.addEventListener("keydown", (e) => {
    if (screen !== "quiz" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key >= "1" && e.key <= "5") { e.preventDefault(); answer(Number(e.key)); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(state.index - 1); }
    else if (e.key === "ArrowRight" && state.answers[state.index] !== null) { e.preventDefault(); go(state.index + 1); }
  });

  showIntro();
})();
