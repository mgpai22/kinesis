// plan.json: the chapter outline the user steers. Each entry says what a chapter answers, how deep it goes,
// and what it must and must not say. A storyboard chapter records the hash of the entry it was written from,
// together with the video's depth profile (`plan`), so a changed entry marks exactly that chapter stale, and a new
// profile marks every chapter stale.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Chapter, Storyboard } from './types';
import type { Cmd } from './intake';
import { idProblem } from './ids';
import { hasPhrase, spokenWords } from './words';

export interface PlanEntry { id: string; title: string; question: string; depth?: string; must: string[]; avoid: string[] }
export interface PlanFile { chapters: PlanEntry[] }
// new: no storyboard chapter yet; unwritten: a sync stub; stale: written from another entry or profile, or retitled since.
export type PlanStatus = 'new' | 'unwritten' | 'stale' | 'ok';
export interface PlanRow { n: number; id: string; title: string; depth: string; must: number; avoid: number; status: PlanStatus }
export type RawChapter = Omit<Chapter, 'text'> & { text?: string };
export type RawStoryboard = Omit<Storyboard, 'chapters'> & { chapters: RawChapter[] };
export interface Where { after?: string; before?: string; first?: boolean }

// The narration `plan sync` gives a new chapter; `plan done` refuses a chapter that still starts with it.
export const STUB = 'Write this chapter.';
const narration = (c: RawChapter) => Array.isArray(c.narration) ? c.narration.join(' ') : (c.narration ?? '');
export const isStub = (c: RawChapter) => narration(c).trimStart().startsWith(STUB);

// `video` is the depth profile's hash ('' without a profile), so a new profile restales every chapter.
export const entryHash = (e: PlanEntry, video = '') =>
  createHash('sha1').update(JSON.stringify([e.title, e.question, e.depth ?? '', e.must, e.avoid, video])).digest('hex').slice(0, 12);

const strings = (v: unknown) => Array.isArray(v) && v.every(s => typeof s === 'string' && s.trim());
export function validatePlan(data: unknown): { plan?: PlanFile; errors: string[] } {
  const errors: string[] = [];
  const list = typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as { chapters?: unknown }).chapters : undefined;
  if (!Array.isArray(list)) return { errors: ['plan.json must hold { "chapters": [...] }.'] };
  const seen = new Set<string>();
  for (const [i, e] of list.entries()) {
    const at = `chapters[${i}]`;
    if (typeof e !== 'object' || e === null || Array.isArray(e)) { errors.push(`${at} must be an object.`); continue; }
    // `all` is reserved in the plan: `plan done all` marks every chapter.
    const c = e as Record<string, unknown>, bad = idProblem(c.id, true) || (c.id === 'all' ? 'chapter id "all" is reserved for plan done all' : '');
    if (bad) errors.push(`${at}: ${bad}.`);
    else if (seen.has(c.id as string)) errors.push(`${at}.id ${c.id} repeats.`);
    else seen.add(c.id as string);
    for (const k of ['title', 'question']) if (typeof c[k] !== 'string' || !(c[k] as string).trim()) errors.push(`${at}.${k} must be a non-empty string.`);
    if (c.depth !== undefined && typeof c.depth !== 'string') errors.push(`${at}.depth must be a string.`);
    for (const k of ['must', 'avoid']) if (!strings(c[k])) errors.push(`${at}.${k} must be an array of non-empty strings.`);
  }
  return errors.length ? { errors } : { plan: data as PlanFile, errors };
}

export function planRows(plan: PlanFile, sb: { chapters: RawChapter[] }, video = '') {
  const byId = new Map(sb.chapters.map(c => [c.id, c]));
  const rows: PlanRow[] = plan.chapters.map((e, i) => {
    const c = byId.get(e.id);
    // A title edited by hand after done is stale too: done refuses that title, so the gate must not pass it.
    const status: PlanStatus = !c ? 'new' : isStub(c) ? 'unwritten' : c.plan === entryHash(e, video) && c.title === e.title ? 'ok' : 'stale';
    return { n: i + 1, id: e.id, title: e.title, depth: e.depth || '(video)', must: e.must.length, avoid: e.avoid.length, status };
  });
  const planned = new Set(plan.chapters.map(e => e.id));
  const orphans = sb.chapters.filter(c => !planned.has(c.id)).map(c => c.id);
  const order = sb.chapters.map(c => c.id).filter(id => planned.has(id)).join(',');
  const outOfOrder = order !== plan.chapters.map(e => e.id).filter(id => byId.has(id)).join(',');
  return { rows, orphans, outOfOrder };
}

// The sync command that works on this storyboard: --prune when it holds chapters the plan lacks.
const syncCmd = (orphans: string[], cmd: Cmd) => orphans.length ? cmd('plan', 'sync', '--prune') : cmd('plan', 'sync');

// Why the storyboard does not yet match the plan; empty when it does. Every hint is a command that runs as printed.
export function planGate(plan: PlanFile, sb: { chapters: RawChapter[] }, cmd: Cmd, video = '') {
  const { rows, orphans, outOfOrder } = planRows(plan, sb, video), reasons: string[] = [];
  const of = (s: PlanStatus) => rows.filter(r => r.status === s).map(r => r.id);
  const nw = of('new'), todo = [...of('unwritten'), ...of('stale')];
  if (nw.length || orphans.length || outOfOrder) {
    const sync = syncCmd(orphans, cmd);
    reasons.push(`storyboard chapters differ from plan.json (new: ${nw.join(', ') || '-'}; not in plan: ${orphans.join(', ') || '-'}${outOfOrder ? '; order differs' : ''}). `
      + `Run ${sync}${orphans.length ? ` (it moves ${orphans.join(', ')} to storyboard.removed.json; to keep one, add it to the plan instead)` : ''}.`);
  }
  if (todo.length) reasons.push(`chapters not yet written to their current plan entry and depth profile: ${todo.join(', ')}. Write them in storyboard.json, then run ${cmd('plan', 'done', todo.join(','))}.`);
  return reasons;
}

export function insertAt(plan: PlanFile, e: PlanEntry, where: Where) {
  if ([where.after, where.before, where.first].filter(x => x !== undefined && x !== false).length > 1) throw new Error('give at most one of --after, --before, --first');
  if (where.after === '' || where.before === '') throw new Error(`--${where.after === '' ? 'after' : 'before'} needs a chapter id`);
  if (plan.chapters.some(x => x.id === e.id)) throw new Error(`plan already has ${e.id}`);
  const idx = (id: string) => { const i = plan.chapters.findIndex(x => x.id === id); if (i < 0) throw new Error(`no plan chapter ${id}`); return i; };
  const at = where.first ? 0 : where.after !== undefined ? idx(where.after) + 1 : where.before !== undefined ? idx(where.before) : plan.chapters.length;
  plan.chapters.splice(at, 0, e);
}

// The storyboard reordered to the plan, with a stub for each new entry; the input is not changed. Chapters missing
// from the plan are returned in `removed`; they are dropped only with prune, so narration is never lost silently.
export function syncStoryboard(plan: PlanFile, sb: RawStoryboard, prune: boolean, cmd: Cmd) {
  if (!plan.chapters.length) throw new Error(`plan.json has no chapters; add one with ${cmd('plan', 'add', '<id>', '--title', '<title>', '--question', '<what it answers>')} before sync`);
  const ids = sb.chapters.map(c => c.id), dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup !== undefined) throw new Error(`storyboard.json has two chapters with id ${dup}; rename one before sync`);
  const byId = new Map(sb.chapters.map(c => [c.id, c]));
  const { orphans } = planRows(plan, sb);
  if (orphans.length && !prune) throw new Error(`storyboard chapters not in plan.json: ${orphans.join(', ')}. Add them to the plan, or run ${cmd('plan', 'sync', '--prune')} (they are saved to storyboard.removed.json).`);
  const next: RawStoryboard = structuredClone(sb), added: string[] = [];
  const removed = sb.chapters.filter(c => orphans.includes(c.id)).map(c => structuredClone(c));
  next.chapters = plan.chapters.map(e => {
    const c = byId.get(e.id);
    if (c) return { ...structuredClone(c), title: e.title };
    added.push(e.id);
    return { id: e.id, title: e.title, scene: `scenes/${e.id}.html`, visual: '', narration: `${STUB} It answers: ${e.question}`, takeaway: '' };
  });
  return { sb: next, added, removed };
}

// Stamps the chosen chapters as written from their current entry and profile. Refuses sync stubs and chapters whose
// title differs from the plan, since neither was written to the entry.
export function stamp(plan: PlanFile, sb: RawStoryboard, ids: string[] | 'all', cmd: Cmd, video = '') {
  const want = ids === 'all' ? plan.chapters.map(e => e.id) : ids;
  const problems: string[] = [], sync = syncCmd(planRows(plan, sb).orphans, cmd);
  for (const id of want) {
    const e = plan.chapters.find(x => x.id === id), c = sb.chapters.find(x => x.id === id);
    if (!e) problems.push(`no plan chapter ${id}`);
    else if (!c) problems.push(`no storyboard chapter ${id}; run ${sync} first`);
    else if (isStub(c)) problems.push(`${id} still has its stub narration; write it first`);
    else if (c.title !== e.title) problems.push(`${id}: storyboard title ${JSON.stringify(c.title)} differs from the plan's ${JSON.stringify(e.title)}; run ${sync} or fix the title`);
  }
  if (problems.length) throw new Error(`nothing marked:\n${problems.join('\n')}`);
  for (const id of want) sb.chapters.find(x => x.id === id)!.plan = entryHash(plan.chapters.find(x => x.id === id)!, video);
  return want;
}

export function fromStoryboard(sb: RawStoryboard): PlanFile {
  return { chapters: sb.chapters.map(c => ({ id: c.id, title: c.title, question: c.takeaway || c.title, must: [], avoid: [] })) };
}

// Markdown handed to whoever writes a chapter. The video depth follows it in the brief.
export function entryBrief(e: PlanEntry) {
  let md = `## Plan\n- answers: ${e.question}\n- depth: ${e.depth || '(the video depth below)'}\n`;
  if (e.must.length) md += `- must say:\n${e.must.map(m => `  - ${m}`).join('\n')}\n`;
  if (e.avoid.length) md += `- must not say:\n${e.avoid.map(m => `  - ${m}`).join('\n')}\n`;
  return md + '\n';
}

// Must-cover items no chapter claims as one of its explicit `must` points, matched as whole words (hasPhrase), so
// `API` is not covered by `capillary`.
export function unclaimed(plan: PlanFile, mustCover: string[]) {
  const musts = plan.chapters.flatMap(e => e.must.map(spokenWords));
  return mustCover.filter(m => !musts.some(x => hasPhrase(x, spokenWords(m))));
}

if (import.meta.main) {
  const cmd: Cmd = (c, ...a) => ['sh', 'kinesis', c, 'w', ...a].join(' ');
  let sb: RawStoryboard = { title: 't', slug: 't', style: '3blue', voice: '', model: '', tone: '', lead: 0, tail: 0, chrome: {}, captions: {},
    music: { enabled: false, volume: 0 }, chapters: [{ id: 'a', title: 'A', narration: 'x' }, { id: 'b', title: 'B', narration: 'y' }] };
  const plan = fromStoryboard(sb);
  assert.deepEqual(validatePlan(plan).errors, []);
  assert.match(planGate(plan, sb, cmd).join(' '), /written .*: a, b\. .*plan w done a,b/);
  stamp(plan, sb, 'all', cmd);
  assert.deepEqual(planGate(plan, sb, cmd), []);
  sb.chapters[0]!.title = 'A edited by hand';
  assert.match(planGate(plan, sb, cmd).join(' '), /written .*: a\./, 'a title edited after done is stale');
  sb.chapters[0]!.title = 'A';
  // A new profile restales every chapter.
  assert.match(planGate(plan, sb, cmd, 'p2').join(' '), /: a, b\./);
  plan.chapters[1]!.depth = 'show the request body';
  assert.match(planGate(plan, sb, cmd).join(' '), /: b\./);
  insertAt(plan, { id: 'c', title: 'C', question: 'why?', must: ['poll the task'], avoid: [] }, { after: 'a' });
  assert.throws(() => insertAt(plan, { id: 'd', title: 'D', question: 'q', must: [], avoid: [] }, { after: 'a', first: true }), /at most one/);
  assert.throws(() => insertAt(plan, { id: 'd', title: 'D', question: 'q', must: [], avoid: [] }, { after: '' }), /--after needs a chapter id/);
  assert.match(planGate(plan, sb, cmd).join(' '), /new: c.*Run sh kinesis plan w sync\./);
  const before = JSON.stringify(sb), r = syncStoryboard(plan, sb, false, cmd);
  assert.equal(JSON.stringify(sb), before, 'sync must not change its input');
  assert.deepEqual(r.added, ['c']);
  sb = r.sb;
  assert.deepEqual(sb.chapters.map(c => c.id), ['a', 'c', 'b']);
  assert.equal(planRows(plan, sb).rows[1]!.status, 'unwritten');
  assert.throws(() => stamp(plan, sb, ['b', 'c'], cmd), /c still has its stub/);
  assert.equal(sb.chapters[2]!.plan, entryHash({ ...plan.chapters[2]!, depth: undefined }), 'a refused stamp marks nothing');
  sb.chapters[1]!.narration = 'Now c is written.';
  stamp(plan, sb, ['b', 'c'], cmd);
  assert.deepEqual(planGate(plan, sb, cmd), []);
  plan.chapters[0]!.title = 'A2';
  assert.throws(() => stamp(plan, sb, ['a'], cmd), /title "A" differs/);
  plan.chapters[0]!.title = 'A';
  plan.chapters.pop();
  assert.match(planGate(plan, sb, cmd).join(' '), /Run sh kinesis plan w sync --prune/);
  assert.throws(() => syncStoryboard(plan, sb, false, cmd), /plan w sync --prune/);
  assert.deepEqual(syncStoryboard(plan, sb, true, cmd).removed.map(c => c.id), ['b']);
  assert.throws(() => syncStoryboard({ chapters: [] }, sb, true, cmd), /no chapters/);
  // On a new video init's placeholder is not in the plan, so done names the sync that runs: with --prune.
  assert.throws(() => stamp({ chapters: [{ id: 'z', title: 'Z', question: 'q', must: [], avoid: [] }] }, sb, ['z'], cmd), /no storyboard chapter z; run sh kinesis plan w sync --prune first/);
  assert.throws(() => syncStoryboard(plan, { ...sb, chapters: [...sb.chapters, { id: 'a', title: 'A', narration: 'z' }] }, true, cmd), /two chapters with id a/);
  plan.chapters[0]!.must.push('The stems endpoint');
  assert.deepEqual(unclaimed(plan, ['stems endpoint', 'polling the task', 'API']), ['polling the task', 'API']);
  plan.chapters[0]!.must.push('Capillary action');
  assert.deepEqual(unclaimed(plan, ['API', 'capillary']), ['API'], 'coverage matches whole words');
  for (const id of ['out', 'score-0123456789abcdef', 'nul', 'COM1', 'all']) assert.ok(validatePlan({ chapters: [{ id, title: 'x', question: 'y', must: [], avoid: [] }] }).errors.length, id);
  console.log('plan.ts ok');
}
