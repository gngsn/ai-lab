import { test } from "node:test";
import assert from "node:assert/strict";
import { _dict, t, setLang } from "../js/i18n.js";

test("Korean and English have the same keys, and the same {placeholders}", () => {
  const ko = _dict.ko, en = _dict.en;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
  for (const k of Object.keys(ko)) {
    const vars = (v) => (typeof v === "string" ? (v.match(/\{\w+\}/g) || []).sort() : v.length);
    assert.deepEqual(vars(en[k]), vars(ko[k]), k);
  }
});

test("t fills placeholders in the chosen language", () => {
  setLang("en");
  assert.equal(t("img.btn", { n: 3 }), "Draw 3");
  setLang("ko");
  assert.equal(t("img.btn", { n: 3 }), "3개 그리기");
  assert.equal(t("no.such.key"), "no.such.key");
});

test("every key the page and the app use exists", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const js = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  const keys = new Set([
    ...[...html.matchAll(/data-i18n(?:-ph|-aria)?="([\w.]+)"/g)].map((m) => m[1]),
    ...[...js.matchAll(/\btr?\("([\w.]+)"/g)].map((m) => m[1]),
  ]);
  for (const k of keys) assert.ok(k in _dict.ko, `missing key ${k}`);
});
