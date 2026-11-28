# Scene authoring reference

Each chapter is one HTML file. The renderer opens it in headless Chromium, injects `window.__CHAPTER`, waits for `window.__ready`, then calls `window.__seek(t)` once per frame and screenshots the page. Because rendering seeks frame by frame, and `frame` seeks in any order, a scene **must look the same every time it is seeked to the same t**.

## Plain diagram skeleton (`init --plain`)

```html
<!doctype html>
<html><head><meta charset="utf-8"><title>Tool calls</title>
<link rel="stylesheet" href="../runtime/base.css">
<script src="../runtime/runtime.js"></script>
<style> /* scene-specific CSS, all in 1920x1080 px */ </style>
</head>
<body data-duration="10">            <!-- only used when previewing the file directly -->
<div id="stage">
  <div class="node user"  id="u" style="left:140px; top:420px">User</div>
  <div class="node agent" id="a" style="left:820px; top:420px">Agent</div>
  <div class="node tool"  id="t" style="left:1500px;top:420px">grep</div>
  <svg class="edges"><path id="e1" d="M360 475 L820 475"/><path id="e2" d="M1040 475 L1500 475"/></svg>
  <div class="packet" id="p"></div>
</div>
<script>
window.scene = V => {
  V.fadeIn('#u', 0.2); V.fadeIn('#a', 0.5); V.fadeIn('#t', V.cue('tool', 2));
  V.draw('#e1', 0.6, 0.8); V.draw('#e2', V.cue('tool', 2), 0.8);
  // packet travels along e2 on cue
  const path = document.getElementById('e2'), p = document.getElementById('p'), L = path.getTotalLength();
  V.tween(V.cue('call', 3), 1.2, k => {
    const pt = path.getPointAtLength(L * k);
    p.style.left = pt.x + 'px'; p.style.top = pt.y + 'px';
    p.style.opacity = k > 0 && k < 1 ? 1 : 0;
  }, 'inOutCubic');
};
</script>
</body></html>
```

The default is 3blue. `init` and `scaffold` generate a math scene with `base.css`, local `katex/katex.min.css`, `3blue.css`, local `katex/katex.min.js`, `runtime.js`, and `3blue.js`, in that order. Paths start with `../runtime/`. `init` copies KaTeX and its fonts into `work/runtime/katex/`. See `3blue.md`. Use `--plain` for system diagrams.

## `V` (runtime.js)

| call | does |
|---|---|
| `V.ch` | `{id,title,index,count,duration,lead,cues,words,offsets,total,style}` |
| `V.cue(name, fallback)` | chapter-relative seconds when `{name}` is spoken |
| `V.word('thread', n=0)` | time the n-th "thread" is spoken (no marker needed) |
| `V.tween(start, dur, p => …, ease)` | called every frame with p clamped 0..1. This is the main primitive |
| `V.on(t => …)` | raw per-frame hook; runs after every tween registered before it |
| `V.register(tl)` | anything with `.seek(t)`, e.g. a paused GSAP timeline |
| `V.fadeIn(el, start, dur=.6)` / `V.fadeOut` | opacity (fadeIn sets opacity 0 up front) |
| `V.move(el, start, dur, to, from, ease)` | `{x,y,scale,rotate}` transform tween |
| `V.css(el, start, dur, {left:[0,300,'px']})` | numeric CSS property tween |
| `V.draw(svgPath, start, dur)` | stroke draws on |
| `V.type(el, start, dur)` | typewriter effect on the element's text |
| `V.count(el, start, dur, a, b, fmt)` | number counter |
| `V.rand(seed)` | deterministic PRNG, returns `() => [0,1)` |
| `V.ease.*` | `linear inCubic outCubic inOutCubic inOutSine outBack smooth smoothstep there_and_back` |

`el` can be a selector or an element. Tweens compose: several tweens can write the same property of one element, one after another. On each property the tween with the latest start that has begun wins. Before any of them begins, the earliest one shows its start state. So `fadeIn` then `fadeOut`, or two `V.move` calls in a row, work in any registration order. Overlapping tweens on one property still fight: the later start wins while both run. A later `V.move` starts from its own `from` (default `{x:0,y:0,scale:1,rotate:0}`), so pass the previous move's end as `from`.

How seeking stays a pure function of t: after the first `__seek(0)`, the runtime records every attribute (`style`, `class`, SVG attributes, namespaced ones such as `xlink:href`) that a tween, `V.on` or `V.register` callback changes, at its value after that first seek. Before each later frame it restores those values, then runs the callbacks. A callback may skip writes (for example `fadeOut` writes nothing before it starts), and the element falls back to that baseline. One-time setup done on a callback's first call is kept. Text and DOM structure are not restored: a callback that sets `textContent` or adds nodes must set them on every frame, as `V.type` and `V.count` do. `V.register(tl)` calls `tl.seek(0)` and then `tl.seek(t)` on each frame, so a library that renders only what changed rewrites its full state. Only tweens are reordered by start time. A `V.on` or `V.register` hook runs after every tween registered before it, so register a hook after the tweens whose result it reads. The `#stage` scale transform is the runtime's: it is set again after each restore, so do not tween `#stage`'s `transform`.

CSS `@keyframes` and `el.animate()` also work. Their time 0 is the start of the chapter, so use `animation-delay` to schedule them. The runtime keeps every animation it has seen and seeks all of them on each frame, including finished `fill: none` animations that `document.getAnimations()` no longer lists. An animation must exist when `window.scene` returns (or be in the page's CSS at load) to be seeked.

Both styles use background `#101114`, text `#ECECEC`, dim text `#6b6f78`, and line grey `#3a3d45`. `smoothstep` is the cubic `p*p*(3-2*p)` easing; `smooth` keeps its existing sigmoid curve.

`window.__ready` waits for scene construction and font loads, including KaTeX glyphs created by `B.tex()`. It rejects after four seconds if assets are still pending. A timeout is an error, never a fallback-font render.

## Rules
- Lay out in absolute pixels on the 1920×1080 stage. Leave a **72 px side margin**, put the chapter chip at the top-left (first ~3.5 s), and keep the **caption zone at y > 930** clear.
- Keep one focal point at a time. Dim what isn't being discussed to about 35% opacity rather than deleting it, so context persists.
- Animation follows speech: start motion at a cue and keep it roughly as long as the phrase it illustrates (0.6–2 s). Hold the finished state while the narrator explains it.
- Text on screen should be labels and key terms, not the narration. Captions already carry the words.
- Before rendering, check with `frame` at the cue times and Read the PNGs.
- Code blocks: use `.terminal` or a `.card` with `.mono`, 26–30 px, and at most about 12 lines.
- Keep scripts, CSS, and fonts local. Do not load dependencies from a CDN. Libraries must be seekable through `V.register` or `V.on`, with autoplay disabled.
