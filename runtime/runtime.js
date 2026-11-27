/* kinesis scene runtime.
 * A scene is a pure function of time t (seconds). The renderer calls window.__seek(t)
 * for every frame, so nothing may depend on wall-clock time, Date.now() or unseeded randomness.
 *
 * Authoring API (global V):
 *   V.ch                    chapter data {id,title,index,count,duration,lead,cues,words,offsets,total,style}
 *   V.cue(name, fallback)   time (s, chapter-relative) when the narrator reaches {name}
 *   V.word(text, n=0)       time the n-th occurrence of a word is spoken
 *   V.tween(start, dur, fn, ease)   fn(p) with p clamped to [0,1] every frame; see "seeking" for order
 *   V.on(fn)                fn(t) every frame (raw)
 *   V.register(tl)          anything with .seek(t) (e.g. a paused GSAP timeline)
 *   V.fadeIn/fadeOut(el, start, dur), V.move(el, start, dur, {x,y,scale,rotate}, from?)
 *   V.draw(svgEl, start, dur)        stroke draws on (dashoffset)
 *   V.type(el, start, dur)           typewriter reveal of el's text
 *   V.count(el, start, dur, a, b, fmt)
 *   V.css(el, start, dur, {prop:[from,to,unit]}, ease)
 *   V.rand(seed)            deterministic PRNG
 *   V.ease.*                linear, inOutCubic, outCubic, inCubic, outBack, inOutSine, smooth (3b1b), there_and_back
 * CSS @keyframes and Web Animations are also seeked automatically (document timeline starts at t=0).
 *
 * Seeking: before every frame the runtime restores each attribute (style, class, SVG attrs, namespaced
 * ones like xlink:href) that any per-frame function wrote to its value after the first __seek(0), then
 * re-applies the #stage fit. Then it runs tweens that have not started (latest start first), then tweens
 * that have started (earliest start first), so on each property the latest started tween wins and, before
 * any has started, the earliest one shows its p=0 state. V.on / V.register hooks are not reordered: each
 * runs after every tween registered before it.
 */
(function () {
  const $ = (q, r = document) => (typeof q === 'string' ? r.querySelector(q) : q);
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, p) => a + (b - a) * p;

  const ease = {
    linear: p => p,
    inCubic: p => p * p * p,
    outCubic: p => 1 - Math.pow(1 - p, 3),
    inOutCubic: p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    inOutSine: p => -(Math.cos(Math.PI * p) - 1) / 2,
    smoothstep: p => p * p * (3 - 2 * p),
    outBack: p => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); },
    // manim's default rate_func
    smooth: p => { const s = 1 / (1 + Math.exp(10 * (0.5 - p))), s0 = 1 / (1 + Math.exp(5)), s1 = 1 / (1 + Math.exp(-5)); return clamp((s - s0) / (s1 - s0)); },
    there_and_back: p => { const q = p < 0.5 ? 2 * p : 2 * (1 - p); return ease.smooth(q); },
  };
  const E = e => (typeof e === 'function' ? e : ease[e || 'inOutCubic']);

  const injected = window.__CHAPTER || null;
  const ch = Object.assign({
    id: 'preview', title: document.title || 'Preview', index: 0, count: 1,
    duration: 8, lead: 0.4,
    cues: {}, words: [], offsets: [0], total: 8, style: 'default',
    chrome: { chapterTitle: true, progress: true },
  }, injected || {});

  const fns = []; // {s: start time, f(t), hook}; hooks (V.on / V.register / chrome) keep registration order
  const at = (s, f, hook = false) => { fns.push({ s: Number.isFinite(s) ? s : -Infinity, f, hook }); return V; };
  const V = {
    ch, ease, clamp, lerp, $,
    cue(name, fallback = 0) { return name in ch.cues ? ch.cues[name] : fallback; },
    word(text, n = 0) {
      const w = ch.words.filter(w => w.text.toLowerCase().replace(/[^\w']/g, '') === text.toLowerCase());
      return w[n] ? w[n].t : 0;
    },
    on(fn) { return at(-Infinity, fn, true); },
    // Seek via 0 so a library that renders only what changed (GSAP) rewrites everything after the baseline restore.
    register(tl) { tl.pause && tl.pause(); return at(-Infinity, t => { tl.seek(0, true); tl.seek(t, false); }, true); },
    tween(start, dur, fn, e) {
      const f = E(e);
      return at(start, t => fn(f(clamp(dur <= 0 ? (t >= start ? 1 : 0) : (t - start) / dur))));
    },
    css(el, start, dur, props, e) {
      el = $(el);
      return V.tween(start, dur, p => {
        for (const k in props) { const [a, b, u = ''] = props[k]; el.style[k] = lerp(a, b, p) + u; }
      }, e);
    },
    fadeIn(el, start, dur = 0.6, e) { el = $(el); el.style.opacity = 0; return V.tween(start, dur, p => { el.style.opacity = p; }, e || 'smooth'); },
    fadeOut(el, start, dur = 0.6, e) { el = $(el); return V.tween(start, dur, p => { if (p > 0) el.style.opacity = 1 - p; }, e || 'smooth'); },
    move(el, start, dur, to, from = {}, e) {
      el = $(el);
      const f = Object.assign({ x: 0, y: 0, scale: 1, rotate: 0 }, from), g = Object.assign({}, f, to);
      return V.tween(start, dur, p => {
        el.style.transform = `translate(${lerp(f.x, g.x, p)}px, ${lerp(f.y, g.y, p)}px) scale(${lerp(f.scale, g.scale, p)}) rotate(${lerp(f.rotate, g.rotate, p)}deg)`;
      }, e);
    },
    draw(el, start, dur = 1, e) {
      el = $(el);
      const L = el.getTotalLength ? el.getTotalLength() : 1000;
      el.style.strokeDasharray = L; el.style.strokeDashoffset = L;
      return V.tween(start, dur, p => { el.style.strokeDashoffset = L * (1 - p); }, e || 'smooth');
    },
    type(el, start, dur, e) {
      el = $(el);
      const full = el.textContent;
      return V.tween(start, dur, p => { el.textContent = full.slice(0, Math.round(full.length * p)); }, e || 'linear');
    },
    count(el, start, dur, a, b, fmt = x => Math.round(x).toLocaleString(), e) {
      el = $(el);
      return V.tween(start, dur, p => { el.textContent = fmt(lerp(a, b, p)); }, e);
    },
    rand(seed = 1) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); },
    ready: [],
  };
  window.V = V;

  // ---- stage scaling: author everything in 1920x1080 inside #stage ----
  function fit() {
    const st = document.getElementById('stage');
    if (!st) return;
    const k = Math.min(innerWidth / 1920, innerHeight / 1080);
    st.style.transform = `scale(${k})`;
  }
  addEventListener('resize', fit);

  // ---- chrome: chapter title chip + segmented progress bar ----
  function buildChrome() {
    const st = document.getElementById('stage');
    if (!st) return;
    const c = ch.chrome || {};
    if (c.chapterTitle !== false && ch.count > 0) {
      const chip = document.createElement('div');
      chip.className = 'vis-chip';
      chip.innerHTML = `<span class="vis-chip-n">${String(ch.index + 1).padStart(2, '0')}</span><span class="vis-chip-t"></span>`;
      chip.querySelector('.vis-chip-t').textContent = ch.title;
      st.appendChild(chip);
      at(-Infinity, t => {
        const a = clamp(t / 0.5), b = clamp((t - 3.2) / 0.6);
        chip.style.opacity = ease.smooth(a) * (1 - ease.smooth(b));
        chip.style.transform = `translateY(${(1 - ease.smooth(a)) * -12}px)`;
      }, true);
    }
    if (c.progress !== false && ch.total > 0) {
      const bar = document.createElement('div');
      bar.className = 'vis-progress';
      const fill = document.createElement('div');
      fill.className = 'vis-progress-fill';
      bar.appendChild(fill);
      (ch.offsets || []).slice(1).forEach(o => {
        const tick = document.createElement('i');
        tick.style.left = (100 * o / ch.total) + '%';
        bar.appendChild(tick);
      });
      st.appendChild(bar);
      const off = (ch.offsets || [0])[ch.index] || 0;
      at(-Infinity, t => { fill.style.width = (100 * clamp((off + t) / ch.total)) + '%'; }, true);
    }
  }

  // ---- seeking: __seek(t) must give the same frame for the same t in any seek order ----
  // Web Animations: getAnimations() drops finished fill:none animations, so keep every one ever seen.
  const anims = new Set();
  const collect = () => { for (const a of document.getAnimations()) if (!anims.has(a)) { a.pause(); anims.add(a); } };
  // Attribute baseline: value of every attribute a per-frame function writes, as it stood after apply(0).
  const base = new Map(); // element -> Map(`${namespace} ${localName}` -> {ns, local, name, v: value | null})
  // Qualified names (xlink:href) of prefixed attributes, read before any callback can remove one: a removal's
  // MutationRecord has no prefix. ponytail: only elements present at the first seek; scan new ones if a scene needs it.
  const names = new Map(); // element -> Map(`${namespace} ${localName}` -> qualified name)
  const mo = new MutationObserver(() => {});
  const cmp = (x, y) => (x > y) - (x < y);
  let first = true;
  function apply(t) {
    if (first) {
      mo.observe(document.documentElement, { attributes: true, attributeOldValue: true, subtree: true });
      for (const el of document.querySelectorAll('*')) for (const a of el.attributes) {
        if (a.prefix) (names.get(el) ?? names.set(el, new Map()).get(el)).set(a.namespaceURI + ' ' + a.localName, a.name);
      }
    }
    mo.takeRecords(); // writes made outside a seek (resize, devtools) are not baseline
    // ponytail: restore compares values only, so a hook that swaps the prefix (xlink:href -> alt:href, same
    // namespace and value) keeps its prefix at the next seek; compare the qualified name too if a scene does that.
    for (const [el, attrs] of base) for (const a of attrs.values()) {
      if (el.getAttributeNS(a.ns, a.local) !== a.v) a.v === null ? el.removeAttributeNS(a.ns, a.local) : el.setAttributeNS(a.ns, a.name, a.v);
    }
    fit(); // the baseline may hold #stage's style from an older viewport
    mo.takeRecords();
    collect();
    for (const a of anims) a.currentTime = t * 1000;
    // Sort tweens by start; each hook then runs right after the last-sorted tween registered before it.
    const tw = fns.filter(x => !x.hook).sort((a, b) => {
      const sa = a.s <= t, sb = b.s <= t;
      return sa !== sb ? sa - sb : sa ? cmp(a.s, b.s) : cmp(b.s, a.s);
    });
    tw.forEach((x, k) => { x.k = k; });
    const lead = [], after = tw.map(() => []);
    let last = -1;
    for (const x of fns) if (!x.hook) last = Math.max(last, x.k); else (last < 0 ? lead : after[last]).push(x);
    for (const x of lead) x.f(t);
    tw.forEach((x, k) => { x.f(t); for (const h of after[k]) h.f(t); });
    for (const r of mo.takeRecords()) {
      const el = r.target, ns = r.attributeNamespace, local = r.attributeName, key = ns + ' ' + local;
      let m = base.get(el);
      if (!m) base.set(el, (m = new Map()));
      if (m.has(key)) continue;
      // One-time setup inside a tween's first call (B.circumscribe) happens during apply(0) and is baseline.
      const v = first ? el.getAttributeNS(ns, local) : r.oldValue;
      m.set(key, { ns, local, v, name: el.getAttributeNodeNS(ns, local)?.name ?? names.get(el)?.get(key) ?? local });
    }
    first = false;
  }
  const raf = () => new Promise(r => requestAnimationFrame(() => r()));
  window.__seek = async t => { apply(t); await raf(); };

  window.__ready = (async () => {
    await new Promise(r => (document.readyState === 'loading' ? addEventListener('DOMContentLoaded', r) : r()));
    collect(); // pause CSS animations before slow font loads let short ones finish unseen
    if (!injected) ch.duration = ch.total = Number(document.body.dataset.duration) || 8;
    fit();
    buildChrome();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Scene assets did not become ready within 4 seconds')), 4000);
    });
    const prepare = async () => {
      await Promise.all([document.fonts.ready, ...V.ready]);
      if (typeof window.scene === 'function') await window.scene(V);
      apply(0);
      // Scene construction can introduce KaTeX glyphs and start new font loads.
      document.body.getBoundingClientRect();
      await document.fonts.ready;
      await raf();
    };
    try { await Promise.race([prepare(), timeout]); }
    finally { clearTimeout(timer); }
    return { duration: ch.duration };
  })();

  // ---- preview: opened directly in a browser, play in real time ----
  if (!injected) {
    window.__ready.then(() => {
      const t0 = performance.now();
      const loop = () => {
        const t = ((performance.now() - t0) / 1000) % ch.duration;
        apply(t);
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    });
  }
})();
