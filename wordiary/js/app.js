import { fontsReady } from "./fonts.js";
import { toBlob, renderDetail, renderPage, renderSet, setPages, measureCard, F, pad2 } from "./card.js";
import { drawArt, COL } from "./draw.js";
import { buildDrawPrompt, cleanDrawing } from "./ai.js";
import { buildCorrectPrompt, buildRefinePrompt, buildImportPrompt, cleanCorrection, cleanImport, sentenceOf } from "./correct.js";
import { cardFromPicks, defaultPicks, pagesOf, itemCount, normalizeCard, itemsOf, picksOf, addItem, removeItem, carryMine, KINDS } from "./cardmodel.js";
import { SAMPLE_SET, SAMPLE_WORK } from "./sample.js";

const use = (name) => (window.claude && window.claude.use) ? window.claude.use(name) : Promise.resolve(null);
const $ = (id) => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n[k] = v;
    else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return n;
}

const MAX_PICK = 7;
const QUICK = ["더 자연스럽게", "더 짧게", "더 공손하게", "더 들뜬 느낌으로", "사진이랑 같이 보낼 거야", "슬랭 빼고"];
const state = {
  db: null, sample: null, downloads: null,
  entries: [], threads: [], batches: [], threadId: undefined,
  workId: null, local: null,            // local: the example workspace shown when Claude or saving is unavailable
  busy: false, controller: null, drawing: new Set(),
  sel: [], thumbs: new Map(), rendered: new Map(), open: new Set(), confirmDel: null, editing: null,
};

/* ---------------- entries, threads, context ---------------- */
const isDraft = (e) => e.schema === 2 && e.status !== "card";
const hasCard = (e) => !!e.card && !isDraft(e);
const sentOf = (e) => (e.schema === 2 ? sentenceOf(e.versions[e.vi] || e.versions[0], e.which) : (e.card && e.card.en) || "");
function usedCount(e) { return Array.isArray(e.usedIn) ? e.usedIn.length : 0; }

function work() {
  if (state.local) return state.local;
  return state.entries.find((e) => e.id === state.workId) || null;
}
function contextFor(threadId, beforeMs) {
  if (!threadId) return [];
  return state.entries
    .filter((e) => e.threadId === threadId && e.schema === 2 && e.createdAt < beforeMs)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((e) => ({ input: e.input, sent: sentOf(e) }));
}
function currentThreadId() {
  if (state.threadId !== undefined) return state.threadId;
  return state.threads[0] ? state.threads[0].id : null;
}

function renderThreads() {
  const sel = $("thread"); sel.replaceChildren();
  const cur = currentThreadId();
  for (const t of state.threads) sel.append(el("option", { value: t.id, text: t.title || "대화", selected: t.id === cur }));
  sel.append(el("option", { value: "", text: "＋ 새 대화", selected: !cur }));
  sel.disabled = !state.db;
  const n = cur ? contextFor(cur, Infinity).length : 0;
  $("threadNote").textContent = !state.db ? "" : cur
    ? (n ? `이 대화의 앞 문장 ${Math.min(n, 6)}개를 참고해서 고쳐요.` : "이 대화의 첫 문장이에요.")
    : "새 대화로 시작해요. 같은 친구와 이어지는 말은 같은 대화에 넣으면 더 정확해요.";
}

async function ensureThread(text) {
  const cur = currentThreadId();
  if (cur) { state.db.collection("threads").doc(cur).update({ updatedAt: Date.now() }).catch(() => {}); return cur; }
  const ref = state.db.collection("threads").doc();
  const title = text.replace(/\s+/g, " ").trim().slice(0, 24) + (text.trim().length > 24 ? "…" : "");
  await ref.set({ title, createdAt: Date.now(), updatedAt: Date.now() });
  state.threadId = ref.id;
  return ref.id;
}

/* ---------------- Claude calls ---------------- */
function errMsg(e, what) {
  const code = e && e.code;
  return code === "not_granted" ? "Claude 사용을 허용해야 쓸 수 있어요."
    : code === "rate_limited" ? "요청이 많아요. 잠시 후 다시 눌러 주세요."
    : code === "invalid_json" ? "답을 읽지 못했어요. 한 번 더 눌러 주세요."
    : code === "aborted" || (e && e.name === "AbortError") ? "멈췄어요."
    : `${what} 못했어요. 다시 시도해 주세요.`;
}
function setStatus(msg, err = false) {
  const s = $("askStatus"); s.textContent = msg; s.className = "status" + (err ? " err" : "");
}
function setWorkStatus(msg, err = false) {
  const s = $("workStatus"); s.textContent = msg; s.className = "status" + (err ? " err" : "");
}
function setBusy(on, label) {
  state.busy = on;
  $("ask").disabled = on || !state.sample;
  $("refineBtn").disabled = on || !state.sample || !!state.local;
  $("stop").hidden = !on;
  $("askStatus").classList.toggle("pulse", on);
  if (on) setStatus(label);
}

async function ask(ev) {
  ev.preventDefault();
  const text = $("q").value.trim();
  if (!text || state.busy || !state.sample || !state.db) return;
  setBusy(true, "Claude가 고치는 중…");
  state.controller = new AbortController();
  try {
    const threadId = await ensureThread(text);
    const now = Date.now();
    const raw = await state.sample.json(buildCorrectPrompt({ text, context: contextFor(threadId, now) }), { signal: state.controller.signal, cache: false });
    const version = { ...cleanCorrection(raw, text), instruction: "" };
    const ref = state.db.collection("entries").doc();
    const entry = {
      schema: 2, status: "draft", threadId, createdAt: now, input: text.slice(0, 600),
      versions: [version], vi: 0, which: version.recommend, picks: defaultPicks(version), breakAt: 0,
      drawing: null, card: null, usedIn: [],
    };
    await ref.set(entry);
    state.local = null; state.workId = ref.id;
    renderWork();   // the saved entry may already be in state.entries from the snapshot that fired during set()
    $("q").value = "";
    setStatus("");
    $("work").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    setStatus(errMsg(e, "교정하지"), !(e && e.code === "aborted"));
  } finally { setBusy(false); }
}

async function refine(instruction, clarify = false) {
  const w = work();
  if (!w || state.local || state.busy || !state.sample || !instruction.trim()) return;
  setBusy(true, clarify ? "말한 뜻으로 다시 고치는 중…" : "다듬는 중…");
  setWorkStatus(clarify ? "말한 뜻으로 다시 고치는 중…" : "다듬는 중…");
  state.controller = new AbortController();
  try {
    const current = { ...w.versions[w.vi] }; delete current.instruction;
    const request = clarify ? `What I actually meant: ${instruction}. Redo the whole reply for that meaning.` : instruction;
    const raw = await state.sample.json(buildRefinePrompt({ text: w.input, context: contextFor(w.threadId, w.createdAt), current, instruction: request }), { signal: state.controller.signal, cache: false });
    const fresh = { ...cleanCorrection(raw, w.input), instruction: (clarify ? "뜻 바로잡기: " : "") + instruction.trim().slice(0, 60) };
    const { version, picks } = carryMine(w.versions[w.vi], w.picks, fresh, defaultPicks(fresh));
    const versions = [...w.versions, version].slice(-8);
    await saveWork({ versions, vi: versions.length - 1, which: version.recommend, picks, breakAt: 0 });
    $("refineText").value = ""; $("clarifyText").value = ""; $("clarify").hidden = true;
    setWorkStatus("");
  } catch (e) {
    setWorkStatus(errMsg(e, "다듬지"), !(e && e.code === "aborted"));
  } finally { setBusy(false); setStatus(""); }
}

/* drawing: four signage concepts for the sentence; one retry, then the default icon stays */
async function requestDrawing(input) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const out = cleanDrawing(await state.sample.json(buildDrawPrompt(input), { cache: false }));
      if (out.signage) return out;
    } catch (e) {
      if (e && (e.code === "not_granted" || e.code === "rate_limited")) throw e;
    }
  }
  return null;
}
// draws four concepts when the user asks; with a hint all four draw that thing, without one they come from the sentence.
// Asking again with the same hint passes the concepts already shown so Claude tries other takes.
async function drawFor(id, version, previous = null, hint = "") {
  if (!state.sample || !state.db || state.drawing.has(id)) return;
  state.drawing.add(id); renderWork();
  try {
    const sameHint = previous && (previous.hint || "") === hint;
    const avoid = sameHint ? (previous.options || []).map((o) => o.concept).filter(Boolean) : [];
    const out = await requestDrawing({ sentence: sentenceOf(version, version.recommend), meaning: version.meaningKo, scene: hint || previous ? "" : version.scene, avoid, hint });
    if (out) await state.db.collection("entries").doc(id).update({ drawing: { ...out, hint } });
    else if (state.workId === id) setWorkStatus("그림을 그리지 못해서 기본 아이콘을 넣었어요. 다시 그리기를 눌러 보세요.", true);
  } catch (e) {
    if (state.workId === id) setWorkStatus(e && e.code === "rate_limited" ? "요청이 많아 그림을 못 그렸어요. 잠시 후 다시 그리기를 눌러 주세요." : "그림을 그리지 못했어요.", true);
  } finally { state.drawing.delete(id); renderWork(); renderEntries(); }
}
// old cards (before the workspace) can still get a drawn sign
async function drawLegacy(e) {
  if (!state.sample || !state.db || state.drawing.has(e.id)) return;
  state.drawing.add(e.id); renderEntries();
  try {
    const out = await requestDrawing({ sentence: e.card.en, meaning: e.card.ko });
    if (out) await state.db.collection("entries").doc(e.id).update({ card: { ...e.card, sign: { art: out.signage } } });
    else setStatus("그림을 그리지 못했어요. 다시 시도해 주세요.", true);
  } catch (err) { setStatus("그림을 그리지 못했어요. 다시 시도해 주세요.", true); }
  finally { state.drawing.delete(e.id); renderEntries(); }
}

/* ---------------- workspace ---------------- */
let saveTimer = null, pending = {};
// applies the change right away and writes it once the user pauses
function saveWork(patch, { now = true, render = true } = {}) {
  const w = work(); if (!w) return Promise.resolve();
  Object.assign(w, patch);
  if (render) renderWork(); else renderPreview();
  if (state.local || !state.db) return Promise.resolve();
  Object.assign(pending, patch);
  clearTimeout(saveTimer);
  const flush = () => {
    const data = pending; pending = {};
    return state.db.collection("entries").doc(w.id).update(data).catch(() => setWorkStatus("저장하지 못했어요. 다시 시도해 주세요.", true));
  };
  if (now) return flush();
  saveTimer = setTimeout(flush, 500);
  return Promise.resolve();
}

function pickRow(kind, i, item, checked) {
  const id = `pick-${kind}-${i}`;
  const box = el("input", { type: "checkbox", id });
  box.checked = !!checked;
  box.onchange = () => {
    const w = work(); const v = w.versions[w.vi];
    const picks = { ...structuredClone(w.picks), [kind]: [...picksOf(w.picks, kind, itemsOf(v, kind).length)] };
    picks[kind][i] = box.checked;
    saveWork({ picks, breakAt: 0 }, { now: false });
  };
  const text = el("span", {},
    el("span", { class: "en", text: item.en }, item.mine ? el("span", { class: "mine-tag", text: "내가 추가" }) : null),
    item.ko ? el("span", { class: "ko", text: item.ko }) : null,
    item.note ? el("span", { class: "why", text: item.note }) : null);
  const li = el("li", {}, el("label", { for: id }, box, text));
  if (item.mine) {
    li.append(el("button", { type: "button", class: "link danger mine-del", text: "삭제", "aria-label": `${item.en} 삭제`, onclick: () => {
      const w = work(); const next = removeItem(w.versions[w.vi], w.picks, kind, i);
      saveWork({ versions: w.versions.map((v, j) => (j === w.vi ? next.version : v)), picks: next.picks, breakAt: 0 });
    } }));
  }
  return li;
}

// "+ 직접 추가" under each list opens a two-field form; the new item goes into the current version, checked
const KIND_NAME = { points: "표현 포인트", alternatives: "다른 표현", bonus: "유익한 표현" };
function renderAddSlots() {
  document.querySelectorAll(".add-slot").forEach((slot) => {
    const kind = slot.dataset.kind;
    if (slot.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;   // the user is typing in it
    if (slot.dataset.open !== "1") {
      slot.replaceChildren(el("button", { type: "button", class: "link", text: `+ ${KIND_NAME[kind]} 직접 추가`, onclick: () => {
        slot.dataset.open = "1"; renderAddSlots(); const f = document.getElementById(`add-${kind}-en`); if (f) f.focus();
      } }));
      return;
    }
    const en = el("input", { id: `add-${kind}-en`, autocomplete: "off", placeholder: kind === "points" ? "예) bring back memories" : kind === "alternatives" ? "예) It takes me back!" : "예) a trip down memory lane" });
    const ko = el("input", { id: `add-${kind}-ko`, autocomplete: "off", placeholder: "한국어 뜻 (선택)" });
    const form = el("form", { class: "add-form" },
      el("label", { for: en.id, text: "표현" }), en,
      el("label", { for: ko.id, text: "뜻" }), ko,
      el("div", { class: "row" }, el("button", { type: "submit", class: "btn small", text: "추가" }),
        el("button", { type: "button", class: "link", text: "취소", onclick: () => { slot.dataset.open = ""; renderAddSlots(); } })));
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const w = work(); if (!w) return;
      const next = addItem(w.versions[w.vi], w.picks, kind, { en: en.value, ko: ko.value });
      if (!next) { en.focus(); return; }
      slot.dataset.open = "";
      saveWork({ versions: w.versions.map((v, j) => (j === w.vi ? next.version : v)), picks: next.picks, breakAt: 0 });
    };
    slot.replaceChildren(form);
  });
}

function drawSignPreview(w) {
  const cv = $("sign"); const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, cv.width, cv.height);
  const d = w.drawing;
  drawArt(ctx, (d && d.signage) || "chat", 10, 10, cv.width - 20, 12);
}

// the four concepts as small buttons under the big drawing; picking one makes it the card's signage
function renderConcepts(w) {
  const box = $("concepts");
  const opts = (w.drawing && w.drawing.options) || [];
  box.hidden = opts.length < 2;
  if (opts.length < 2) { box.replaceChildren(); return; }
  const pick = w.drawing.pick || 0;
  box.replaceChildren(...opts.map((o, i) => {
    const b = el("button", { type: "button", class: "concept", role: "radio", "aria-checked": i === pick ? "true" : "false", "aria-label": `컨셉 ${i + 1}${o.concept ? ": " + o.concept : ""}` });
    const cv = el("canvas", { width: 120, height: 120, "aria-hidden": "true" });
    drawArt(cv.getContext("2d"), o.art, 6, 6, 108, 13);
    b.append(cv, el("span", { text: o.concept || `컨셉 ${i + 1}` }), o.from ? el("small", { text: `“${o.from}”` }) : null);
    b.onclick = () => saveWork({ drawing: { ...w.drawing, pick: i, signage: o.art } });
    return b;
  }));
}

function renderWork() {
  const w = work();
  $("work").hidden = !w;
  if (!w) { renderDrafts(); return; }
  const v = w.versions[w.vi] || w.versions[0];
  $("workSample").hidden = !state.local;
  $("wInput").textContent = w.input;

  const drawingNow = state.drawing.has(w.id);
  $("drawStatus").textContent = drawingNow ? "Claude가 4가지로 그리는 중…" : "";
  $("drawStatus").classList.toggle("pulse", drawingNow);
  $("redraw").disabled = drawingNow || !state.sample || !!state.local;
  $("redraw").textContent = w.drawing && w.drawing.options && w.drawing.options.length ? "다시 그리기" : "그리기";
  $("hintForm").hidden = !!state.local;
  $("sign").hidden = !(w.drawing && w.drawing.signage);
  if (state.hintFor !== w.id) { state.hintFor = w.id; $("hint").value = (w.drawing && w.drawing.hint) || ""; }
  fontsReady.then(() => drawSignPreview(w));
  renderConcepts(w);

  const tabs = $("versions"); tabs.replaceChildren();
  if (w.versions.length > 1) w.versions.forEach((ver, i) => {
    const b = el("button", { type: "button", role: "tab", "aria-selected": i === w.vi ? "true" : "false", text: i ? ver.instruction || `다듬기 ${i}` : "처음 교정" });
    b.onclick = () => saveWork({ vi: i, which: ver.recommend, picks: defaultPicks(ver), breakAt: 0 });
    tabs.append(b);
  });

  const pick = () => el("span", { class: "pick-tag", text: "추천" });
  $("rClosest").replaceChildren(v.closest, v.recommend === "closest" && v.natural ? pick() : "");
  $("rNatural").replaceChildren(v.natural, v.recommend === "natural" ? pick() : "");
  $("optNatural").hidden = $("orNatural").hidden = !v.natural;
  $("whichClosest").checked = w.which !== "natural" || !v.natural;
  $("whichNatural").checked = w.which === "natural" && !!v.natural;
  $("rMeaning").textContent = v.meaningKo;
  $("rMeaning").hidden = !v.meaningKo;

  $("coveredWrap").hidden = !v.covered.length;
  $("rCovered").replaceChildren(...v.covered.map((c) => el("li", { text: c })));
  $("assumedWrap").hidden = !v.assumed;
  $("rAssumed").textContent = v.assumed ? "이렇게 이해했어: " + v.assumed : "";
  $("clarifyOpen").hidden = !!state.local;

  const rows = (kind) => { const list = itemsOf(v, kind); const checks = picksOf(w.picks, kind, list.length); return list.map((it, i) => pickRow(kind, i, it, checks[i])); };
  $("rPoints").replaceChildren(...rows("points"));
  $("rAlts").replaceChildren(...rows("alternatives"));
  $("rBonus").replaceChildren(...rows("bonus"));
  document.querySelectorAll(".add-slot").forEach((s) => { s.hidden = !!state.local; });
  renderAddSlots();
  $("rRecommend").textContent = v.recommendWhy;

  $("refine").hidden = !!state.local;
  $("refineBtn").disabled = state.busy || !state.sample;
  $("makeCard").textContent = w.status === "card" ? "카드 고치기" : "카드 만들기";
  $("editToggle").textContent = editing() ? "고치기 닫기" : "직접 고치기";
  $("saveVersion").hidden = !w.custom || !!state.local;
  $("resetCustom").hidden = !w.custom;
  $("previewNote").textContent = w.custom ? "직접 고친 카드예요. 위의 체크와 문장 선택은 '체크 기준으로 되돌리기'를 누르면 다시 반영돼요." : "체크한 항목만 카드에 들어가요.";
  renderEditor(w);
  renderCardVersions(w);
  $("makeCard").disabled = !!state.local || !state.db;
  renderPreview();
  renderDrafts();
}

// the card on screen: the user's own edit when there is one, otherwise built from the checked items
function currentCard(w) {
  if (w.custom) {
    const card = { ...w.custom, sign: w.drawing && w.drawing.signage ? { art: w.drawing.signage } : w.custom.sign || null };
    if (w.breakAt) card.breakAt = w.breakAt; else delete card.breakAt;
    return card;
  }
  const v = w.versions[w.vi] || w.versions[0];
  const card = cardFromPicks({ version: v, which: w.which, picks: w.picks, drawing: w.drawing });
  if (w.breakAt) card.breakAt = w.breakAt;
  return card;
}

let previewTimer = null, previewUrls = [];
function renderPreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const w = work(); if (!w) return;
    await fontsReady;
    const card = currentCard(w);
    const total = itemCount(card);
    const fits = measureCard(card).every((m) => m.fits);
    const split = pagesOf(card).length > 1;
    $("overflow").hidden = fits;
    $("splitToggle").hidden = total < 2;
    $("splitToggle").textContent = split ? "한 장으로 합치기" : "두 장으로 나누기";
    $("splitRangeWrap").hidden = !split;
    if (split) {
      const r = $("splitAt"); r.max = String(total - 1); r.value = String(card.breakAt);
      $("splitLabel").textContent = `1장에 항목 ${card.breakAt}개, 2장에 ${total - card.breakAt}개`;
    }
    const blobs = await Promise.all(pagesOf(card).map((pg) => toBlob(renderPage(pg, 0))));
    previewUrls.forEach((u) => URL.revokeObjectURL(u));
    previewUrls = blobs.map((b) => URL.createObjectURL(b));
    $("preview").replaceChildren(...previewUrls.map((u, i) => el("img", { src: u, alt: `카드 미리보기${blobs.length > 1 ? ` ${i + 1}/${blobs.length}` : ""}: ${card.en}` })));
  }, 120);
}

/* ---------------- editing the card by hand ---------------- */
const SECTION_NAME = { point: "표현 포인트", alt: "다른 표현", bonus: "덤" };
const editing = () => !$("cardEdit").hidden;

// rebuilt only when it opens or its shape changes, never while the user is typing in it
function renderEditor(w) {
  const box = $("cardEdit");
  if (!editing() || !w.custom) { box.replaceChildren(); return; }
  if (box.contains(document.activeElement) && box.dataset.for === w.id) return;
  box.dataset.for = w.id;
  const c = w.custom;
  const update = () => saveWork({ custom: c }, { now: false, render: false });
  const field = (id, label, value, onInput, multi = false) => {
    const input = el(multi ? "textarea" : "input", { id, rows: multi ? 2 : undefined });
    input.value = value || "";
    input.oninput = () => { onInput(input.value); update(); };
    return el("label", { class: "field", for: id }, el("span", { text: label }), input);
  };
  const kids = [
    field("ce-ko", "맨 위 한국어 문장", c.ko, (v) => (c.ko = v)),
    field("ce-en", "가운데 영어 문장", c.en, (v) => (c.en = v), true),
  ];
  for (const type of ["point", "alt", "bonus"]) {
    let sec = c.sections.find((s) => s.type === type);
    const group = el("div", { class: "ce-group" }, el("h4", { text: SECTION_NAME[type] }));
    (sec ? sec.items : []).forEach((it, i) => {
      const del = el("button", { type: "button", class: "link danger", text: "빼기", "aria-label": `${SECTION_NAME[type]} ${i + 1} 빼기` });
      del.onclick = () => {
        sec.items.splice(i, 1);
        if (!sec.items.length) c.sections = c.sections.filter((s) => s !== sec);
        box.dataset.for = ""; saveWork({ custom: c, breakAt: 0 }, { now: false });
      };
      group.append(el("div", { class: "ce-item" },
        field(`ce-${type}-${i}-t`, "표현", it.t, (v) => (it.t = v)),
        field(`ce-${type}-${i}-d`, "뜻", it.d, (v) => (it.d = v)),
        del));
    });
    const add = el("button", { type: "button", class: "link", text: `+ ${SECTION_NAME[type]} 추가` });
    add.onclick = () => {
      if (!sec) { sec = { type, items: [] }; c.sections.push(sec); c.sections.sort((a, b) => ["point", "alt", "bonus"].indexOf(a.type) - ["point", "alt", "bonus"].indexOf(b.type)); }
      sec.items.push({ t: "", d: "" });
      box.dataset.for = ""; saveWork({ custom: c, breakAt: 0 }, { now: false });
      setTimeout(() => { const n = document.getElementById(`ce-${type}-${sec.items.length - 1}-t`); if (n) n.focus(); }, 0);
    };
    group.append(add);
    kids.push(group);
  }
  box.replaceChildren(...kids);
}

function renderCardVersions(w) {
  const list = Array.isArray(w.cardVersions) ? w.cardVersions : [];
  $("cardVersions").hidden = !list.length;
  $("cardVersionList").replaceChildren(...list.map((v, i) => {
    const d = new Date(v.savedAt);
    const b = el("button", { type: "button", text: `버전 ${i + 1} · ${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` });
    b.onclick = () => { $("cardEdit").hidden = false; $("cardEdit").dataset.for = ""; saveWork({ custom: structuredClone(v.card), breakAt: v.card.breakAt || 0 }); };
    return b;
  }));
}

async function makeCard() {
  const w = work(); if (!w || state.local || !state.db) return;
  const card = currentCard(w);
  $("makeCard").disabled = true;
  try {
    await saveWork({ card, status: "card" });
    state.workId = null; renderWork();
    setView("cards");
    $("collectTitle").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) { setWorkStatus("카드를 만들지 못했어요. 다시 시도해 주세요.", true); }
  $("makeCard").disabled = false;
}

function renderDrafts() {
  const box = $("drafts");
  const drafts = state.entries.filter((e) => isDraft(e) && e.id !== state.workId).sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  box.hidden = !drafts.length;
  box.replaceChildren(el("span", { class: "kicker", text: "카드로 안 만든 교정" }), ...drafts.map((e) => {
    const open = el("button", { type: "button", class: "open", text: sentOf(e) || e.input, onclick: () => openWork(e.id) });
    const del = el("button", { type: "button", class: "link danger", text: state.confirmDel === e.id ? "한 번 더 누르면 삭제" : "삭제" });
    del.onclick = async () => {
      if (state.confirmDel !== e.id) { state.confirmDel = e.id; renderDrafts(); return; }
      state.confirmDel = null;
      try { await state.db.collection("entries").doc(e.id).delete(); } catch (err) { setStatus("삭제하지 못했어요. 다시 시도해 주세요.", true); }
    };
    return el("div", { class: "draft" }, open, del);
  }));
}

/* ---------------- 기록: corrections already made in another AI, pasted in and tidied by Claude without re-correcting ---------------- */
function records() {
  return state.entries.filter((e) => e.schema === 2 && e.source === "import").sort((a, b) => b.createdAt - a.createdAt);
}

async function importRecords(ev) {
  ev.preventDefault();
  const text = $("importText").value.trim();
  const st = $("importStatus");
  if (!text || state.busy || !state.sample || !state.db) return;
  state.busy = true; $("importBtn").disabled = true;
  st.className = "status pulse"; st.textContent = "Claude가 정리하는 중…";
  try {
    const items = cleanImport(await state.sample.json(buildImportPrompt(text), { cache: false }));
    if (!items.length) throw Object.assign(new Error("empty"), { code: "empty" });
    const now = Date.now(), d = new Date(now);
    const tref = state.db.collection("threads").doc();
    await tref.set({ title: `가져온 기록 · ${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`, createdAt: now, updatedAt: now });
    for (const [i, { input, version }] of items.entries()) {
      await state.db.collection("entries").doc().set({
        schema: 2, status: "draft", source: "import", threadId: tref.id, createdAt: now + i, input,
        versions: [{ ...version, instruction: "" }], vi: 0, which: version.recommend, picks: defaultPicks(version), breakAt: 0,
        drawing: null, card: null, usedIn: [],
      });
    }
    $("importText").value = "";
    st.className = "status"; st.textContent = `${items.length}개를 기록에 저장했어요.`;
  } catch (e) {
    st.className = "status err";
    st.textContent = e && e.code === "empty" ? "붙여 넣은 내용에서 교정을 찾지 못했어요. 내 문장과 답이 함께 들어 있는지 확인해 주세요." : errMsg(e, "정리하지");
  } finally { state.busy = false; $("importBtn").disabled = !state.sample || !state.db; }
}

function renderRecords() {
  const list = records();
  $("recordsEmpty").hidden = list.length > 0;
  $("records").replaceChildren(...list.map((e) => {
    const v = e.versions[e.vi] || e.versions[0];
    return el("li", { class: "record" },
      el("p", { class: "you", text: e.input }),
      el("p", { class: "rec-fix", text: sentOf(e) }),
      v.meaningKo ? el("p", { class: "note", text: v.meaningKo }) : null,
      el("div", { class: "row" },
        el("span", { class: "chip", text: e.status === "card" ? "카드 만듦" : "카드 전" }),
        el("button", { type: "button", class: "link", text: "열어서 카드 만들기", onclick: () => openWork(e.id) })));
  }));
}

/* ---------------- 이미지: every drawn concept; any of them can go onto the open correction ---------------- */
function allImages() {
  const out = [];
  for (const e of state.entries) {
    const opts = (e.drawing && e.drawing.options) || [];
    opts.forEach((o, i) => out.push({ entry: e, option: o, index: i, picked: (e.drawing.pick || 0) === i }));
  }
  return out.sort((a, b) => b.entry.createdAt - a.entry.createdAt || a.index - b.index);
}

function useImage(option) {
  const w = work(); if (!w || state.local) return;
  const d = w.drawing || { hint: "", options: [] };
  const options = [...(d.options || []).filter((o) => JSON.stringify(o.art) !== JSON.stringify(option.art)), { concept: option.concept, from: option.from, art: option.art }].slice(-8);
  saveWork({ drawing: { ...d, options, pick: options.length - 1, signage: option.art } });
  setView("correct");
  $("work").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderImages() {
  const list = allImages();
  const w = state.local ? null : work();
  $("imagesEmpty").hidden = list.length > 0;
  $("imagesNote").textContent = w ? `열려 있는 교정: “${sentOf(w).slice(0, 40)}${sentOf(w).length > 40 ? "…" : ""}” 에 가져다 쓸 수 있어요.` : "지금까지 그린 그림이에요. 교정을 열어 두면 원하는 그림을 가져다 쓸 수 있어요.";
  $("images").replaceChildren(...list.map(({ entry, option, picked }) => {
    const cv = el("canvas", { width: 240, height: 240, "aria-hidden": "true" });
    fontsReady.then(() => drawArt(cv.getContext("2d"), option.art, 12, 12, 216, 13));
    const actions = el("div", { class: "row" });
    if (w && w.id !== entry.id) actions.append(el("button", { type: "button", class: "btn small", text: "열린 교정에 쓰기", onclick: () => useImage(option) }));
    actions.append(el("button", { type: "button", class: "link", text: "원래 교정 열기", onclick: () => openWork(entry.id) }));
    return el("figure", { class: "image-tile" + (picked ? " picked" : "") },
      el("div", { class: "art" }, cv),
      el("figcaption", {},
        el("strong", { text: option.concept || "그림" }),
        picked ? el("span", { class: "chip", text: "카드에 쓰는 중" }) : null,
        el("span", { class: "note", text: sentOf(entry) })),
      actions);
  }));
}

/* ---------------- card library ---------------- */
// newest cards first; cards already in a card set sink below unused ones
function library() {
  return state.entries.filter(hasCard).sort((a, b) => (usedCount(a) > 0) - (usedCount(b) > 0) || b.createdAt - a.createdAt);
}

function renderDots() {
  const n = library().length;
  $("dots").textContent = n ? String(n) : "";
  const r = records().length, im = allImages().length;
  $("countRecords").textContent = r ? String(r) : "";
  $("countImages").textContent = im ? String(im) : "";
}

/* ---------------- menu: 교정 (write and fix) / 카드 (my cards and card sets), kept in the link as #correct or #cards ---------------- */
const VIEWS = { correct: "viewCorrect", records: "viewRecords", images: "viewImages", cards: "viewCards" };
function setView(name, { push = true } = {}) {
  if (!VIEWS[name]) name = "correct";
  for (const [key, id] of Object.entries(VIEWS)) $(id).hidden = key !== name;
  document.querySelectorAll(".nav-item").forEach((b) => (b.dataset.view === name ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  if (name === "records") renderRecords();
  if (name === "images") renderImages();
  if (push && location.hash !== "#" + name) {
    try { history.replaceState(null, "", "#" + name); } catch (e) { location.hash = name; }
  }
}
function openWork(id) {
  state.local = null; state.workId = id;
  setView("correct"); renderWork();
  $("work").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderSelection() {
  state.sel = state.sel.filter((id) => state.entries.some((e) => e.id === id && hasCard(e)));
  const n = state.sel.length;
  $("bundleBar").hidden = n === 0 || !state.db;
  $("clearSel").hidden = n === 0;
  $("selCount").textContent = `${n}개 골랐어요` + (n >= MAX_PICK ? " (최대)" : "");
  $("bundle").textContent = `${n}개를 카드뉴스로 묶기`;
  document.querySelectorAll(".pick").forEach((b) => {
    const i = state.sel.indexOf(b.dataset.id);
    b.setAttribute("aria-pressed", i >= 0 ? "true" : "false");
    b.querySelector(".num").textContent = i >= 0 ? String(i + 1) : "+";
  });
}

function thumbFor(e, img) {
  const key = e.id + ":" + JSON.stringify(e.card);
  const hit = state.thumbs.get(key);
  if (hit) { img.src = hit; return; }
  fontsReady.then(() => toBlob(renderDetail(e.card, 0))).then((blob) => {
    const url = URL.createObjectURL(blob);
    state.thumbs.set(key, url); img.src = url;
  });
}

function renderEntries() {
  const list = library();
  const ul = $("entries"); ul.replaceChildren();
  $("entriesEmpty").hidden = list.length > 0;
  for (const e of list) {
    const card = normalizeCard(e.card);
    const li = el("li", { class: "entry" + (state.editing === e.id ? " editing" : "") });
    const pages = pagesOf(e.card).length;
    const pick = el("button", { type: "button", class: "pick", "data-id": e.id, "aria-label": `${card.ko} / ${card.en} 카드 고르기` });
    const img = el("img", { alt: "" }); thumbFor(e, img);
    pick.append(img, el("span", { class: "num", "aria-hidden": "true" }));
    pick.onclick = () => {
      const i = state.sel.indexOf(e.id);
      if (i >= 0) state.sel.splice(i, 1);
      else if (state.sel.length < MAX_PICK) state.sel.push(e.id);
      renderSelection();
    };
    li.append(pick);
    const meta = [pages > 1 ? "2장으로 나눔" : "", usedCount(e) ? `카드뉴스 ${usedCount(e)}개에 들어감` : ""].filter(Boolean).join(" · ");
    if (meta) li.append(el("span", { class: "used", text: meta }));

    const actions = el("div", { class: "row" });
    if (e.schema === 2) {
      actions.append(el("button", { type: "button", class: "link", text: "다시 편집", onclick: () => openWork(e.id) }));
    } else {
      actions.append(el("button", { type: "button", class: "link", text: state.editing === e.id ? "닫기" : "고치기", onclick: () => { state.editing = state.editing === e.id ? null : e.id; renderEntries(); } }));
      const drawing = state.drawing.has(e.id);
      actions.append(el("button", { type: "button", class: "link", text: drawing ? "그리는 중…" : "그림 그리기", disabled: drawing || !state.sample, onclick: () => drawLegacy(e) }));
    }
    const delBtn = el("button", { type: "button", class: "link danger", text: state.confirmDel === e.id ? "한 번 더 누르면 삭제" : "삭제" });
    delBtn.onclick = async () => {
      if (state.confirmDel !== e.id) { state.confirmDel = e.id; renderEntries(); return; }
      state.confirmDel = null;
      try { await state.db.collection("entries").doc(e.id).delete(); } catch (err) { setStatus("삭제하지 못했어요. 다시 시도해 주세요.", true); }
    };
    actions.append(delBtn); li.append(actions);

    if (state.editing === e.id) {
      const form = el("form", { class: "edit" });
      const field = (id, label, value) => { const i = el("input", { id }); i.value = value; form.append(el("label", { for: id, text: label }), i); return i; };
      const koIn = field(`ko-${e.id}`, "카드 맨 위 한국어 문장", e.card.ko);
      const enIn = field(`en-${e.id}`, "영어 문장", e.card.en);
      form.append(el("button", { class: "btn", type: "submit", text: "저장" }));
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const next = { ...e.card, ko: koIn.value.trim() || e.card.ko, en: enIn.value.trim() || e.card.en };
        try { await state.db.collection("entries").doc(e.id).update({ card: next }); state.editing = null; renderEntries(); }
        catch (err) { setStatus("저장하지 못했어요. 다시 시도해 주세요.", true); }
      };
      li.append(form);
    }
    ul.append(li);
  }
  renderDots();
  renderSelection();
}

/* ---------------- card sets ---------------- */
function fmtDate(ms) { const d = new Date(ms); return `${d.getMonth() + 1}월 ${d.getDate()}일`; }

async function renderBatches(list, { sample = false } = {}) {
  const box = $("batches"); box.replaceChildren();
  if (!list.length) {
    box.append(el("p", { class: "empty", text: "내 카드에서 원하는 카드를 골라 묶으면 카드뉴스가 여기에 생겨요." }));
    return;
  }
  list.forEach((b, bi) => {
    const wrap = el("article", { class: "batch" });
    const title = el("div", { class: "section-title" }, el("h3", { text: `${fmtDate(b.createdAt)} · 표현 ${b.pages.length}개` }));
    if (sample) title.append(el("span", { class: "sample-tag", text: "예시" }));
    wrap.append(title);
    const grid = el("div", { class: "grid" });
    if (!(bi === 0 || state.open.has(b.id))) {
      wrap.append(el("button", { type: "button", class: "ghost", text: "카드 보기", onclick: () => { state.open.add(b.id); renderBatches(list, { sample }); } }));
    } else {
      const loading = el("p", { class: "note pulse", text: "카드 그리는 중…" });
      wrap.append(loading, grid);
      fillGrid(b, grid, loading, wrap);
    }
    box.append(wrap);
  });
}

async function fillGrid(b, grid, loading, wrap) {
  const key = b.id + ":" + (b.updatedAt || b.createdAt);
  let blobs = state.rendered.get(key);
  if (!blobs) { blobs = await renderSet(b.pages); state.rendered.set(key, blobs); }
  loading.remove();
  const stamp = new Date(b.createdAt);
  const base = `cards-${stamp.getFullYear()}${pad2(stamp.getMonth() + 1)}${pad2(stamp.getDate())}`;
  const pages = setPages(b.pages);
  blobs.forEach((blob, i) => {
    const pg = i ? pages[i - 1] : null;
    const alt = i === 0 ? "표지: 한국어 문장 목록" : `${pg.idx}번 표현 카드${pg.page.parts > 1 ? ` (${pg.page.part}/${pg.page.parts})` : ""}: ${pg.page.card.en}`;
    const fig = el("figure", {}, el("img", { src: URL.createObjectURL(blob), alt }));
    if (state.downloads) fig.append(el("button", { type: "button", class: "link", text: "저장", onclick: (ev) => saveFiles([[`${base}-${pad2(i + 1)}.png`, blob]], ev.currentTarget) }));
    grid.append(fig);
  });
  if (state.downloads) {
    wrap.append(el("button", { type: "button", class: "btn", text: `${blobs.length}장 모두 저장`, onclick: (ev) => saveFiles(blobs.map((bl, i) => [`${base}-${pad2(i + 1)}.png`, bl]), ev.currentTarget) }));
  }
}

async function saveFiles(files, btn) {
  const label = btn.textContent;
  btn.disabled = true;
  try {
    for (const [filename, data] of files) await state.downloads.save({ filename, data });
    btn.textContent = "저장했어요";
  } catch (e) {
    btn.textContent = e && e.code === "declined" ? label : "저장할 수 없어요";
  } finally {
    btn.disabled = false;
    setTimeout(() => { btn.textContent = label; }, 2500);
  }
}

async function makeBatch(entries) {
  if (!state.db || !entries.length) return;
  const ref = state.db.collection("batches").doc();
  await ref.set({ createdAt: Date.now(), pages: entries.map((e) => e.card), entryIds: entries.map((e) => e.id) });
  for (const e of entries) {
    await state.db.collection("entries").doc(e.id).update({ usedIn: [...(Array.isArray(e.usedIn) ? e.usedIn : []), ref.id] });
  }
}

/* ---------------- boot ---------------- */
$("composer").addEventListener("submit", ask);
document.querySelectorAll(".nav-item").forEach((t) => { t.onclick = () => setView(t.dataset.view); });
$("importForm").addEventListener("submit", importRecords);
window.addEventListener("hashchange", () => setView(location.hash.slice(1), { push: false }));
setView(location.hash.slice(1), { push: false });
$("stop").onclick = () => state.controller && state.controller.abort();
$("thread").onchange = () => { state.threadId = $("thread").value || null; renderThreads(); };
$("whichClosest").onchange = () => saveWork({ which: "closest" }, { now: false });
$("whichNatural").onchange = () => saveWork({ which: "natural" }, { now: false });
$("hintForm").onsubmit = (ev) => {
  ev.preventDefault();
  const w = work(); if (!w) return;
  drawFor(w.id, w.versions[w.vi], w.drawing, $("hint").value.replace(/\s+/g, " ").trim().slice(0, 80));
};
$("clarifyOpen").onclick = () => { $("clarify").hidden = !$("clarify").hidden; if (!$("clarify").hidden) $("clarifyText").focus(); };
$("clarify").onsubmit = (ev) => { ev.preventDefault(); refine($("clarifyText").value, true); };
$("refine").onsubmit = (ev) => { ev.preventDefault(); refine($("refineText").value); };
$("quick").replaceChildren(...QUICK.map((q) => el("button", { type: "button", text: q, onclick: () => refine(q) })));
$("splitToggle").onclick = () => {
  const w = work(); if (!w) return;
  const total = itemCount(currentCard(w));
  saveWork({ breakAt: w.breakAt ? 0 : Math.ceil(total / 2) }, { now: false });
};
$("splitAt").oninput = () => saveWork({ breakAt: Number($("splitAt").value) }, { now: false });
$("makeCard").onclick = makeCard;
$("editToggle").onclick = () => {
  const w = work(); if (!w) return;
  const open = !editing();
  $("cardEdit").hidden = !open; $("cardEdit").dataset.for = "";
  if (open && !w.custom) {
    const card = currentCard(w); delete card.breakAt;
    saveWork({ custom: card });
  } else renderWork();
  if (open) setTimeout(() => $("ce-ko") && $("ce-ko").focus(), 0);
};
$("resetCustom").onclick = () => { $("cardEdit").hidden = true; saveWork({ custom: null, breakAt: 0 }); };
$("saveVersion").onclick = async () => {
  const w = work(); if (!w || !w.custom) return;
  const list = [...(Array.isArray(w.cardVersions) ? w.cardVersions : []), { savedAt: Date.now(), card: currentCard(w) }].slice(-10);
  await saveWork({ cardVersions: list });
  setWorkStatus(`버전 ${list.length}로 저장했어요.`);
  setTimeout(() => setWorkStatus(""), 2500);
};
$("closeWork").onclick = () => { state.workId = null; state.local = null; $("cardEdit").hidden = true; renderWork(); };
$("copy").onclick = () => {
  const w = work(); if (!w) return;
  const t = sentOf(w);
  const done = () => { $("copy").textContent = "복사했어요"; setTimeout(() => ($("copy").textContent = "고른 문장 복사"), 1800); };
  const fallback = () => { const n = $(w.which === "natural" ? "rNatural" : "rClosest"); const r = document.createRange(); r.selectNodeContents(n); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  try { navigator.clipboard.writeText(t).then(done).catch(fallback); } catch (e) { fallback(); }
};
$("clearSel").onclick = () => { state.sel = []; renderSelection(); };
$("bundle").onclick = async () => {
  const picked = state.sel.map((id) => state.entries.find((e) => e.id === id)).filter(Boolean);
  if (!picked.length) return;
  $("bundle").disabled = true; $("bundle").textContent = "묶는 중…";
  try {
    await makeBatch(picked);
    state.sel = [];
    $("setsTitle").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) { setStatus("카드뉴스를 만들지 못했어요. 다시 시도해 주세요.", true); }
  $("bundle").disabled = false;
  renderSelection();
};

$("ask").disabled = true;
renderThreads();
renderEntries();
renderBatches([]);
renderWork();

use("sample").then((s) => {
  state.sample = s;
  $("ask").disabled = !s || !state.db;
  $("importBtn").disabled = !s || !state.db;
  if (!s) $("composerNote").textContent = "이 화면에서는 Claude를 쓸 수 없어 교정할 수 없어요. claude.ai에서 열어 주세요.";
  renderWork(); renderEntries();
});
use("downloads").then((d) => { state.downloads = d; if (state.batches.length) renderBatches(state.batches); });
use("db").then((db) => {
  state.db = db;
  $("ask").disabled = !db || !state.sample;
  $("importBtn").disabled = !db || !state.sample;
  if (!db) {
    state.local = structuredClone(SAMPLE_WORK);
    renderWork(); renderThreads();
    renderBatches([{ id: "sample", createdAt: Date.now(), pages: SAMPLE_SET }], { sample: true });
    return;
  }
  const timer = setTimeout(() => setStatus("저장된 표현을 불러오는 데 오래 걸려요.", true), 10000);
  db.collection("entries").onSnapshot((snap) => {
    clearTimeout(timer);
    const local = work();
    state.entries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    // keep edits the user made in the last half second from being overwritten by an older snapshot
    if (local && local.id && Object.keys(pending).length) Object.assign(state.entries.find((e) => e.id === local.id) || {}, pending);
    renderEntries(); renderWork(); renderThreads();
    if (!$("viewRecords").hidden) renderRecords();
    if (!$("viewImages").hidden) renderImages();
  }, () => setStatus("모은 표현을 불러오지 못했어요.", true));
  db.collection("threads").onSnapshot((snap) => {
    state.threads = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    renderThreads();
  }, () => {});
  db.collection("batches").onSnapshot((snap) => {
    clearTimeout(timer);
    const next = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt - a.createdAt);
    const sig = next.map((b) => b.id + ":" + (b.updatedAt || b.createdAt)).join("|");
    if (sig === state.batchSig) return;
    state.batchSig = sig; state.batches = next;
    renderBatches(next);
  }, () => setStatus("카드뉴스를 불러오지 못했어요.", true));
});
