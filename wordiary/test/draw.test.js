import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanShape, cleanArt, artOf } from "../js/draw.js";
import { cleanDrawing } from "../js/ai.js";
import { ICONS } from "../js/icons.js";

test("keeps absolute paths inside the box and normalizes whitespace", () => {
  assert.deepEqual(cleanShape({ d: "M10 10  L190 190 Z", m: "sf" }), ["M10 10 L190 190 Z", "sf"]);
});

test("unknown mode falls back to outline", () => {
  assert.equal(cleanShape({ d: "M10 10 L20 20", m: "glow" })[1], "s");
});

test("rejects relative commands, arcs, scripts and out-of-box coordinates", () => {
  for (const d of ["m10 10 l20 20", "M10 10 A5 5 0 1 0 20 20", "M10 10 <script>", "M10 10 L400 20", "L10 10 L20 20", "M10"]) {
    assert.equal(cleanShape({ d }), null, d);
  }
});

test("turns circles and ellipses into closed paths, rejecting ones that leave the box", () => {
  const [d, m] = cleanShape({ c: [100, 100, 30], m: "d" });
  assert.match(d, /^M70 100 a30 30/); assert.equal(m, "d");
  assert.ok(cleanShape({ e: [100, 100, 40, 20] }));
  assert.equal(cleanShape({ c: [10, 10, 40] }), null);
  assert.equal(cleanShape({ c: [100, 100, 0] }), null);
});

test("cleanArt drops bad shapes, caps the count and returns null when nothing is left", () => {
  const good = { d: "M10 10 L20 20" };
  assert.equal(cleanArt([good, { d: "bad" }, good], 8).length, 2);
  assert.equal(cleanArt(Array(20).fill(good), 4).length, 4);
  assert.equal(cleanArt([{ d: "bad" }]), null);
  assert.equal(cleanArt("nope"), null);
});

test("artOf accepts drawings and icon names, else the chat bubble", () => {
  const art = [["M10 10 L20 20", "s"]];
  assert.equal(artOf(art), art);
  assert.equal(artOf("eye"), ICONS.eye);
  assert.equal(artOf("nope"), ICONS.chat);
  assert.equal(artOf(null), ICONS.chat);
});

test("cleanDrawing keeps up to four valid concepts with where they come from, and picks the first", () => {
  const ok = (c) => ({ from: ` ${c} words `, concept: `  ${c}  `, shapes: [{ c: [100, 100, 30], m: "d" }] });
  const raw = { concepts: [ok("나선"), { concept: "broken", shapes: [{ d: "bad" }] }, ok("물결"), ok("해"), ok("눈"), ok("다섯째")], icons: { x: [] } };
  const out = cleanDrawing(raw);
  assert.deepEqual(out.options.map((o) => o.concept), ["나선", "물결", "해", "눈"]);
  assert.equal(out.options[0].from, "나선 words");
  assert.equal(out.pick, 0);
  assert.equal(out.signage, out.options[0].art);
  assert.equal("icons" in out, false, "expression points no longer get icons");
  assert.equal(cleanDrawing({ concepts: [{ shapes: Array(14).fill({ c: [100, 100, 20] }) }] }).signage.length, 10);
  assert.deepEqual(cleanDrawing(null), { options: [], pick: 0, signage: null });
});

test("a single old-style signage reply becomes one concept", () => {
  const out = cleanDrawing({ signage: [{ c: [100, 100, 30] }] });
  assert.equal(out.options.length, 1);
  assert.equal(out.options[0].concept, "");
});

test("the prompt asks for four concepts and passes concepts to avoid", async () => {
  const { buildDrawPrompt } = await import("../js/ai.js");
  const p = buildDrawPrompt({ sentence: "Hi", avoid: ["나선 하나와 점"] });
  assert.match(p, /Now the sentence: "Hi"/);
  assert.match(p, /do not reuse these drawings/);
  assert.ok(!/overlook/.test(p), "the user's own sentence is not an example in the prompt");
  assert.match(p, /"나선 하나와 점"/);
  assert.equal((p.split("Reply with ONLY this JSON:")[1].match(/"concept":/g) || []).length, 4);
  assert.ok(!/Already shown/.test(buildDrawPrompt({ sentence: "Hi" })));
});

test("every style example in the drawing prompt passes validation untouched", async () => {
  const { GLYPHS } = await import("../js/glyphs.js");
  for (const g of GLYPHS) assert.equal(cleanArt(g.shapes, 10).length, g.shapes.length, g.concept);
});

test("a hint makes all four concepts draw that thing", async () => {
  const { buildDrawPrompt } = await import("../js/ai.js");
  const p = buildDrawPrompt({ sentence: "I spilled coffee", hint: "커피잔" });
  assert.match(p, /THE USER TOLD YOU WHAT TO DRAW: "커피잔"/);
  assert.match(p, /All 4 concepts must draw exactly that/);
  assert.ok(!/THE USER TOLD YOU/.test(buildDrawPrompt({ sentence: "I spilled coffee" })));
});

test("the user picks how many images to draw (1 to 4)", async () => {
  const { buildDrawPrompt, clampCount } = await import("../js/ai.js");
  const reply = (p) => (p.split("Reply with ONLY this JSON:")[1].match(/"concept":/g) || []).length;
  assert.equal(reply(buildDrawPrompt({ sentence: "Hi", count: 2 })), 2);
  assert.equal(reply(buildDrawPrompt({ sentence: "Hi", count: 1 })), 1);
  assert.match(buildDrawPrompt({ sentence: "Hi", count: 1 }), /Draw exactly one concept/);
  assert.match(buildDrawPrompt({ sentence: "Hi", hint: "커피잔", count: 3 }), /All 3 concepts must draw exactly that/);
  assert.deepEqual([clampCount(0), clampCount(9), clampCount("2"), clampCount(undefined)], [4, 4, 2, 4]);
  const ok = { concept: "x", shapes: [{ c: [100, 100, 30], m: "d" }] };
  assert.equal(cleanDrawing({ concepts: [ok, ok, ok, ok] }, 2).options.length, 2);
});
