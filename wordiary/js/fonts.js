/* Fonts, loaded as binary so the frame's font rules don't matter, and shared by the page and the canvas cards.
   Nohemi (Latin) comes first in every stack; it has no Hangul, so Korean falls through to Pretendard glyph by glyph.
   Nohemi is free for personal and commercial use and must not be modified (fonts/nohemi/Nohemi-EULA.pdf). */
const FACES = [
  ...Object.entries({ 400: "Regular", 600: "SemiBold", 700: "Bold", 800: "ExtraBold" }).map(([w, n]) => ["Pretendard", w, `fonts/Pretendard-${n}.woff2`]),
  ...Object.entries({ 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold" }).map(([w, n]) => ["Nohemi", w, `fonts/nohemi/Nohemi-${n}.woff2`]),
];
export const FONT_STACK = `Nohemi, Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
export const fontsReady = Promise.all(FACES.map(async ([family, w, url]) => {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const face = new FontFace(family, buf, { weight: w });
    await face.load();
    document.fonts.add(face);
  } catch (e) { /* falls back to the next font in the stack */ }
}));
