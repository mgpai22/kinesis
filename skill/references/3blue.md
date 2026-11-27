# 3blue style guide

3blue is the default. Teach through visual intuition, with maths as objects that move. Use `init --plain` for system diagrams. Do not use Pi-creature characters, the 3b1b logo, or the name in titles.

## Look
- **Canvas:** `#101114`, neutral text `#ECECEC`, dim text `#6b6f78`, and line grey `#3a3d45`. No gradients or drop shadows. Keep the small chapter chip and thin progress bar.
- **Type:** Computer Modern (KaTeX_Main) for all words. Maths always goes through `B.tex()`. Words on screen are sparse: a term, a label, an equation.
- **Palette** (manim constants via `B.C` / CSS vars): BLUE `#58C4DD`, TEAL `#5CD0B3`, GREEN `#83C167`, YELLOW `#FFFF00`, GOLD `#F0AC5F`, RED `#FC6255`, PURPLE `#9A72AC`, GREY `#888888`, white for neutral.
- **Colour means identity.** Give each quantity one colour for the whole video (e.g. input = BLUE, output = YELLOW, weight = GREEN). The equation, the arrow and the label for x all share x's colour. Introduce the colour-to-meaning mapping on screen the first time each quantity appears.
- **Geometry:** `B.plane()` uses grey grid lines with faint half-steps, light axes, thick round-capped curves (6 px), arrow vectors, and point dots.

Load `../runtime/katex/katex.min.css` before `3blue.css`, then `../runtime/katex/katex.min.js` before `runtime.js` and `3blue.js`. `init` copies KaTeX and fonts from the installed package. All assets stay local. `window.__ready` waits for fonts after scene construction and rejects on a four-second asset timeout.

## Motion vocabulary (manim-like)
| manim | here | use for |
|---|---|---|
| `Create` / `ShowCreation` | `V.draw(path)` | curves, axes, arrows appearing |
| `Write` | `B.write(el)` | equations and labels, left to right |
| `DrawBorderThenFill` | `B.drawThenFill(svgShape)` | filled shapes |
| `Transform` / `TransformMatchingTex` | `B.transform(a, b)` | one expression becoming another; old to new form |
| `FadeIn(shift=UP)` | `V.fadeIn` + `V.move` y 30→0 | secondary elements |
| `Indicate` | `B.indicate(el)` | "this term here" |
| `Circumscribe` | `B.circumscribe(el)` | drawing attention to a region |
| `LaggedStart` | `B.lagged(els, start, each, lag, fn)` | many similar objects (grid cells, vector field) |
| `rate_func=smooth` | ease `'smooth'` | default easing for everything |
| cubic smoothstep | ease `'smoothstep'` | gentle acceleration and deceleration without overshoot |

Pacing: each animation takes **0.8–2 s** with `smooth` easing, followed by a beat of stillness. Hold the result while it is explained. Never have two unrelated things moving at once.

## Narrative structure (most important)
1. **Open with a question or puzzle**, not a definition. ("Why does adding more threads make this *faster*, and when does it stop?")
2. **A concrete, small example first.** Use specific numbers or a specific picture, then generalise.
3. **Build the intuition visually, then name it.** The notation arrives after the viewer already understands the idea. Write the equation *on top of* the picture it describes, colour-matched.
4. **One new idea per chapter.** Each chapter ends on a still frame that sums up its idea.
5. **Make the viewer predict.** "Pause and ponder" moments: pose a question, `{pause:800}`, then show the answer.
6. **Recap by replaying the key transformation**, not with bullet points.

## Narration voice
- Warm, curious, first-person plural: "let's", "notice that", "here's the thing".
- Short sentences. Admit when something is surprising. No hype words.
- Say what the eye should look at, and when: "watch the yellow vector as…" with a `{cue}` on the verb.
- Spell maths out for TTS: "x squared", "the sum from i equals one to n", "sigma of z".

## Scene recipe (3blue)
```js
window.scene = V => {
  const P = B.plane('#plane', { unit: 100 });            // y range -4..4 stays above captions
  V.fadeIn(P.group, 0, 1.2);
  const v = B.vector(P, 2, 1, B.C.YELLOW);
  V.fadeIn(v, V.cue('vec', 1.5), 0.8);
  const curve = B.plot(P, x => 0.25 * x * x, { color: B.C.BLUE, x0: -4, x1: 4 });
  V.draw(curve, V.cue('curve', 3), 2);
  B.tex('#eq', 'y = \\tfrac{1}{4}x^2', { color: B.C.BLUE });
  B.write('#eq', V.cue('eq', 5), 1.2);
  B.indicate('#eq', V.cue('look', 7));
};
```
Remember to double-escape backslashes in JS strings (`'\\frac'`). Position `#eq` blocks absolutely, top-left or next to the object they describe.
