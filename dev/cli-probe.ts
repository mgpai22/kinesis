// Offline CLI checks on throwaway work dirs: symlinked fixed outputs and runtime dirs, caption display from the
// current script, moved cues with and without failed-voice pointers, silent drafts, reserved chapter ids, music lint and own track,
// quiz checks and the lesson page, and the viewer text check.
// Needs ffmpeg and Playwright Chromium.
// Usage: bun dev/cli-probe.ts
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as Playwright from 'playwright';
import { launchChromium } from '../skills/kinesis/scripts/src/browser.ts';
import { fishTextHash, takeHash } from '../skills/kinesis/scripts/src/tts.ts';
import { spokenWords } from '../skills/kinesis/scripts/src/words.ts';
import type { Storyboard } from '../skills/kinesis/scripts/src/types.ts';

// The launcher, run as the docs say (sh, or kinesis.cmd through cmd on Windows), so every probe also runs its Bun check and bootstrap.
const scripts = path.join(import.meta.dir, '..', 'skills', 'kinesis', 'scripts'), CLI = path.join(scripts, 'kinesis');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-cli-'));
// /s makes cmd strip only the outer quotes, so quoted paths with spaces pass through.
const run = (args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) => process.platform === 'win32'
  ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[`${CLI}.cmd`, ...args].map(a => `"${a}"`).join(' ')}"`], { ...opts, encoding: 'utf8', windowsVerbatimArguments: true })
  : spawnSync('sh', [CLI, ...args], { ...opts, encoding: 'utf8' });
const cli = (...args: string[]) => run(args);
const ok = (r: SpawnSyncReturns<string>, what: string) => assert.equal(r.status, 0, `${what}\n${r.stdout}\n${r.stderr}`);
const fails = (r: SpawnSyncReturns<string>, msg: string, what: string) => {
  assert.equal(r.status, 1, `${what} should fail\n${r.stdout}`);
  assert.match(r.stderr, new RegExp(msg), what);
};

function project(name: string, chapters: { id: string; narration: string; mood?: string; quiz?: unknown }[], extra: Partial<Storyboard> = {}) {
  const work = path.join(root, name, 'work');
  ok(cli('init', work), 'init');
  const f = path.join(work, 'storyboard.json'), sb = JSON.parse(fs.readFileSync(f, 'utf8')) as Storyboard;
  Object.assign(sb, extra, { chapters: chapters.map(c => ({ title: c.id, scene: 'scenes/01-hook.html', ...c })) });
  fs.writeFileSync(f, JSON.stringify(sb));
  return { work, sb };
}
// A take of `recorded` narration whose words carry `display` as stored by an older tts run; `audio` is its lavfi source.
// Written as tts does: generation audio/<id>/<gen>/take.{wav,json}, then the pointer audio/<id>.take.
const GEN = '1000000000000-00000000';
function take(work: string, sb: Storyboard, id: string, recorded: string, display: string[], audio = 'sine=f=220:r=48000') {
  const norms = spokenWords(recorded), words = norms.map((text, k) => ({ t: 0.3 * k, end: 0.3 * k + 0.25, text, display: display[k] }));
  const cues: Record<string, number> = {};
  for (const m of recorded.matchAll(/\{(\w+)\}/g)) cues[m[1]!] = words[spokenWords(recorded.slice(0, m.index)).length]!.t;
  const dir = path.join(work, 'audio', id, GEN);
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-t', '1.5', '-i', audio, '-ac', '1', path.join(dir, 'take.wav')]).status, 0);
  const source = fishTextHash(recorded, sb.tone);
  fs.writeFileSync(path.join(dir, 'take.json'), JSON.stringify({ source, words, cues, speech: 1.5, model: sb.model, voice: sb.voice }));
  fs.writeFileSync(path.join(work, 'audio', `${id}.take`), JSON.stringify({ gen: GEN, hash: takeHash(sb.model!, sb.voice!, source) }));
}
// Windows without Developer Mode refuses file symlinks (EPERM): plant none and return false so the caller skips its checks.
const plant = (victim: string, ...links: string[]) => {
  fs.writeFileSync(victim, 'victim');
  for (const l of links) {
    fs.mkdirSync(path.dirname(l), { recursive: true });
    try { fs.symlinkSync(victim, l); } catch (e) {
      if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
      console.log('skipping symlink checks: enable Windows Developer Mode to run them');
      return false;
    }
  }
  return true;
};
// Directory links: junctions on Windows need no privilege and still read as symlinks to lstat.
const dirLink = process.platform === 'win32' ? 'junction' : 'dir';
const replaced = (victim: string, ...links: string[]) => {
  assert.equal(fs.readFileSync(victim, 'utf8'), 'victim', 'a write followed a planted symlink');
  for (const l of links) assert.ok(fs.lstatSync(l).isFile(), `${l} is still a symlink`);
};

// Reserved ids name files the CLI writes for itself; other score-* ids stay free.
for (const id of ['report', 'score-0123456789abcdef']) fails(cli('brief', project(`reserved-${id}`, [{ id, narration: 'One two.' }]).work), 'reserved', id);
for (const id of ['score-face', 'score-1440000', 'console']) ok(cli('brief', project(`free-${id}`, [{ id, narration: 'One two.' }]).work), id);
// A chapter id, slug or title that would name a Windows device is refused on Windows and a warning elsewhere,
// so projects made on Linux or macOS still open.
const device = (r: SpawnSyncReturns<string>, what: string) => {
  if (process.platform === 'win32') return fails(r, 'reserved Windows device', what);
  ok(r, what);
  assert.match(r.stderr, /WARNING: .*reserved Windows device/, what);
};
for (const id of ['nul', 'com1']) device(cli('brief', project(`device-${id}`, [{ id, narration: 'One two.' }]).work), `id ${id}`);
device(cli('init', 'aux', '--out', root), 'slug aux');
device(cli('init', path.join(root, 'con-title', 'work'), '--title', 'CON.mp4'), 'title CON.mp4');
// Run by Bun without exactly the launchers' flags, kinesis.ts refuses and prints the launcher command instead.
{
  const ts = path.join(scripts, 'kinesis.ts'), nul = process.platform === 'win32' ? 'NUL' : '/dev/null';
  const alt = path.join(root, 'alt.toml'), pre = path.join(root, 'pre.ts');
  fs.writeFileSync(alt, '');
  fs.writeFileSync(pre, '');
  const bun = (...flags: string[]) => spawnSync(process.execPath, [...flags, ts, 'help'], { cwd: root, encoding: 'utf8' });
  const refused = 'run Bun with --no-env-file and --config=.*, without --env-file or --preload, as in: ';
  for (const flags of [[], ['--no-env-file'], [`--config=${nul}`], ['--no-env-file', '--config='], ['--no-env-file', `--config=${alt}`],
    ['--no-env-file', `--config=${nul}`, `--config=${alt}`], ['--no-env-file', `--config=${nul}`, `--env-file=${alt}`],
    ['--no-env-file', `--config=${nul}`, '--preload', pre], ['--no-env-file', `--config=${nul}`, '-r', pre]]) {
    fails(bun(...flags), refused, `bun ${flags.join(' ')} kinesis.ts`);
  }
  ok(bun('--no-env-file', `--config=${nul}`), `bun --no-env-file --config=${nul} kinesis.ts`);
}

// The project in the current directory cannot steer kinesis: its .env and bunfig.toml are ignored.
{
  const proj = path.join(root, 'env-proj'), home = path.join(root, 'env-home');
  fs.mkdirSync(proj);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(proj, '.env'), 'KINESIS_DEPS=./evil\nKINESIS_OUT=./evil-out\n');
  fs.writeFileSync(path.join(proj, 'bunfig.toml'), 'preload = ["./preload.ts"]\n');
  fs.writeFileSync(path.join(proj, 'preload.ts'), 'import { writeFileSync } from "node:fs";\nwriteFileSync("preloaded", "");\n');
  // A fake HOME shows where KINESIS_OUT falls back to; the real cache keeps the installed dependencies.
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'),
    PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}` };
  delete env.KINESIS_DEPS;
  delete env.KINESIS_OUT;
  const r = run(['init', 'env-probe'], { cwd: proj, env });
  ok(r, 'init beside a hostile .env');
  assert.equal(r.stdout.trim().split('\n').at(-1), path.join(home, 'Videos', 'kinesis', 'env-probe', 'work'));
  assert.deepEqual(fs.readdirSync(proj).sort(), ['.env', 'bunfig.toml', 'preload.ts'], 'the project .env or bunfig.toml took effect');
}

// A failed term audit prints launcher commands on the resolved work dir, quoted for the shell the docs give
// (PowerShell on Windows, running this Bun), never a bare `kinesis`.
{
  const { work } = project('terms-hint', [{ id: 'c1', narration: 'One two.' }]);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const launcher = process.platform === 'win32' ? `& '[^']+' --no-env-file --config=NUL ${esc(`'${path.join(scripts, 'kinesis.ts')}'`)}` : esc(`sh '${CLI}'`);
  const cmd = `${launcher} terms ${esc(`'${work}'`)}`, r = cli('terms', work, '--check');
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, new RegExp(`Run ${cmd}, .*then run ${cmd} --check\\.`, 's'));
}

// init refuses to copy the runtime through a symlinked work/runtime/ or a link inside it.
{
  const { work } = project('runtime-link', [{ id: 'c1', narration: 'One two.' }]);
  const elsewhere = path.join(root, 'elsewhere'), rt = path.join(work, 'runtime');
  fs.mkdirSync(elsewhere);
  fs.rmSync(path.join(rt, 'katex'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(rt, 'katex'), dirLink);
  fails(cli('init', work), 'symlink', 'linked runtime/katex');
  fs.rmSync(rt, { recursive: true });
  fs.symlinkSync(elsewhere, rt, dirLink);
  fails(cli('init', work), 'symlink', 'linked runtime/');
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'init copied through a symlink');
}

// A moved cue without a failure pointer (a forced revoice that threw) still stops brief until tts reruns.
{
  const { work, sb } = project('moved', [{ id: 'c1', narration: '{a} one two three.' }]);
  take(work, sb, 'c1', '{a} one two three.', []);
  ok(cli('brief', work), 'unmoved cue');
  const f = path.join(work, 'storyboard.json'), moved = JSON.parse(fs.readFileSync(f, 'utf8')) as Storyboard;
  moved.chapters[0]!.narration = 'one {a} two three.';
  fs.writeFileSync(f, JSON.stringify(moved));
  fails(cli('brief', work), 'c1: cues changed since the last tts run; run tts', 'moved cue without failure pointer');
}

// A failed voice check newer than the take stops brief; an older one (a passing take whose cleanup could not remove
// the failed pointer) does not.
{
  const { work, sb } = project('failed', [{ id: 'c1', narration: '{a} one two three.' }]);
  take(work, sb, 'c1', '{a} one two three.', []);
  const failed = path.join(work, 'audio', 'c1.failed');
  fs.writeFileSync(failed, JSON.stringify({ gen: '0000000000001-00000000', hash: '' }));
  ok(cli('brief', work), 'older failure pointer');
  fs.writeFileSync(failed, JSON.stringify({ gen: '2000000000000-00000000', hash: '' }));
  fails(cli('brief', work), 'c1: last voice check failed \\(see audio.c1.failed.2000000000000-00000000.take\\.json\\)', 'newer failure pointer');
}

// tts refuses a symlinked audio/<id>/failed before a cached take that fails its recheck is written through it. HOME
// points at an empty folder and FISH_API_KEY is unset, so a regression fails without a Fish call.
{
  const { work, sb } = project('failed-link', [{ id: 'c1', narration: 'One two three.' }]);
  take(work, sb, 'c1', 'One two three.', []);
  const json = path.join(work, 'audio', 'c1', GEN, 'take.json');
  fs.writeFileSync(json, JSON.stringify({ ...JSON.parse(fs.readFileSync(json, 'utf8')), asr: [{ text: 'one', t: 0, end: 0.25 }] }));
  const outside = path.join(root, 'failed-link', 'outside'), home = path.join(root, 'failed-link', 'home');
  fs.mkdirSync(outside); fs.mkdirSync(home);
  fs.symlinkSync(outside, path.join(work, 'audio', 'c1', 'failed'), dirLink);
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache') };
  delete env.FISH_API_KEY;
  fails(run(['tts', work, '--skip-audit'], { env }), 'resolves outside', 'symlinked audio/c1/failed');
  assert.deepEqual(fs.readdirSync(outside), [], 'tts wrote a failed take through audio/c1/failed');
}

// tts refuses an audio/ that points outside work/ even when audio/c1/failed links back inside it. A regression commits
// the cached take (cue moved, --no-check) outside work/ without a Fish call.
{
  const { work, sb } = project('audio-escape', [{ id: 'c1', narration: 'one {a} two three.' }]);
  take(work, sb, 'c1', '{a} one two three.', []);
  const outside = path.join(root, 'audio-escape', 'outside'), inside = path.join(work, 'inside');
  fs.renameSync(path.join(work, 'audio'), outside);
  fs.symlinkSync(outside, path.join(work, 'audio'), dirLink);
  fs.mkdirSync(inside);
  fs.symlinkSync(inside, path.join(outside, 'c1', 'failed'), dirLink);
  const list = () => [fs.readdirSync(outside).sort(), fs.readdirSync(path.join(outside, 'c1')).sort()], seen = list();
  fails(run(['tts', work, '--skip-audit', '--no-check']), 'resolves outside', 'escaped audio/ with a leaf back inside');
  assert.deepEqual(list(), seen, 'tts wrote through an escaped audio/');
}

// A take counts only through its pointer: a generation with no pointer, or a pointer with the wrong hash (a commit
// that stopped before the swap), stops render and frame; the matching pointer lets them run.
{
  const { work, sb } = project('uncommitted', [{ id: 'c1', narration: 'One two three.' }]);
  take(work, sb, 'c1', 'One two three.', []);
  const pointer = path.join(work, 'audio', 'c1.take'), committed = fs.readFileSync(pointer, 'utf8');
  for (const mark of [null, JSON.stringify({ gen: GEN, hash: 'stale' })]) {
    if (mark === null) fs.rmSync(pointer); else fs.writeFileSync(pointer, mark);
    for (const args of [['render', work, '--only', 'c1', '--no-stitch', '--res', '320x180', '--fps', '10'], ['frame', work, 'c1', '0.5', '--w', '320']]) {
      fails(cli(...args), 'c1: no committed take for the current narration; run tts', `${args[0]} with pointer ${mark}`);
    }
  }
  fs.writeFileSync(pointer, committed);
  ok(cli('render', work, '--only', 'c1', '--no-stitch', '--res', '320x180', '--fps', '10'), 'render with committed take');
  ok(cli('frame', work, 'c1', '0.5', '--w', '320'), 'frame with committed take');
}

// Silent drafts (no take anywhere) encode with and without music.
for (const enabled of [false, true]) {
  const { work } = project(`silent-${enabled}`, [{ id: 'c1', narration: 'Nothing voiced yet.' }], { music: { enabled, volume: 0.42 } });
  ok(cli('render', work, '--res', '320x180', '--fps', '10'), `silent draft, music ${enabled}`);
  assert.ok(fs.statSync(path.join(work, 'draft', 'out.mp4')).size > 0);
}
// An all-zero take skips loudnorm (NaN otherwise) and encodes with and without music.
for (const enabled of [false, true]) {
  const { work, sb } = project(`zero-${enabled}`, [{ id: 'c1', narration: 'One two.' }], { music: { enabled, volume: 0.42 } });
  take(work, sb, 'c1', 'One two.', [], 'anullsrc=r=48000:cl=mono');
  ok(cli('render', work, '--res', '320x180', '--fps', '10'), `all-zero take, music ${enabled}`);
  assert.ok(fs.statSync(path.join(work, 'draft', 'out.mp4')).size > 0);
}

// Music lint: unknown moods and non-integer seeds stop; a missing track stops; a track with music off only warns.
// A storyboard with its own track and chapter moods renders; the track replaces the score.
{
  const music = (extra: object) => ({ music: { enabled: true, volume: 0.42, ...extra } }) as Partial<Storyboard>;
  fails(cli('brief', project('mood-bad', [{ id: 'c1', narration: 'One two.' }], music({ mood: 'loud' })).work), 'unknown mood "loud" in music.mood', 'music.mood');
  fails(cli('brief', project('mood-chapter', [{ id: 'c1', narration: 'One two.', mood: 'sad' }]).work), 'unknown mood "sad" in chapter c1', 'chapter mood');
  fails(cli('brief', project('seed-bad', [{ id: 'c1', narration: 'One two.' }], music({ seed: 1.5 })).work), 'music.seed 1.5 must be an integer', 'seed');
  fails(cli('brief', project('file-missing', [{ id: 'c1', narration: 'One two.' }], music({ file: 'nope.mp3' })).work), 'music.file .*nope.mp3 is missing', 'file');
  const off = cli('brief', project('file-off', [{ id: 'c1', narration: 'One two.' }], { music: { enabled: false, volume: 0.42, file: 'nope.mp3' } }).work);
  ok(off, 'file with music off');
  assert.match(off.stdout, /music.file is set but music.enabled is false/);
  const { work } = project('file-track', [{ id: 'c1', narration: 'Nothing voiced yet.', mood: 'tense' }], music({ file: 'own.mp3' }));
  assert.equal(spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=f=330:d=1', path.join(work, 'own.mp3')]).status, 0);
  const run = cli('render', work, '--res', '320x180', '--fps', '10');
  ok(run, 'render with own track');
  assert.match(run.stdout, /own\.mp3 \(moods and seed ignored\)/);
  assert.ok(fs.statSync(path.join(work, 'draft', 'out.mp4')).size > 0);
}

// Captions use the current script's punctuation over stale stored display; fixed outputs replace planted symlinks.
{
  const { work, sb } = project('captions', [{ id: 'c1', narration: 'Watch this — then move!' }], { title: 'Probe' });
  take(work, sb, 'c1', 'Watch this — then move!', ['Watch', 'this', 'then', 'move!']);
  const victim = path.join(root, 'victim.txt'), d = (...p: string[]) => path.join(work, ...p);
  const links = [d('terms-prompt.md'), d('draft', 'captions.srt'), d('draft', 'timeline.json'), d('draft', 'narration.m4a'),
    d('draft', 'video.mp4'), d('draft', 'out.mp4'), d('draft', 'caps', 'c1.srt'), d('draft', 'clips', 'c1.meta.json'),
    path.join(work, '..', 'draft', 'Probe - draft.mp4'), d('frames', 'c1@0.5.png'), d('storyboard', 'storyboard.md'),
    d('audit', 'draft', 'c1.report.json'), d('audit', 'draft', 'report.json')];
  const planted = plant(victim, ...links);
  ok(cli('terms', work), 'terms');
  ok(cli('render', work, '--res', '320x180', '--fps', '10'), 'render');
  assert.match(fs.readFileSync(d('draft', 'captions.srt'), 'utf8'), /this — then/);
  ok(cli('frame', work, 'c1', '0.5', '--w', '320'), 'frame');
  ok(cli('storyboard', work, '--jobs', '1'), 'storyboard');
  ok(cli('audit', work, '--jobs', '1'), 'audit');
  if (planted) replaced(victim, ...links);
}
// Quiz: a bad card stops every command; lesson needs a quiz and a render, then writes one page beside the video.
{
  const quiz = [
    { kind: 'predict', pause: 'sub', prompt: 'What appears next?', answer: 'The subtitle fades in.', points: ['It fades'] },
    // A stray options object on a card that is not spot is ignored, never mapped.
    { kind: 'apply', prompt: 'A longer title?', points: ['Same fade'], options: {} },
    { kind: 'spot', prompt: 'Why a fade?', options: [{ text: 'To guide the eye', correct: true }, { text: 'It is </script> faster', why: 'Speed is unrelated.', replay: 'sub' }] },
  ];
  const off = { title: 'Probe', music: { enabled: false, volume: 0.42 } };
  const bad = (name: string, card: object) => cli('brief', project(name, [{ id: 'c1', narration: 'One {sub} two three.', quiz: [card] }], off).work);
  fails(bad('quiz-cue', { ...quiz[0], pause: 'nope' }), 'c1: quiz\\[0\\] pause "nope" is not a \\{cue\\}', 'unknown cue');
  fails(bad('quiz-kind', { kind: 'recall', prompt: 'x' }), 'kind must be one of', 'unknown kind');
  fails(bad('quiz-points', { kind: 'explain', prompt: 'Why?' }), 'explain needs them', 'explain without points');
  fails(bad('quiz-spot', { kind: 'spot', prompt: 'x', options: [{ text: 'a', correct: true }, { text: 'b' }] }), 'needs a "why"', 'wrong option without why');
  fails(cli('lesson', project('quiz-none', [{ id: 'c1', narration: 'One two.' }], off).work), 'no chapter has a "quiz"', 'lesson without quiz');
  const { work, sb } = project('lesson', [{ id: 'c1', narration: 'One {sub} two three.', quiz }, { id: 'c2', narration: 'Four five.' }], off);
  for (const c of sb.chapters) take(work, sb, c.id, c.narration as string, []);
  fails(cli('lesson', work), 'no render', 'lesson before render');
  ok(cli('render', work, '--res', '320x180', '--fps', '10'), 'render for lesson');
  const page = path.join(work, '..', 'Probe - quiz.html'), victim = path.join(root, 'victim-quiz.txt');
  const planted = plant(victim, page);
  const run = cli('lesson', work);
  ok(run, 'lesson');
  if (planted) replaced(victim, page);
  assert.equal(run.stdout.trim().split('\n').at(-1), path.resolve(page));
  const html = fs.readFileSync(page, 'utf8'), data = JSON.parse(html.match(/<script type="application\/json" id="data">(.*?)<\/script>/s)![1]!);
  const [c1, c2] = data.chapters;
  assert.deepEqual(c1.cards.map((q: { id: string }) => q.id), ['predict-1', 'apply-1', 'spot-1']);
  assert.match(c1.cards[0].still, /^data:image\/jpeg;base64,/);
  assert.deepEqual(c1.cards[0].replay, { cue: 'sub', a: 0.7, b: 2.8 }, 'a replay runs from its cue to the chapter end');
  assert.deepEqual([c1.cards[1].replay, c1.cards[1].options], [{ a: 0, b: 2.8 }, undefined], 'no replay is the whole chapter; stray options are dropped');
  assert.deepEqual(c1.cards[2].options[1].replay, { cue: 'sub', a: 0.7, b: 2.8 });
  assert.deepEqual([c2.a, c2.cards], [2.8, []]);
  assert.ok(!/https?:\/\//.test(html.replace(/data:image[^"]*/g, '')), 'the page loads nothing from the network');
  // A grade belongs to one reveal: revealing the card again exports the new answer as not graded yet, with earlier grades as history,
  // and a miss in that history keeps the card in "Needs attention" until the retry is graded.
  const { chromium } = createRequire(path.join(scripts, 'package.json'))('playwright') as typeof Playwright;
  const browser = await launchChromium(chromium);
  try {
    const open = async (saved?: object) => {
      const tab = await browser.newPage();
      if (saved) await tab.addInitScript(([key, value]) => localStorage.setItem(key, value), [`kinesis:quiz:${data.slug}`, JSON.stringify(saved)]);
      await tab.goto(pathToFileURL(page).href);
      return tab;
    };
    const exported = async (tab: Playwright.Page, id: string) => {
      await tab.click('#copy');
      const text = await tab.inputValue('#fbtext');
      return { weak: text.match(/^Needs attention: (.*)$/m)![1], card: text.split('### card ').find(s => s.startsWith(id))! };
    };
    const tab = await open();
    const reveal = async (answer: string) => { await tab.fill('textarea[aria-label="Your answer"]', answer); await tab.click('button.primary'); };
    await reveal('First guess'); await tab.click('.grade[data-g=again]');
    await tab.click('#rows button'); await reveal('Apply answer'); await tab.click('.grade[data-g=good]');
    await tab.click('#rows button'); await tab.click('.opt >> nth=0');
    await tab.click('#rows button'); await reveal('Second guess');
    const retry = await exported(tab, 'predict-1');
    assert.match(retry.card, /- not graded yet \(history: missed\)\n- learner answer: Second guess\n/, retry.card);
    assert.doesNotMatch(retry.card, /self-grade/, retry.card);
    assert.equal(retry.weak, 'c1/predict-1', 'a pending retry after a miss needs attention');
    await tab.click('.grade[data-g=good]');
    const graded = await exported(tab, 'predict-1');
    assert.match(graded.card, /- self-grade: got it \(history: missed, got it\)\n- learner answer: Second guess\n/, graded.card);
    assert.equal(graded.weak, 'none');
    // The earlier page saved a reveal as missed points with no grade and no `pending` flag.
    const old = await exported(await open({ ideas: {}, cards: { 'c1/apply-1': { grades: [], answer: 'Old answer', missed: ['Same fade'] } } }), 'apply-1');
    assert.match(old.card, /- not graded yet\n- learner answer: Old answer\n- missed point: Same fade\n/, old.card);
  } finally { await browser.close(); }
  const f = path.join(work, 'storyboard.json'), moved = JSON.parse(fs.readFileSync(f, 'utf8')) as Storyboard;
  moved.chapters[1]!.hold = 2;
  fs.writeFileSync(f, JSON.stringify(moved));
  fails(cli('lesson', work), 'changed since the draft render', 'lesson after a timing change');
}

// Viewer text (references/unslop.md): errors stop tts and lesson before any Fish call, warnings print, and
// unslop.allow lets a real term of the subject through. HOME is empty and FISH_API_KEY unset, so a regression cannot reach Fish.
{
  const home = path.join(root, 'unslop-home');
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache') };
  delete env.FISH_API_KEY;
  const tts = (work: string) => run(['tts', work, '--skip-audit', '--no-check'], { env });
  const slop = tts(project('unslop-tts', [{ id: 'c1', narration: 'We delve in \u2014 now.' }]).work);
  fails(slop, 'c1 narration: rule 7 "delve"', 'tts with "delve"');
  assert.match(slop.stderr, /c1 narration: rule 13 "\u2014": use a period or a comma/);
  assert.match(slop.stderr, /references.unslop\.md/);
  const narration = 'The landscape has a vector.', { work, sb } = project('unslop-allow', [{ id: 'c1', narration }], { unslop: { allow: ['landscape'] } });
  take(work, sb, 'c1', narration, []);
  const allowed = tts(work);
  ok(allowed, 'tts with an allowed word and a rule 26 word');
  assert.match(allowed.stdout, /warning: c1 narration: rule 26 "vector"/);
  const f = path.join(work, 'storyboard.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), unslop: undefined }));
  fails(tts(work), 'c1 narration: rule 7 "landscape"', 'tts without the allow list');
  fails(cli('brief', project('unslop-bad', [{ id: 'c1', narration: 'One two.' }], { unslop: { allow: ['\u2014'] } }).work), 'unslop.allow must be a list of words', 'bad allow');
  const quiz = [{ kind: 'apply', prompt: 'Why delve into this?', points: ['It reads once'] }];
  fails(cli('lesson', project('unslop-quiz', [{ id: 'c1', narration: 'One two.', quiz }]).work), 'c1 quiz.0. prompt: rule 7 "delve"', 'lesson with "delve"');
  // Fields the page does not show for a card's kind are not checked: tts passes a spot card's unused answer and an
  // explain card's stray options object instead of refusing or crashing.
  const unshown = [{ kind: 'spot', prompt: 'Which?', answer: 'Great question, we delve.', options: [{ text: 'A', correct: true }, { text: 'B', why: 'No.' }] },
    { kind: 'explain', prompt: 'Why?', points: ['It reads once'], options: {} }];
  const kinds = project('unslop-kinds', [{ id: 'c1', narration: 'One two.', quiz: unshown }]);
  take(kinds.work, kinds.sb, 'c1', 'One two.', []);
  ok(tts(kinds.work), 'tts with fields the page does not show');
  // final checks the storyboard it renders: a banned title stops it before any render output exists.
  const titled = project('unslop-final', [{ id: 'c1', narration: 'One two.' }], { title: 'A vibrant title' });
  fails(run(['final', titled.work], { env }), 'title: rule 7 "vibrant"', 'final with "vibrant" in the title');
  assert.ok(!fs.existsSync(path.join(titled.work, 'final')), 'final rendered before the viewer text check');
  assert.match(cli('help').stdout, /tts, final and lesson check the quiz text\s+against references\/unslop\.md/, 'help names the quiz text check');
}
fs.rmSync(root, { recursive: true, force: true });
console.log('cli-probe ok');
