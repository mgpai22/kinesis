// Seek purity check for runtime/runtime.js: every t must give the same computed styles in any seek order.
// Usage: bun dev/seek-probe.ts [path/to/runtime.js]
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as Playwright from 'playwright';
import { launchChromium } from '../skills/kinesis/scripts/src/browser.ts';

const scripts = path.join(import.meta.dir, '..', 'skills', 'kinesis', 'scripts');
// Playwright lives in the skill's node_modules, not next to this file, so resolve it from there.
const { chromium } = createRequire(path.join(scripts, 'package.json'))('playwright') as typeof Playwright;
const runtime = path.resolve(process.argv[2] ?? path.join(scripts, 'runtime', 'runtime.js'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-seek-'));
const file = path.join(dir, 'probe.html');
fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8">
<script src="${pathToFileURL(runtime).href}"></script>
<style>#stage div{position:absolute;width:50px;height:50px;background:#fff}
@keyframes pop{from{opacity:0}to{opacity:1}} #k{animation:pop .4s linear}</style></head>
<body><div id="stage"><div id="a"></div><div id="b"></div><div id="c"></div><div id="d"></div><div id="k"></div>
<div id="lazy"></div><div id="pkt"></div><div id="lib"></div><div id="h"></div><div id="hr"></div><div id="lbl"></div>
<svg><use id="x" xlink:href="#early"/><use id="y" xlink:href="#dot"/></svg></div>
<script>
window.scene = V => {
  V.fadeIn('#a', 1, 1); V.fadeOut('#a', 4, 1);
  V.fadeOut('#b', 4, 1); V.fadeIn('#b', 1, 1);           // registered in reverse order
  V.move('#c', 1, 1, { x: 100 }); V.move('#c', 3, 1, { x: 300 }); // second move must not show its p=0 before 3 s
  document.getElementById('d').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, fill: 'none' });
  const lazy = document.getElementById('lazy'); let once = false;
  V.tween(2, 1, p => { if (!once) { lazy.setAttribute('data-x', 'set'); lazy.style.outlineWidth = '7px'; once = true; } lazy.style.left = 100 * p + 'px'; });
  const pkt = document.getElementById('pkt');
  V.tween(2, 1, k => { pkt.style.opacity = k > 0 && k < 1 ? 1 : 0; });
  const lib = document.getElementById('lib');          // renders only when its time changes, like GSAP
  V.register({ _t: null, seek(t) { if (t === this._t) return; this._t = t; lib.style.width = 10 * Math.min(t, 3) + 'px'; } });
  const x = document.getElementById('x'), XL = 'http://www.w3.org/1999/xlink';
  V.tween(2, 1, p => { if (p > 0) x.setAttributeNS(XL, 'xlink:href', '#late'); });
  const y = document.getElementById('y'), lbl = document.getElementById('lbl');
  V.on(t => { if (t >= 2) y.removeAttributeNS(XL, 'href'); lbl.setAttribute('data-x', y.getAttribute('xlink:href') ?? 'missing'); });
  V.fadeIn('#h', 1, 1);
  const h = document.getElementById('h'), hr = document.getElementById('hr');
  V.on(() => { hr.setAttribute('data-x', h.style.opacity); }); // must read #h after its fade, registered before it
  const stage = document.getElementById('stage');
  V.tween(0, 1, p => { stage.style.outlineWidth = p + 'px'; }); // a #stage write must not freeze its fit transform
};
</script></body></html>`);

const ids = ['a', 'b', 'c', 'd', 'k', 'lazy', 'pkt', 'lib', 'h', 'hr', 'x', 'lbl'];
const browser = await launchChromium(chromium);
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
// The page globals runtime.js defines; the probe page is ours, so the cast is the boundary.
type Rt = { __CHAPTER: unknown; __ready: Promise<unknown>; __seek: (t: number) => Promise<void> };
await page.addInitScript(() => { (window as unknown as Rt).__CHAPTER = { duration: 6, total: 6, chrome: { chapterTitle: false, progress: false } }; });
await page.goto(pathToFileURL(file).href);
await page.evaluate(() => (window as unknown as Rt).__ready);
const snap = (t: number) => page.evaluate(async ({ t, ids }) => {
  await (window as unknown as Rt).__seek(t);
  return Object.fromEntries(ids.map(id => {
    const el = document.getElementById(id)!, s = getComputedStyle(el);
    return [id, `${(+s.opacity).toFixed(3)} ${s.transform} ${s.width} ${s.left} ${s.outlineWidth} ${el.getAttribute('data-x')} ${el.getAttributeNS('http://www.w3.org/1999/xlink', 'href')}`];
  }));
}, { t, ids });

const ts = [0, 0.1, 0.25, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6];
const at = (t: number, id: string) => ref.get(t)?.[id] ?? '';
const ref = new Map<number, Record<string, string>>();
for (const t of ts) ref.set(t, await snap(t));
let s = 7;
const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const orders = { backward: [...ts].reverse(), random: Array.from({ length: 60 }, () => ts[Math.floor(rnd() * ts.length)] ?? 0) };
let bad = 0;
for (const [name, order] of Object.entries(orders)) for (const t of order) {
  const got = await snap(t);
  for (const id of ids) if (got[id] !== at(t, id)) { bad++; console.log(`${name} t=${t} #${id}: ${got[id]} != ${at(t, id)}`); }
}
const op = (t: number, id: string) => +(at(t, id).split(' ')[0] ?? NaN);
const expect = (ok: boolean, msg: string) => { if (!ok) { bad++; console.log('expected', msg); } };
for (const id of ['a', 'b']) {
  expect(op(0, id) === 0 && op(3, id) === 1 && op(6, id) === 0, `#${id} fades in at 1 s and out at 4 s`);
}
expect(at(2.5, 'c').includes('matrix(1, 0, 0, 1, 100, 0)'), '#c holds x=100 between the two moves');
expect(at(6, 'c').includes('matrix(1, 0, 0, 1, 300, 0)'), '#c ends at x=300');
expect(Math.abs(op(0.25, 'd') - 0.5) < 0.01 && op(1, 'd') === 1, 'fill:none animation reads 0.5 at 0.25 s');
expect(Math.abs(op(0.1, 'k') - 0.25) < 0.01, 'CSS @keyframes reads 0.25 at 0.1 s');
expect(at(0, 'lazy').includes('7px set '), 'one-time setup inside a tween survives restores');
expect(op(2.5, 'pkt') === 1 && op(4, 'pkt') === 0, 'generic tween packet visible only mid-tween');
expect(at(1, 'lib').includes('10px') && at(5, 'lib').includes('30px'), 'registered seekable follows t');
expect(at(0, 'x').endsWith('#early') && at(4, 'x').endsWith('#late'), 'xlink:href set at 2 s is restored before 2 s');
expect(at(0, 'hr').includes(' 0 ') && at(3, 'hr').includes(' 1 '), 'V.on reads #h after the tween registered before it');
const lbl: (string | undefined)[] = [];
for (const t of [0, 2, 0]) lbl.push((await snap(t)).lbl?.split(' ').at(-2));
expect(lbl.join() === '#dot,missing,#dot', `xlink:href removed at 2 s comes back with its prefix (got ${lbl.join()})`);
await page.setViewportSize({ width: 960, height: 540 });
await page.waitForFunction(() => innerWidth === 960 && getComputedStyle(document.getElementById('stage')!).transform.startsWith('matrix(0.5,'));
await snap(3);
const fit = await page.evaluate(() => getComputedStyle(document.getElementById('stage')!).transform);
expect(fit.startsWith('matrix(0.5, 0, 0, 0.5,'), `#stage keeps its 0.5 fit after a resize and a seek (got ${fit})`);
await browser.close();
fs.rmSync(dir, { recursive: true });
console.log(bad ? `FAIL: ${bad} mismatches` : `ok: ${ts.length} times, forward/backward/random seeks identical`);
process.exit(bad ? 1 : 0);
