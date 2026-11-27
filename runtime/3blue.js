/* 3blue helper kit (global B). Load after runtime.js and local katex.min.js.
 * Mirrors manim's vocabulary so scenes read like 3Blue1Brown animations.
 *
 *   B.C                       palette (B.C.BLUE ...)
 *   B.tex(el, latex, {display, color})   render LaTeX with KaTeX
 *   B.write(el, start, dur)   manim Write: left-to-right reveal with a soft leading edge
 *   B.drawThenFill(svgEl, start, dur)    DrawBorderThenFill for filled SVG shapes
 *   B.transform(a, b, start, dur)        morph a into b's place (FLIP + crossfade)
 *   B.indicate(el, start, dur=1, color)  pulse scale + tint (manim Indicate)
 *   B.circumscribe(el, start, dur, color) draw a box around el, then fade it
 *   B.lagged(els, start, each, lag, fn)  LaggedStart: fn(el, start, each) per element
 *   B.plane(svg, opts) -> P   NumberPlane; P.c2p(x,y) -> [px,py], P.p2c
 *   B.plot(P, f, {color, x0, x1, n})  -> <path> (animate with V.draw)
 *   B.vector(P, x, y, color)  -> <g> arrow from origin
 *   B.dot(P, x, y, color, r)  -> <circle>
 */
(function () {
  const V = window.V;
  const NS = 'http://www.w3.org/2000/svg';
  const C = {
    BLUE: '#58C4DD', BLUE_E: '#1C758A', BLUE_D: '#29ABCA', TEAL: '#5CD0B3', GREEN: '#83C167',
    YELLOW: '#FFFF00', YELLOW_D: '#F4D345', GOLD: '#F0AC5F', RED: '#FC6255', MAROON: '#C55F73',
    PURPLE: '#9A72AC', PINK: '#D147BD', GREY: '#888888', GREY_B: '#BBBBBB', WHITE: '#FFFFFF',
  };
  const mk = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const $ = V.$;

  const B = {
    C, mk,
    tex(el, latex, o = {}) {
      el = $(el);
      if (window.katex) katex.render(latex, el, { displayMode: !!o.display, throwOnError: false, output: 'html' });
      else el.textContent = latex;
      if (o.color) el.style.color = o.color;
      return el;
    },
    write(el, start, dur = 1.2) {
      el = $(el);
      el.style.opacity = 0;
      return V.tween(start, dur, p => {
        el.style.opacity = p > 0 ? 1 : 0;
        const edge = p * 112 - 6;
        el.style.webkitMaskImage = el.style.maskImage =
          `linear-gradient(90deg, #000 ${edge}%, rgba(0,0,0,.25) ${edge + 4}%, transparent ${edge + 8}%)`;
        if (p >= 1) el.style.webkitMaskImage = el.style.maskImage = 'none';
      }, 'linear');
    },
    drawThenFill(el, start, dur = 1.5) {
      el = $(el);
      const L = el.getTotalLength ? el.getTotalLength() : 1000;
      const fo = el.getAttribute('fill-opacity') || 1;
      el.style.strokeDasharray = L;
      return V.tween(start, dur, p => {
        const a = V.clamp(p / 0.6), b = V.clamp((p - 0.5) / 0.5);
        el.style.strokeDashoffset = L * (1 - V.ease.smooth(a));
        el.style.fillOpacity = fo * V.ease.smooth(b);
      }, 'linear');
    },
    transform(a, b, start, dur = 1) {
      a = $(a); b = $(b);
      b.style.opacity = 0;
      let d = null;
      return V.tween(start, dur, p => {
        if (!d) {
          const st = document.getElementById('stage');
          const k = st.getBoundingClientRect().width / 1920;
          const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          d = { dx: (rb.left + rb.width / 2 - ra.left - ra.width / 2) / k, dy: (rb.top + rb.height / 2 - ra.top - ra.height / 2) / k,
                s: rb.width / Math.max(1, ra.width) };
        }
        const s = V.lerp(1, d.s, p);
        a.style.transform = `translate(${d.dx * p}px, ${d.dy * p}px) scale(${s})`;
        a.style.opacity = 1 - V.clamp((p - 0.3) / 0.5);
        b.style.opacity = V.clamp((p - 0.35) / 0.5);
      }, 'smooth');
    },
    indicate(el, start, dur = 1, color = C.YELLOW) {
      el = $(el);
      const base = el.style.color;
      return V.tween(start, dur, p => {
        const q = V.ease.there_and_back(p);
        el.style.transform = `scale(${1 + 0.2 * q})`;
        el.style.color = q > 0.02 ? color : base;
        el.style.filter = q > 0.02 ? `drop-shadow(0 0 ${12 * q}px ${color})` : '';
      }, 'linear');
    },
    circumscribe(el, start, dur = 1.6, color = C.YELLOW) {
      el = $(el);
      const st = document.getElementById('stage');
      const svg = mk('svg', { class: 'plane' }, st);
      const r = mk('rect', { fill: 'none', stroke: color, 'stroke-width': 5, rx: 8 }, svg);
      let L = 0;
      return V.tween(start, dur, p => {
        if (!L) {
          const k = st.getBoundingClientRect().width / 1920, s = st.getBoundingClientRect(), b = el.getBoundingClientRect(), pad = 18;
          r.setAttribute('x', (b.left - s.left) / k - pad); r.setAttribute('y', (b.top - s.top) / k - pad);
          r.setAttribute('width', b.width / k + 2 * pad); r.setAttribute('height', b.height / k + 2 * pad);
          L = r.getTotalLength(); r.style.strokeDasharray = L;
        }
        r.style.strokeDashoffset = L * (1 - V.ease.smooth(V.clamp(p / 0.6)));
        r.style.opacity = p <= 0 ? 0 : 1 - V.ease.smooth(V.clamp((p - 0.7) / 0.3));
      }, 'linear');
    },
    lagged(els, start, each, lag, fn) {
      [...els].forEach((el, i) => fn(el, start + i * lag, each));
      return V;
    },
    plane(svg, o = {}) {
      svg = $(svg);
      const P = Object.assign({ x: [-8, 8], y: [-4, 4], origin: [960, 500], unit: 100, faint: true, labels: false }, o);
      const [ox, oy] = P.origin, u = P.unit;
      P.c2p = (x, y) => [ox + x * u, oy - y * u];
      P.p2c = (px, py) => [(px - ox) / u, (oy - py) / u];
      const g = mk('g', {}, svg);
      P.group = g;
      for (let x = Math.ceil(P.x[0]); x <= P.x[1]; x++) {
        if (P.faint && x + .5 <= P.x[1]) mk('line', { class: 'grid faint', x1: ox + (x + .5) * u, x2: ox + (x + .5) * u, y1: oy - P.y[1] * u, y2: oy - P.y[0] * u }, g);
        if (x) mk('line', { class: 'grid', x1: ox + x * u, x2: ox + x * u, y1: oy - P.y[1] * u, y2: oy - P.y[0] * u }, g);
      }
      for (let y = Math.ceil(P.y[0]); y <= P.y[1]; y++) {
        if (P.faint && y + .5 <= P.y[1]) mk('line', { class: 'grid faint', y1: oy - (y + .5) * u, y2: oy - (y + .5) * u, x1: ox + P.x[0] * u, x2: ox + P.x[1] * u }, g);
        if (y) mk('line', { class: 'grid', y1: oy - y * u, y2: oy - y * u, x1: ox + P.x[0] * u, x2: ox + P.x[1] * u }, g);
      }
      mk('line', { class: 'axis', x1: ox + P.x[0] * u, x2: ox + P.x[1] * u, y1: oy, y2: oy }, g);
      mk('line', { class: 'axis', y1: oy - P.y[1] * u, y2: oy - P.y[0] * u, x1: ox, x2: ox }, g);
      if (P.labels) {
        for (let x = Math.ceil(P.x[0]); x <= P.x[1]; x++) if (x) mk('text', { x: ox + x * u, y: oy + 38, 'text-anchor': 'middle' }, g).textContent = x;
        for (let y = Math.ceil(P.y[0]); y <= P.y[1]; y++) if (y) mk('text', { x: ox - 18, y: oy - y * u + 10, 'text-anchor': 'end' }, g).textContent = y;
      }
      P.svg = svg;
      return P;
    },
    plot(P, f, o = {}) {
      const x0 = o.x0 ?? P.x[0], x1 = o.x1 ?? P.x[1], n = o.n ?? 400;
      let d = '';
      for (let i = 0; i <= n; i++) {
        const x = x0 + (x1 - x0) * i / n, y = f(x);
        if (!isFinite(y)) continue;
        const [px, py] = P.c2p(x, y);
        d += (d ? 'L' : 'M') + px.toFixed(2) + ' ' + py.toFixed(2);
      }
      return mk('path', { class: 'curve', d, stroke: o.color || C.YELLOW }, P.svg);
    },
    vector(P, x, y, color = C.YELLOW) {
      const g = mk('g', {}, P.svg);
      const [ax, ay] = P.c2p(0, 0), [bx, by] = P.c2p(x, y);
      const ang = Math.atan2(by - ay, bx - ax), h = 26;
      mk('line', { x1: ax, y1: ay, x2: bx - Math.cos(ang) * h * .8, y2: by - Math.sin(ang) * h * .8, stroke: color, 'stroke-width': 7, 'stroke-linecap': 'round' }, g);
      const p = (a, r) => `${bx + Math.cos(ang + a) * r},${by + Math.sin(ang + a) * r}`;
      mk('polygon', { points: `${bx},${by} ${p(Math.PI * .85, h)} ${p(-Math.PI * .85, h)}`, fill: color }, g);
      return g;
    },
    dot(P, x, y, color = C.WHITE, r = 10) {
      const [px, py] = P.c2p(x, y);
      return mk('circle', { cx: px, cy: py, r, fill: color }, P.svg);
    },
  };
  window.B = B;
})();

