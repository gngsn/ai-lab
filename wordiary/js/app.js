import { fontsReady } from "./fonts.js";
import { toBlob, renderDetail, renderPage, renderSet, setPages, measureCard, pad2 } from "./card.js";
import { drawArt } from "./draw.js";
import { buildDrawPrompt, cleanDrawing, clampCount } from "./ai.js";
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
const short = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s);

const MAX_PICK = 7;
const QUICK = ["더 자연스럽게", "더 짧게", "더 공손하게", "더 들뜬 느낌으로", "사진이랑 같이 보낼 거야", "슬랭 빼고"];
const KIND_NAME = { points: "표현 포인트", alternatives: "다른 표현", bonus: "유익한 표현" };
const state = {
  db: null, sample: null, downloads: null,
  entries: [], images: [], threads: [], batches: [], threadId: undefined,
  workId: null,          // the correction open in 교정
  cardId: null,          // the record open in 카드 만들기
  pendingImage: null,    // an image chosen in 이미지 before a record was picked
  local: null,           // the example shown when Claude or saving is unavailable
  recTab: "correct",
  busy: false, drawingBusy: false, controller: null,
  sel: [], thumbs: new Map(), rendered: new Map(), open: new Set(), confirmDel: null, editing: null,
};

/* ---------------- what an entry is ---------------- */
// entries hold corrections and records; a record is a correction saved with "기록에 저장", or one recorded separately
const allEntries = () => (state.local ? [state.local, ...state.entries] : state.entries);
const isV2 = (e) => e.schema === 2;
const isSeparate = (e) => isV2(e) && (e.source === "import" || e.source === "manual");
// cards made before 기록 existed count as records too
const isRecord = (e) => isV2(e) && (e.recorded || isSeparate(e) || e.status === "card");
const isDraft = (e) => isV2(e) && !isRecord(e);
const hasCard = (e) => !!e.card && (!isV2(e) || e.status === "card");
const versionOf = (e) => e.versions[e.vi] || e.versions[0];
const sentOf = (e) => (isV2(e) ? sentenceOf(versionOf(e), e.which) : (e.card && e.card.en) || "");
function usedCount(e) { return Array.isArray(e.usedIn) ? e.usedIn.length : 0; }
const byNewest = (a, b) => b.createdAt - a.createdAt;
const findEntry = (id) => allEntries().find((e) => e.id === id) || null;

function records(kind) {
  return allEntries().filter((e) => isRecord(e) && (kind === "separate" ? isSeparate(e) : kind === "correct" ? !isSeparate(e) : true)).sort(byNewest);
}

/* ---------------- saving: change the entry on screen right away, write it when the user pauses ---------------- */
const pendingBy = new Map(), timerBy = new Map();
function saveEntry(e, patch, { now = true, after } = {}) {
  if (!e) return Promise.resolve();
  Object.assign(e, patch);
  if (after) after();
  if (!state.db || e === state.local) return Promise.resolve();
  pendingBy.set(e.id, Object.assign(pendingBy.get(e.id) || {}, patch));
  clearTimeout(timerBy.get(e.id));
  const flush = () => {
    const data = pendingBy.get(e.id); pendingBy.delete(e.id);
    return data ? state.db.collection("entries").doc(e.id).update(data).catch(() => setStatus("저장하지 못했어요. 다시 시도해 주세요.", true)) : Promise.resolve();
  };
  if (now) return flush();
  timerBy.set(e.id, setTimeout(flush, 500));
  return Promise.resolve();
}

/* ---------------- threads and context ---------------- */
function work() { return state.workId ? findEntry(state.workId) : null; }
function contextFor(threadId, beforeMs) {
  if (!threadId) return [];
  return state.entries
    .filter((e) => e.threadId === threadId && isV2(e) && e.createdAt < beforeMs)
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
  const title = short(text.replace(/\s+/g, " ").trim(), 24);
  await ref.set({ title, createdAt: Date.now(), updatedAt: Date.now() });
  state.threadId = ref.id;
  return ref.id;
}

/* ---------------- status lines ---------------- */
function errMsg(e, what) {
  const code = e && e.code;
  return code === "not_granted" ? "Claude 사용을 허용해야 쓸 수 있어요."
    : code === "rate_limited" ? "요청이 많아요. 잠시 후 다시 눌러 주세요."
    : code === "invalid_json" ? "답을 읽지 못했어요. 한 번 더 눌러 주세요."
    : code === "aborted" || (e && e.name === "AbortError") ? "멈췄어요."
    : `${what} 못했어요. 다시 시도해 주세요.`;
}
function say(id, msg, err = false, pulse = false) {
  const s = $(id); s.textContent = msg; s.className = "status" + (err ? " err" : "") + (pulse ? " pulse" : "");
}
const setStatus = (msg, err) => say("askStatus", msg, err);
const setWorkStatus = (msg, err) => say("workStatus", msg, err);
function setBusy(on, label) {
  state.busy = on;
  $("ask").disabled = on || !state.sample || !state.db;
  $("refineBtn").disabled = on || !state.sample || !!state.local;
  $("stop").hidden = !on;
  $("askStatus").classList.toggle("pulse", on);
  if (on) setStatus(label);
}

/* ================= 교정 ================= */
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
    await ref.set({
      schema: 2, source: "correct", status: "draft", recorded: false, threadId, createdAt: now, input: text.slice(0, 600),
      versions: [version], vi: 0, which: version.recommend, picks: defaultPicks(version), breakAt: 0,
      image: null, card: null, usedIn: [],
    });
    state.workId = ref.id;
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
  if (!w || w === state.local || state.busy || !state.sample || !instruction.trim()) return;
  setBusy(true, clarify ? "말한 뜻으로 다시 고치는 중…" : "다듬는 중…");
  setWorkStatus(clarify ? "말한 뜻으로 다시 고치는 중…" : "다듬는 중…");
  state.controller = new AbortController();
  try {
    const current = { ...versionOf(w) }; delete current.instruction;
    const request = clarify ? `What I actually meant: ${instruction}. Redo the whole reply for that meaning.` : instruction;
    const raw = await state.sample.json(buildRefinePrompt({ text: w.input, context: contextFor(w.threadId, w.createdAt), current, instruction: request }), { signal: state.controller.signal, cache: false });
    const fresh = { ...cleanCorrection(raw, w.input), instruction: (clarify ? "뜻 바로잡기: " : "") + instruction.trim().slice(0, 60) };
    const { version, picks } = carryMine(versionOf(w), w.picks, fresh, defaultPicks(fresh));
    const versions = [...w.versions, version].slice(-8);
    await saveWork({ versions, vi: versions.length - 1, which: version.recommend, picks, breakAt: 0, custom: null });
    $("refineText").value = ""; $("clarifyText").value = ""; $("clarify").hidden = true;
    setWorkStatus("");
  } catch (e) {
    setWorkStatus(errMsg(e, "다듬지"), !(e && e.code === "aborted"));
  } finally { setBusy(false); setStatus(""); }
}

const saveWork = (patch, { now = true } = {}) => saveEntry(work(), patch, { now, after: () => { renderWork(); renderCounts(); } });

// a row in a correction's list; your own items carry "내가 추가" and can be deleted
function itemRow(kind, i, item) {
  const li = el("li", {}, el("div", { class: "item" },
    el("span", { class: "en", text: item.en }, item.mine ? el("span", { class: "mine-tag", text: "내가 추가" }) : null),
    item.ko ? el("span", { class: "ko", text: item.ko }) : null,
    item.note ? el("span", { class: "why", text: item.note }) : null));
  if (item.mine && work() !== state.local) {
    li.append(el("button", { type: "button", class: "link danger mine-del", text: "삭제", "aria-label": `${item.en} 삭제`, onclick: () => {
      const w = work(); const next = removeItem(versionOf(w), w.picks, kind, i);
      saveWork({ versions: w.versions.map((v, j) => (j === w.vi ? next.version : v)), picks: next.picks, breakAt: 0 });
    } }));
  }
  return li;
}

// "+ 직접 추가" under each list opens a two-field form; the new item goes into the current version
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
      const next = addItem(versionOf(w), w.picks, kind, { en: en.value, ko: ko.value });
      if (!next) { en.focus(); return; }
      slot.dataset.open = "";
      saveWork({ versions: w.versions.map((v, j) => (j === w.vi ? next.version : v)), picks: next.picks, breakAt: 0 });
    };
    slot.replaceChildren(form);
  });
}

function renderWork() {
  const w = work();
  $("work").hidden = !w;
  renderDrafts();
  if (!w) return;
  const v = versionOf(w);
  const isSample = w === state.local;
  $("workSample").hidden = !isSample;
  $("wInput").textContent = w.input;

  const tabs = $("versions"); tabs.replaceChildren();
  if (w.versions.length > 1) w.versions.forEach((ver, i) => {
    const b = el("button", { type: "button", role: "tab", "aria-selected": i === w.vi ? "true" : "false", text: i ? ver.instruction || `다듬기 ${i}` : "처음 교정" });
    b.onclick = () => saveWork({ vi: i, which: ver.recommend, picks: defaultPicks(ver), breakAt: 0, custom: null });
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
  $("clarifyOpen").hidden = isSample;

  $("rPoints").replaceChildren(...itemsOf(v, "points").map((it, i) => itemRow("points", i, it)));
  $("rAlts").replaceChildren(...itemsOf(v, "alternatives").map((it, i) => itemRow("alternatives", i, it)));
  $("rBonus").replaceChildren(...itemsOf(v, "bonus").map((it, i) => itemRow("bonus", i, it)));
  document.querySelectorAll(".add-slot").forEach((s) => { s.hidden = isSample; });
  renderAddSlots();
  $("rRecommend").textContent = v.recommendWhy;

  $("refine").hidden = isSample;
  $("refineBtn").disabled = state.busy || !state.sample;
  const recorded = isRecord(w);
  $("recordBtn").textContent = recorded ? "기록됨 ✓" : "기록에 저장";
  $("recordBtn").disabled = recorded || isSample || !state.db;
  $("recordNote").replaceChildren(...(recorded ? [
    "기록에 저장돼 있어요. 여기서 고친 내용은 기록에도 그대로 반영돼요. ",
    el("button", { type: "button", class: "link", text: "이 기록으로 카드 만들기", onclick: () => openCard(w.id) }),
  ] : ["저장하지 않아도 아래 '최근 교정'에 남아 있어요."]));
}

function renderDrafts() {
  const box = $("drafts");
  const drafts = state.entries.filter((e) => isDraft(e) && e.id !== state.workId).sort(byNewest).slice(0, 5);
  box.hidden = !drafts.length;
  box.replaceChildren(el("span", { class: "kicker", text: "최근 교정 (기록에 저장 안 함)" }), ...drafts.map((e) => {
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

/* ================= 기록 ================= */
async function addManual(ev) {
  ev.preventDefault();
  const en = $("mEn").value.trim();
  if (!en || !state.db) { $("mEn").focus(); return; }
  const version = { ...cleanCorrection({ closest: en, meaningKo: $("mKo").value }, en), instruction: "" };
  try {
    await state.db.collection("entries").doc().set({
      schema: 2, source: "manual", status: "draft", recorded: true, threadId: null, createdAt: Date.now(),
      input: ($("mInput").value.trim() || en).slice(0, 600),
      versions: [version], vi: 0, which: "closest", picks: defaultPicks(version), breakAt: 0, image: null, card: null, usedIn: [],
    });
    $("mEn").value = ""; $("mKo").value = ""; $("mInput").value = "";
    say("manualStatus", "기록했어요.");
    setTimeout(() => say("manualStatus", ""), 2500);
  } catch (e) { say("manualStatus", "기록하지 못했어요. 다시 시도해 주세요.", true); }
}

async function importRecords(ev) {
  ev.preventDefault();
  const text = $("importText").value.trim();
  if (!text || state.busy || !state.sample || !state.db) return;
  state.busy = true; $("importBtn").disabled = true;
  say("importStatus", "Claude가 정리하는 중…", false, true);
  try {
    const items = cleanImport(await state.sample.json(buildImportPrompt(text), { cache: false }));
    if (!items.length) throw Object.assign(new Error("empty"), { code: "empty" });
    const now = Date.now(), d = new Date(now);
    const tref = state.db.collection("threads").doc();
    await tref.set({ title: `가져온 기록 · ${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`, createdAt: now, updatedAt: now });
    for (const [i, { input, version }] of items.entries()) {
      await state.db.collection("entries").doc().set({
        schema: 2, source: "import", status: "draft", recorded: true, threadId: tref.id, createdAt: now + i, input,
        versions: [{ ...version, instruction: "" }], vi: 0, which: version.recommend, picks: defaultPicks(version), breakAt: 0,
        image: null, card: null, usedIn: [],
      });
    }
    $("importText").value = "";
    say("importStatus", `${items.length}개를 기록했어요.`);
  } catch (e) {
    say("importStatus", e && e.code === "empty" ? "붙여 넣은 내용에서 교정을 찾지 못했어요. 내 문장과 답이 함께 들어 있는지 확인해 주세요." : errMsg(e, "정리하지"), true);
  } finally { state.busy = false; $("importBtn").disabled = !state.sample || !state.db; }
}

function recordRow(e) {
  const v = versionOf(e);
  const sourceName = e.source === "import" ? "다른 AI에서 가져옴" : e.source === "manual" ? "직접 기록" : "교정";
  const actions = el("div", { class: "row" },
    el("span", { class: "chip", text: hasCard(e) ? "카드 있음" : "카드 전" }),
    el("button", { type: "button", class: "link", text: hasCard(e) ? "카드 고치기" : "카드 만들기", onclick: () => openCard(e.id) }),
    e === state.local ? null : el("button", { type: "button", class: "link", text: "교정 화면에서 열기", onclick: () => openWork(e.id) }));
  if (e !== state.local) {
    const del = el("button", { type: "button", class: "link danger", text: state.confirmDel === e.id ? "한 번 더 누르면 삭제" : (isSeparate(e) ? "삭제" : "기록에서 빼기") });
    del.onclick = async () => {
      if (state.confirmDel !== e.id) { state.confirmDel = e.id; renderRecords(); return; }
      state.confirmDel = null;
      try {
        if (isSeparate(e)) await state.db.collection("entries").doc(e.id).delete();
        else await saveEntry(e, { recorded: false }, { after: renderAll });
      } catch (err) { setStatus("지우지 못했어요. 다시 시도해 주세요.", true); }
    };
    actions.append(del);
  }
  return el("li", { class: "record" },
    el("p", { class: "you", text: e.input }),
    el("p", { class: "rec-fix", text: sentOf(e) }),
    v.meaningKo ? el("p", { class: "note", text: v.meaningKo }) : null,
    el("p", { class: "rec-src", text: sourceName }),
    actions);
}

function renderRecords() {
  for (const [kind, list, empty] of [["correct", "recordsCorrect", "recordsCorrectEmpty"], ["separate", "recordsSeparate", "recordsSeparateEmpty"]]) {
    const rows = records(kind);
    $(empty).hidden = rows.length > 0;
    $(list).replaceChildren(...rows.map(recordRow));
  }
  $("recPaneCorrect").hidden = state.recTab !== "correct";
  $("recPaneSeparate").hidden = state.recTab !== "separate";
  $("recTabCorrect").setAttribute("aria-selected", state.recTab === "correct" ? "true" : "false");
  $("recTabSeparate").setAttribute("aria-selected", state.recTab === "separate" ? "true" : "false");
}

/* ================= 이미지 ================= */
// images drawn here live in their own collection; drawings made before this page existed are read from their entries
function allImages() {
  const out = state.images.map((im) => ({ ...im, kind: "image" }));
  for (const e of allEntries()) {
    ((e.drawing && e.drawing.options) || []).forEach((o, i) => out.push({ id: `${e.id}#${i}`, kind: "old", art: o.art, concept: o.concept, from: o.from, recordId: e.id, createdAt: e.createdAt - i }));
  }
  return out.sort(byNewest);
}

function recordOptions(select, selected, emptyLabel) {
  const list = records();
  select.replaceChildren(el("option", { value: "", text: emptyLabel }),
    ...list.map((e) => el("option", { value: e.id, text: short(sentOf(e) || e.input, 60) + (hasCard(e) ? "  · 카드 있음" : ""), selected: e.id === selected })));
}

async function drawImages(ev) {
  ev.preventDefault();
  const hint = $("imgHint").value.replace(/\s+/g, " ").trim().slice(0, 80);
  const rec = findEntry($("imgRecord").value);
  if ((!hint && !rec) || state.drawingBusy || !state.sample || !state.db) {
    if (!hint && !rec) say("imgStatus", "그릴 것을 적거나 기록을 골라 주세요.", true);
    return;
  }
  const count = imgCount();
  state.drawingBusy = true; $("imgBtn").disabled = true;
  say("imgStatus", `Claude가 ${count}개 그리는 중…`, false, true);
  try {
    const v = rec ? versionOf(rec) : null;
    // asking again for the same thing passes what was already drawn so Claude tries other takes
    const avoid = state.images.filter((im) => (im.hint || "") === hint && (im.recordId || "") === (rec ? rec.id : "")).map((im) => im.concept).filter(Boolean).slice(0, 12);
    const input = { sentence: rec ? sentOf(rec) : hint, meaning: v ? v.meaningKo : "", scene: !hint && v ? v.scene : "", avoid, hint, count };
    let out = null;
    for (let attempt = 0; attempt < 2 && !out; attempt++) {
      try { const r = cleanDrawing(await state.sample.json(buildDrawPrompt(input), { cache: false }), count); if (r.options.length) out = r; }
      catch (e) { if (e && (e.code === "not_granted" || e.code === "rate_limited")) throw e; }
    }
    if (!out) throw Object.assign(new Error("none"), { code: "none" });
    const now = Date.now(), batchId = "b" + now;
    for (const [i, o] of out.options.entries()) {
      await state.db.collection("images").doc().set({ createdAt: now - i, batchId, hint, recordId: rec ? rec.id : null, concept: o.concept, from: o.from, art: o.art });
    }
    state.lastBatch = batchId;
    say("imgStatus", `${out.options.length}개를 그렸어요${out.options.length < count ? ` (${count - out.options.length}개는 제대로 그려지지 않아 뺐어요)` : ""}. 아래에서 카드에 쓸 이미지를 골라요.`);
  } catch (e) {
    say("imgStatus", e && e.code === "none" ? "그림을 그리지 못했어요. 힌트를 조금 바꿔서 다시 해 보세요." : errMsg(e, "그리지"), true);
  } finally { state.drawingBusy = false; $("imgBtn").disabled = !state.sample || !state.db; }
}

const imgCount = () => clampCount((document.querySelector('input[name="imgCount"]:checked') || {}).value);

function useImageForCard(im) {
  const img = { id: im.id, art: im.art, concept: im.concept || "" };
  const t = target();
  if (t) saveTarget({ image: img });
  else state.pendingImage = img;
  setView("cards");
  $("builder").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderImages() {
  recordOptions($("imgRecord"), $("imgRecord").value, "기록 없이 그리기");
  const list = allImages();
  $("imagesEmpty").hidden = list.length > 0;
  $("imagesNote").textContent = list.length ? "이미지를 골라 카드 만들기로 보낼 수 있어요." : "";
  $("images").replaceChildren(...list.map((im) => {
    const cv = el("canvas", { width: 240, height: 240, "aria-hidden": "true" });
    fontsReady.then(() => drawArt(cv.getContext("2d"), im.art, 12, 12, 216, 13));
    const rec = im.recordId ? findEntry(im.recordId) : null;
    const usedBy = allEntries().filter((e) => e.image && e.image.id === im.id).length;
    const actions = el("div", { class: "row" }, el("button", { type: "button", class: "btn small", text: "카드에 쓰기", onclick: () => useImageForCard(im) }));
    if (im.kind === "image" && state.db) {
      const del = el("button", { type: "button", class: "link danger", text: state.confirmDel === im.id ? "한 번 더 누르면 삭제" : "삭제" });
      del.onclick = async () => {
        if (state.confirmDel !== im.id) { state.confirmDel = im.id; renderImages(); return; }
        state.confirmDel = null;
        try { await state.db.collection("images").doc(im.id).delete(); } catch (e) { say("imgStatus", "지우지 못했어요.", true); }
      };
      actions.append(del);
    }
    return el("figure", { class: "image-tile" + (im.batchId && im.batchId === state.lastBatch ? " fresh" : "") },
      el("div", { class: "art" }, cv),
      el("figcaption", {},
        el("strong", { text: im.concept || "그림" }),
        im.hint ? el("span", { class: "note", text: `힌트: ${im.hint}` }) : null,
        rec ? el("span", { class: "note", text: `기록: ${short(sentOf(rec), 50)}` }) : null,
        usedBy ? el("span", { class: "chip", text: `카드 ${usedBy}장에 씀` }) : null),
      actions);
  }));
}

/* ================= 카드: record + image → card ================= */
function target() { return state.cardId ? findEntry(state.cardId) : null; }
const saveTarget = (patch, { now = true, render = true } = {}) =>
  saveEntry(target(), patch, { now, after: render ? () => { renderBuilder(); renderCounts(); } : renderPreview });

// the image on the card: the one picked here, or a drawing picked on the old correction screen
function imageOf(t) {
  if (t.image) return t.image;
  if (t.image === undefined && t.drawing && t.drawing.signage) return { id: `${t.id}#${t.drawing.pick || 0}`, art: t.drawing.signage, concept: "" };
  return null;
}

function currentCard(t) {
  const img = imageOf(t);
  if (t.custom) {
    const card = { ...t.custom, sign: img ? { art: img.art } : null };
    if (t.breakAt) card.breakAt = t.breakAt; else delete card.breakAt;
    return card;
  }
  const card = cardFromPicks({ version: versionOf(t), which: t.which, picks: t.picks, drawing: img ? { signage: img.art } : null });
  if (t.breakAt) card.breakAt = t.breakAt;
  return card;
}

function openCard(id) {
  state.cardId = id; state.editing = null;
  $("cardEdit").hidden = true;
  setView("cards");
  renderBuilder();
  $("builder").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderBuilder() {
  const sel = $("cardRecord");
  if (!sel.matches(":focus")) recordOptions(sel, state.cardId || "", "기록을 골라 주세요");
  const t = target();
  const n = records().length;
  $("cardRecordNote").replaceChildren(...(n ? (t ? [] : ["기록을 고르면 이미지와 내용을 고를 수 있어요."]) : [
    "아직 기록이 없어요. ",
    el("button", { type: "button", class: "link", text: "교정하러 가기", onclick: () => setView("correct") }), " 또는 ",
    el("button", { type: "button", class: "link", text: "따로 기록하기", onclick: () => { state.recTab = "separate"; setView("records"); } }),
  ]));
  $("builderBody").hidden = !t;
  if (!t) return;
  if (state.pendingImage && t !== state.local) { const img = state.pendingImage; state.pendingImage = null; saveTarget({ image: img }); return; }
  const isSample = t === state.local;

  // 2. image
  const chosen = imageOf(t);
  const tiles = [el("button", { type: "button", class: "pick-img none", role: "radio", "aria-checked": chosen ? "false" : "true", text: "이미지 없음", onclick: () => saveTarget({ image: null }) })];
  for (const im of allImages()) {
    const cv = el("canvas", { width: 120, height: 120, "aria-hidden": "true" });
    fontsReady.then(() => drawArt(cv.getContext("2d"), im.art, 6, 6, 108, 13));
    tiles.push(el("button", { type: "button", class: "pick-img", role: "radio", "aria-checked": chosen && chosen.id === im.id ? "true" : "false", "aria-label": im.concept || "그림", title: im.concept || "",
      onclick: () => saveTarget({ image: { id: im.id, art: im.art, concept: im.concept || "" } }) }, cv));
  }
  $("imagePick").replaceChildren(...tiles);

  // 3. sentence and items
  const v = versionOf(t);
  $("bClosest").textContent = v.closest;
  $("bNatural").textContent = v.natural;
  $("bOptNatural").hidden = !v.natural;
  $("bWhichClosest").checked = t.which !== "natural" || !v.natural;
  $("bWhichNatural").checked = t.which === "natural" && !!v.natural;
  const groups = [];
  for (const kind of KINDS) {
    const list = itemsOf(v, kind);
    if (!list.length) continue;
    const checks = picksOf(t.picks, kind, list.length);
    groups.push(el("div", { class: "group" }, el("h3", { text: KIND_NAME[kind] }), el("ul", { class: "picks" }, ...list.map((it, i) => {
      const id = `b-${kind}-${i}`;
      const box = el("input", { type: "checkbox", id });
      box.checked = !!checks[i];
      box.onchange = () => {
        const picks = { ...structuredClone(t.picks), [kind]: [...picksOf(t.picks, kind, list.length)] };
        picks[kind][i] = box.checked;
        saveTarget({ picks, breakAt: 0 }, { now: false });
      };
      return el("li", {}, el("label", { for: id }, box, el("span", {}, el("span", { class: "en", text: it.en }), it.ko ? el("span", { class: "ko", text: it.ko }) : null)));
    }))));
  }
  $("bItems").replaceChildren(...(groups.length ? groups : [el("p", { class: "note", text: "이 기록에는 넣을 항목이 없어요. 직접 고치기로 추가할 수 있어요." })]));
  $("bItems").classList.toggle("muted", !!t.custom);

  // 4. preview and hand edits
  $("editToggle").textContent = editing() ? "고치기 닫기" : "직접 고치기";
  $("saveVersion").hidden = !t.custom || isSample;
  $("resetCustom").hidden = !t.custom;
  $("previewNote").textContent = t.custom ? "직접 고친 카드예요. 문장 선택과 체크는 '체크 기준으로 되돌리기'를 누르면 다시 반영돼요." : "체크한 항목만 카드에 들어가요.";
  $("makeCard").textContent = hasCard(t) ? "카드 다시 저장" : "카드 저장";
  $("makeCard").disabled = isSample || !state.db;
  renderEditor(t);
  renderCardVersions(t);
  renderPreview();
}

let previewTimer = null, previewUrls = [];
function renderPreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const t = target(); if (!t) return;
    await fontsReady;
    const card = currentCard(t);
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

/* editing the card by hand */
const SECTION_NAME = { point: "표현 포인트", alt: "다른 표현", bonus: "덤" };
const editing = () => !$("cardEdit").hidden;
// rebuilt only when it opens or its shape changes, never while the user is typing in it
function renderEditor(t) {
  const box = $("cardEdit");
  if (!editing() || !t.custom) { box.replaceChildren(); return; }
  if (box.contains(document.activeElement) && box.dataset.for === t.id) return;
  box.dataset.for = t.id;
  const c = t.custom;
  const update = () => saveTarget({ custom: c }, { now: false, render: false });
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
        box.dataset.for = ""; saveTarget({ custom: c, breakAt: 0 }, { now: false });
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
      box.dataset.for = ""; saveTarget({ custom: c, breakAt: 0 }, { now: false });
      setTimeout(() => { const n = document.getElementById(`ce-${type}-${sec.items.length - 1}-t`); if (n) n.focus(); }, 0);
    };
    group.append(add);
    kids.push(group);
  }
  box.replaceChildren(...kids);
}

function renderCardVersions(t) {
  const list = Array.isArray(t.cardVersions) ? t.cardVersions : [];
  $("cardVersions").hidden = !list.length;
  $("cardVersionList").replaceChildren(...list.map((v, i) => {
    const d = new Date(v.savedAt);
    return el("button", { type: "button", text: `버전 ${i + 1} · ${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`, onclick: () => {
      $("cardEdit").hidden = false; $("cardEdit").dataset.for = "";
      const card = structuredClone(v.card); delete card.sign;
      saveTarget({ custom: card, breakAt: v.card.breakAt || 0 });
    } });
  }));
}

async function makeCard() {
  const t = target(); if (!t || t === state.local || !state.db) return;
  const img = imageOf(t);
  const card = { ...currentCard(t), imageId: img ? img.id : null };
  $("makeCard").disabled = true;
  try {
    await saveTarget({ card, status: "card", recorded: true });
    say("cardStatus", "카드를 저장했어요. 아래 내 카드에 있어요.");
    setTimeout(() => say("cardStatus", ""), 3000);
  } catch (e) { say("cardStatus", "카드를 저장하지 못했어요. 다시 시도해 주세요.", true); }
  $("makeCard").disabled = false;
}

/* ---------------- my cards and card sets ---------------- */
// newest cards first; cards already in a set sink below unused ones
function library() {
  return state.entries.filter(hasCard).sort((a, b) => (usedCount(a) > 0) - (usedCount(b) > 0) || byNewest(a, b));
}
function setsOf(e) { return state.batches.filter((b) => (b.entryIds || []).includes(e.id)); }
function fmtDate(ms) { const d = new Date(ms); return `${d.getMonth() + 1}월 ${d.getDate()}일`; }
function setName(b) { const same = state.batches.filter((x) => fmtDate(x.createdAt) === fmtDate(b.createdAt)).sort((x, y) => x.createdAt - y.createdAt); const n = same.indexOf(b) + 1; return `${fmtDate(b.createdAt)} 묶음${same.length > 1 ? ` ${n}` : ""}`; }
function goToSet(b) {
  state.open.add(b.id);
  renderBatches(state.batches);
  setTimeout(() => { const n = document.getElementById(`set-${b.id}`); if (n) n.scrollIntoView({ behavior: "smooth", block: "start" }); }, 0);
}

function renderCounts() {
  const n = library().length, r = records().length, im = allImages().length;
  $("dots").textContent = n ? String(n) : "";
  $("countRecords").textContent = r ? String(r) : "";
  $("countImages").textContent = im ? String(im) : "";
  const rc = records("correct").length, rs = records("separate").length;
  $("countRecCorrect").textContent = rc ? String(rc) : "";
  $("countRecSeparate").textContent = rs ? String(rs) : "";
}

function renderSelection() {
  state.sel = state.sel.filter((id) => state.entries.some((e) => e.id === id && hasCard(e)));
  const n = state.sel.length;
  $("bundleBar").hidden = n === 0 || !state.db;
  $("clearSel").hidden = n === 0;
  const already = state.sel.filter((id) => setsOf(findEntry(id)).length).length;
  $("selCount").textContent = `${n}개 골랐어요` + (n >= MAX_PICK ? " (최대)" : "") + (already ? ` · ${already}개는 이미 다른 묶음에 있어요` : "");
  $("bundle").textContent = `${n}개로 카드 묶음 만들기`;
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
    if (pagesOf(e.card).length > 1) li.append(el("span", { class: "used", text: "2장으로 나눔" }));
    const sets = setsOf(e);
    if (sets.length) li.append(el("div", { class: "in-sets" }, el("span", { class: "used", text: "묶음:" }),
      ...sets.map((b) => el("button", { type: "button", class: "link set-link", text: setName(b), onclick: () => goToSet(b) }))));

    const actions = el("div", { class: "row" });
    if (isV2(e)) {
      actions.append(el("button", { type: "button", class: "link", text: "다시 편집", onclick: () => openCard(e.id) }));
    } else {
      actions.append(el("button", { type: "button", class: "link", text: state.editing === e.id ? "닫기" : "고치기", onclick: () => { state.editing = state.editing === e.id ? null : e.id; renderEntries(); } }));
    }
    const delBtn = el("button", { type: "button", class: "link danger", text: state.confirmDel === e.id ? "한 번 더 누르면 삭제" : "카드 삭제" });
    delBtn.onclick = async () => {
      if (state.confirmDel !== e.id) { state.confirmDel = e.id; renderEntries(); return; }
      state.confirmDel = null;
      try {
        if (isV2(e)) await saveEntry(e, { card: null, status: "draft", recorded: true }, { after: renderAll });   // the record stays
        else await state.db.collection("entries").doc(e.id).delete();
      } catch (err) { setStatus("삭제하지 못했어요. 다시 시도해 주세요.", true); }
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
  renderCounts();
  renderSelection();
}

async function renderBatches(list, { sample = false } = {}) {
  const box = $("batches"); box.replaceChildren();
  if (!list.length) {
    box.append(el("p", { class: "empty", text: "내 카드에서 원하는 카드를 골라 묶으면 카드 묶음이 여기에 생겨요." }));
    return;
  }
  list.forEach((b, bi) => {
    const wrap = el("article", { class: "batch", id: `set-${b.id}` });
    const title = el("div", { class: "section-title" }, el("h3", { text: `${sample ? fmtDate(b.createdAt) : setName(b)} · 표현 ${b.pages.length}개` }));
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
  if (!state.db || !entries.length) return null;
  const ref = state.db.collection("batches").doc();
  await ref.set({ createdAt: Date.now(), pages: entries.map((e) => e.card), entryIds: entries.map((e) => e.id) });
  for (const e of entries) {
    await state.db.collection("entries").doc(e.id).update({ usedIn: [...(Array.isArray(e.usedIn) ? e.usedIn : []), ref.id] });
  }
  return ref.id;
}

/* ---------------- menu ---------------- */
const VIEWS = { correct: "viewCorrect", records: "viewRecords", images: "viewImages", cards: "viewCards" };
let view = "correct";
function setView(name, { push = true } = {}) {
  if (!VIEWS[name]) name = "correct";
  view = name;
  for (const [key, id] of Object.entries(VIEWS)) $(id).hidden = key !== name;
  document.querySelectorAll(".nav-item").forEach((b) => (b.dataset.view === name ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  renderView();
  if (push && location.hash !== "#" + name) {
    try { history.replaceState(null, "", "#" + name); } catch (e) { location.hash = name; }
  }
}
function renderView() {
  if (view === "correct") renderWork();
  if (view === "records") renderRecords();
  if (view === "images") renderImages();
  if (view === "cards") renderBuilder();
}
function renderAll() { renderEntries(); renderThreads(); renderView(); renderCounts(); }
function openWork(id) {
  state.workId = id;
  setView("correct");
  $("work").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------------- boot ---------------- */
$("composer").addEventListener("submit", ask);
document.querySelectorAll(".nav-item").forEach((t) => { t.onclick = () => setView(t.dataset.view); });
document.querySelectorAll(".seg-item").forEach((t) => { t.onclick = () => { state.recTab = t.dataset.tab; renderRecords(); }; });
$("manualForm").addEventListener("submit", addManual);
$("importForm").addEventListener("submit", importRecords);
$("imgForm").addEventListener("submit", drawImages);
document.querySelectorAll('input[name="imgCount"]').forEach((r) => { r.onchange = () => { $("imgBtn").textContent = `${imgCount()}개 그리기`; }; });
window.addEventListener("hashchange", () => setView(location.hash.slice(1), { push: false }));
$("stop").onclick = () => state.controller && state.controller.abort();
$("thread").onchange = () => { state.threadId = $("thread").value || null; renderThreads(); };
$("whichClosest").onchange = () => saveWork({ which: "closest" }, { now: false });
$("whichNatural").onchange = () => saveWork({ which: "natural" }, { now: false });
$("clarifyOpen").onclick = () => { $("clarify").hidden = !$("clarify").hidden; if (!$("clarify").hidden) $("clarifyText").focus(); };
$("clarify").onsubmit = (ev) => { ev.preventDefault(); refine($("clarifyText").value, true); };
$("refine").onsubmit = (ev) => { ev.preventDefault(); refine($("refineText").value); };
$("quick").replaceChildren(...QUICK.map((q) => el("button", { type: "button", text: q, onclick: () => refine(q) })));
$("recordBtn").onclick = () => { saveWork({ recorded: true, recordedAt: Date.now() }); setWorkStatus("기록에 저장했어요."); setTimeout(() => setWorkStatus(""), 2500); };
$("closeWork").onclick = () => { state.workId = null; renderWork(); };
$("copy").onclick = () => {
  const w = work(); if (!w) return;
  const t = sentOf(w);
  const done = () => { $("copy").textContent = "복사했어요"; setTimeout(() => ($("copy").textContent = "고른 문장 복사"), 1800); };
  const fallback = () => { const n = $(w.which === "natural" ? "rNatural" : "rClosest"); const r = document.createRange(); r.selectNodeContents(n); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  try { navigator.clipboard.writeText(t).then(done).catch(fallback); } catch (e) { fallback(); }
};

$("cardRecord").onchange = () => { state.cardId = $("cardRecord").value || null; $("cardEdit").hidden = true; renderBuilder(); };
$("goDraw").onclick = () => { setView("images"); $("imgRecord").value = state.cardId || ""; $("imgHint").focus(); };
$("bWhichClosest").onchange = () => saveTarget({ which: "closest" }, { now: false });
$("bWhichNatural").onchange = () => saveTarget({ which: "natural" }, { now: false });
$("splitToggle").onclick = () => {
  const t = target(); if (!t) return;
  const total = itemCount(currentCard(t));
  saveTarget({ breakAt: t.breakAt ? 0 : Math.ceil(total / 2) }, { now: false });
};
$("splitAt").oninput = () => saveTarget({ breakAt: Number($("splitAt").value) }, { now: false });
$("makeCard").onclick = makeCard;
$("editToggle").onclick = () => {
  const t = target(); if (!t) return;
  const open = !editing();
  $("cardEdit").hidden = !open; $("cardEdit").dataset.for = "";
  if (open && !t.custom) {
    const card = currentCard(t); delete card.breakAt; delete card.sign;
    saveTarget({ custom: card });
  } else renderBuilder();
  if (open) setTimeout(() => $("ce-ko") && $("ce-ko").focus(), 0);
};
$("resetCustom").onclick = () => { $("cardEdit").hidden = true; saveTarget({ custom: null, breakAt: 0 }); };
$("saveVersion").onclick = async () => {
  const t = target(); if (!t || !t.custom) return;
  const list = [...(Array.isArray(t.cardVersions) ? t.cardVersions : []), { savedAt: Date.now(), card: currentCard(t) }].slice(-10);
  await saveTarget({ cardVersions: list });
  say("cardStatus", `버전 ${list.length}로 저장했어요.`);
  setTimeout(() => say("cardStatus", ""), 2500);
};
$("clearSel").onclick = () => { state.sel = []; renderSelection(); };
$("bundle").onclick = async () => {
  const picked = state.sel.map((id) => state.entries.find((e) => e.id === id)).filter(Boolean);
  if (!picked.length) return;
  $("bundle").disabled = true; $("bundle").textContent = "묶는 중…";
  try {
    const id = await makeBatch(picked);
    state.sel = [];
    if (id) state.open.add(id);
    $("setsTitle").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) { setStatus("카드 묶음을 만들지 못했어요. 다시 시도해 주세요.", true); }
  $("bundle").disabled = false;
  renderSelection();
};

$("ask").disabled = true;
$("importBtn").disabled = true;
$("imgBtn").disabled = true;
setView(location.hash.slice(1), { push: false });
renderAll();
renderBatches([]);

function enableClaude() {
  const ok = !!state.sample && !!state.db;
  $("ask").disabled = !ok || state.busy;
  $("importBtn").disabled = !ok;
  $("imgBtn").disabled = !ok;
}
use("sample").then((s) => {
  state.sample = s;
  enableClaude();
  if (!s) $("composerNote").textContent = "이 화면에서는 Claude를 쓸 수 없어 교정할 수 없어요. claude.ai에서 열어 주세요.";
  renderView();
});
use("downloads").then((d) => { state.downloads = d; if (state.batches.length) renderBatches(state.batches); });
use("db").then((db) => {
  state.db = db;
  enableClaude();
  $("manualBtn").disabled = !db;
  if (!db) {
    // an example correction, saved as a record, so every page shows what it does
    state.local = { ...structuredClone(SAMPLE_WORK), recorded: true };
    state.workId = state.local.id;
    state.cardId = state.local.id;
    renderAll();
    renderBatches([{ id: "sample", createdAt: Date.now(), pages: SAMPLE_SET }], { sample: true });
    return;
  }
  const timer = setTimeout(() => setStatus("저장된 표현을 불러오는 데 오래 걸려요.", true), 10000);
  db.collection("entries").onSnapshot((snap) => {
    clearTimeout(timer);
    state.entries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    // keep edits the user made in the last half second from being overwritten by an older snapshot
    for (const [id, p] of pendingBy) Object.assign(state.entries.find((e) => e.id === id) || {}, p);
    renderAll();
  }, () => setStatus("모은 표현을 불러오지 못했어요.", true));
  db.collection("images").onSnapshot((snap) => {
    state.images = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCounts(); renderView();
  }, () => {});
  db.collection("threads").onSnapshot((snap) => {
    state.threads = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    renderThreads();
  }, () => {});
  db.collection("batches").onSnapshot((snap) => {
    clearTimeout(timer);
    const next = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(byNewest);
    const sig = next.map((b) => b.id + ":" + (b.updatedAt || b.createdAt)).join("|");
    if (sig === state.batchSig) return;
    state.batchSig = sig; state.batches = next;
    renderBatches(next);
    renderEntries();
  }, () => setStatus("카드 묶음을 불러오지 못했어요.", true));
});
