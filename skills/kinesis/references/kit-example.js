/* Example shared scene kit (global G): SVG + label helpers, keyframed values, flows.
   Copy into <work>/scenes/kit.js, load with <script src="kit.js"></script> after 3blue.js, and adapt.
   Everything is a pure function of t. */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const C = {
    BLUE: '#58C4DD', BLUE_E: '#1C758A', TEAL: '#5CD0B3', GREEN: '#83C167', YELLOW: '#FFFF00',
    YD: '#F4D345', GOLD: '#F0AC5F', RED: '#FC6255', PURPLE: '#9A72AC', GREY: '#888888', GB: '#BBBBBB', WHITE: '#FFFFFF',
  };
  const stage = () => document.getElementById('stage');
  const G = {
    C,
    svg() {
      const s = document.createElementNS(NS, 'svg');
      s.setAttribute('class', 'plane'); s.setAttribute('viewBox', '0 0 1920 1080');
      stage().appendChild(s); return s;
    },
    el(tag, attrs = {}, parent) {
      const e = document.createElementNS(NS, tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      if (parent) parent.appendChild(e); return e;
    },
    g(parent) { return G.el('g', {}, parent); },
    rect(p, x, y, w, h, a = {}) { return G.el('rect', Object.assign({ x, y, width: w, height: h, fill: 'none' }, a), p); },
    circle(p, cx, cy, r, a = {}) { return G.el('circle', Object.assign({ cx, cy, r, fill: C.WHITE }, a), p); },
    line(p, x1, y1, x2, y2, a = {}) { return G.el('line', Object.assign({ x1, y1, x2, y2, stroke: C.WHITE, 'stroke-width': 3, 'stroke-linecap': 'round' }, a), p); },
    path(p, d, a = {}) { return G.el('path', Object.assign({ d, fill: 'none', stroke: C.WHITE, 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, a), p); },
    text(p, x, y, s, o = {}) {
      const t = G.el('text', { x, y, 'text-anchor': o.anchor || 'middle' }, p);
      t.textContent = s;
      t.style.fill = o.color || C.WHITE; t.style.fontSize = (o.size || 32) + 'px';
      if (o.mono) t.style.fontFamily = 'JetBrains Mono, Consolas, monospace';
      return t;
    },
    arrow(p, x1, y1, x2, y2, color = C.WHITE, w = 5, h = 20) {
      const g = G.g(p);
      const a = Math.atan2(y2 - y1, x2 - x1);
      const line = G.line(g, x1, y1, x2 - Math.cos(a) * h * 0.8, y2 - Math.sin(a) * h * 0.8, { stroke: color, 'stroke-width': w });
      const pt = (da, r) => `${x2 + Math.cos(a + da) * r},${y2 + Math.sin(a + da) * r}`;
      G.el('polygon', { points: `${x2},${y2} ${pt(Math.PI * 0.82, h)} ${pt(-Math.PI * 0.82, h)}`, fill: color }, g);
      g.line = line; return g;
    },
    /* HTML label; tex:true renders KaTeX. center:true centres on x. */
    label(html, x, y, o = {}) {
      const d = document.createElement('div');
      d.className = 'abs';
      d.style.left = x + 'px'; d.style.top = y + 'px'; d.style.whiteSpace = 'nowrap';
      if (o.color) d.style.color = o.color;
      d.style.fontSize = (o.size || 44) + 'px';
      if (o.center) { d.style.transform = 'translate(-50%,0)'; d.style.textAlign = 'center'; }
      if (o.right) { d.style.transform = 'translate(-100%,0)'; d.style.textAlign = 'right'; }
      if (o.tex) B.tex(d, html); else d.innerHTML = html;
      if (o.bg) { d.style.background = '#000'; d.style.padding = '10px 20px'; }
      stage().appendChild(d);
      d.style.opacity = 0;
      return d;
    },
    /* keyframed value: ks = [[t, v], ...], smooth between; set(el, v) */
    keys(V, el, ks, set) {
      el = V.$(el);
      set = set || ((e, v) => { e.style.opacity = v; });
      V.on(t => {
        let v;
        if (t <= ks[0][0]) v = ks[0][1];
        else if (t >= ks[ks.length - 1][0]) v = ks[ks.length - 1][1];
        else for (let i = 0; i < ks.length - 1; i++) {
          const [a, va] = ks[i], [b, vb] = ks[i + 1];
          if (t >= a && t <= b) { const p = b > a ? V.ease.smooth((t - a) / (b - a)) : 1; v = va + (vb - va) * p; break; }
        }
        set(el, v);
      });
      return el;
    },
    /* opacity schedule shorthand: show at t (fade d), then optional [t, v] pairs */
    show(V, el, t, d = 0.8, ...rest) {
      const ks = [[t, 0], [t + d, 1]];
      rest.forEach(([tt, v, dd = 0.8]) => { ks.push([tt, ks[ks.length - 1][1]]); ks.push([tt + dd, v]); });
      return G.keys(V, el, ks);
    },
    /* dots flowing along a path between t0 and t1 */
    flow(V, svg, pathEl, t0, t1, o = {}) {
      const n = o.n || 6, period = o.period || 1.6, color = o.color || C.BLUE, r = o.r || 7;
      const L = pathEl.getTotalLength();
      const dots = [];
      for (let i = 0; i < n; i++) dots.push(G.circle(svg, -50, -50, r, { fill: color, opacity: 0 }));
      V.on(t => {
        const live = t >= t0 && t <= t1;
        const env = live ? Math.min(1, (t - t0) / 0.4, (t1 - t) / 0.4) : 0;
        dots.forEach((d, i) => {
          const ph = (((t - t0) / period + i / n) % 1 + 1) % 1;
          const pt = pathEl.getPointAtLength(L * ph);
          d.setAttribute('cx', pt.x); d.setAttribute('cy', pt.y);
          d.setAttribute('opacity', env * Math.min(1, ph / 0.08, (1 - ph) / 0.08));
        });
      });
      return dots;
    },
    /* move an element along a straight line using transform translate */
    slide(V, el, t, d, dx, dy, from = [0, 0]) {
      el = V.$(el);
      return V.tween(t, d, p => { el.setAttribute('transform', `translate(${from[0] + (dx - from[0]) * p},${from[1] + (dy - from[1]) * p})`); }, 'smooth');
    },
  };
  window.G = G;
})();
