// plan.json: the chapter outline the user steers. Each entry says what a chapter answers, how deep it goes,
// and what it must and must not say. A storyboard chapter records the hash of the entry it was written from
// (`plan`), so a changed entry marks exactly that chapter stale and the agent rewrites only it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Chapter, Storyboard } from './types';
import type { Cmd } from './intake';

export interface PlanEntry { id: string; title: string; question: string; depth?: string; must: string[]; avoid: string[] }
export interface PlanFile { chapters: PlanEntry[] }
export type PlanStatus = 'new' | 'stale' | 'ok';
export interface PlanRow { n: number; id: string; title: string; depth: string; must: number; avoid: number; status: PlanStatus }
type RawChapter = Omit<Chapter, 'text'> & { text?: string };
type RawStoryboard = Omit<Storyboard, 'chapters'> & { chapters: RawChapter[] };

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const RESERVED = new Set(['out', 'seg', 'final', 'draft', 'audio', 'failed', 'report']);

export const entryHash = (e: PlanEntry) =>
  createHash('sha1').update(JSON.stringify([e.title, e.question, e.depth ?? '', e.must, e.avoid])).digest('hex').slice(0, 12);

export function validatePlan(data: unknown): { plan?: PlanFile; errors: string[] } {
  const errors: string[] = [];
  const list = typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as { chapters?: unknown }).chapters : undefined;
  if (!Array.isArray(list)) return { errors: ['plan.json must hold { "chapters": [...] }.'] };
  const seen = new Set<string>();
  for (const [i, e] of list.entries()) {
    const at = `chapters[${i}]`;
    if (typeof e !== 'object' || e === null) { errors.push(`${at} must be an object.`); continue; }
    const c = e as Record<string, unknown>;
    if (typeof c.id !== 'string' || !ID.test(c.id) || RESERVED.has(c.id)) errors.push(`${at}.id must match ${ID} and not be reserved.`);
    else if (seen.has(c.id)) errors.push(`${at}.id ${c.id} repeats.`);
    else seen.add(c.id);
    for (const k of ['title', 'question']) if (typeof c[k] !== 'string' || !(c[k] as string).trim()) errors.push(`${at}.${k} must be a non-empty string.`);
    if (c.depth !== undefined && typeof c.depth !== 'string') errors.push(`${at}.depth must be a string.`);
    for (const k of ['must', 'avoid']) if (!Array.isArray(c[k]) || !(c[k] as unknown[]).every(s => typeof s === 'string')) errors.push(`${at}.${k} must be an array of strings.`);
  }
  return errors.length ? { errors } : { plan: data as PlanFile, errors };
}

export function planRows(plan: PlanFile, sb: { chapters: RawChapter[] }) {
  const byId = new Map(sb.chapters.map(c => [c.id, c]));
  const rows: PlanRow[] = plan.chapters.map((e, i) => {
    const c = byId.get(e.id);
    const status: PlanStatus = !c ? 'new' : c.plan === entryHash(e) ? 'ok' : 'stale';
    return { n: i + 1, id: e.id, title: e.title, depth: e.depth || '(video)', must: e.must.length, avoid: e.avoid.length, status };
  });
  const planned = new Set(plan.chapters.map(e => e.id));
  const orphans = sb.chapters.filter(c => !planned.has(c.id)).map(c => c.id);
  const order = sb.chapters.map(c => c.id).filter(id => planned.has(id)).join(',');
  const outOfOrder = order !== plan.chapters.map(e => e.id).filter(id => byId.has(id)).join(',');
  return { rows, orphans, outOfOrder };
}

// Why the storyboard does not yet match the plan; empty when it does.
export function planGate(plan: PlanFile, sb: { chapters: RawChapter[] }, cmd: Cmd = (c, ...a) => ['kinesis', c, '<slug>', ...a].join(' ')) {
  const { rows, orphans, outOfOrder } = planRows(plan, sb), reasons: string[] = [];
  const nw = rows.filter(r => r.status === 'new').map(r => r.id), stale = rows.filter(r => r.status === 'stale').map(r => r.id);
  if (nw.length || orphans.length || outOfOrder) reasons.push(`storyboard chapters differ from plan.json (new: ${nw.join(', ') || '-'}; not in plan: ${orphans.join(', ') || '-'}${outOfOrder ? '; order differs' : ''}). Run ${cmd('plan', 'sync')}.`);
  if (stale.length) reasons.push(`plan entries are new or changed for ${stale.join(', ')}. Rewrite those chapters to their plan entries, then run ${cmd('plan', 'done', stale.join(','))}.`);
  return reasons;
}

export function insertAt(plan: PlanFile, e: PlanEntry, where: { after?: string; before?: string; first?: boolean }) {
  if (plan.chapters.some(x => x.id === e.id)) throw new Error(`plan already has ${e.id}`);
  const idx = (id: string) => { const i = plan.chapters.findIndex(x => x.id === id); if (i < 0) throw new Error(`no plan chapter ${id}`); return i; };
  const at = where.first ? 0 : where.after ? idx(where.after) + 1 : where.before ? idx(where.before) : plan.chapters.length;
  plan.chapters.splice(at, 0, e);
}

// Storyboard chapters reordered to the plan, with a stub for each new entry. Chapters missing from the plan are
// returned in `removed`; they are dropped only with prune, so their narration is never lost silently.
export function syncStoryboard(plan: PlanFile, sb: RawStoryboard, prune: boolean) {
  const byId = new Map(sb.chapters.map(c => [c.id, c]));
  const { orphans } = planRows(plan, sb);
  if (orphans.length && !prune) throw new Error(`storyboard chapters not in plan.json: ${orphans.join(', ')}. Add them to the plan, or rerun sync with --prune (they are saved to storyboard.removed.json).`);
  const removed = sb.chapters.filter(c => orphans.includes(c.id)), added: string[] = [];
  sb.chapters = plan.chapters.map(e => {
    const c = byId.get(e.id);
    if (c) { c.title = e.title; return c; }
    added.push(e.id);
    return { id: e.id, title: e.title, scene: `scenes/${e.id}.html`, visual: '', narration: `Write this chapter. It answers: ${e.question}`, takeaway: '' };
  });
  return { added, removed };
}

export function stamp(plan: PlanFile, sb: RawStoryboard, ids: string[] | 'all') {
  const want = ids === 'all' ? plan.chapters.map(e => e.id) : ids;
  for (const id of want) {
    const e = plan.chapters.find(x => x.id === id), c = sb.chapters.find(x => x.id === id);
    if (!e) throw new Error(`no plan chapter ${id}`);
    if (!c) throw new Error(`no storyboard chapter ${id}; run plan sync first`);
    c.plan = entryHash(e);
  }
  return want;
}

export function fromStoryboard(sb: RawStoryboard): PlanFile {
  return { chapters: sb.chapters.map(c => ({ id: c.id, title: c.title, question: c.takeaway || c.title, must: [], avoid: [] })) };
}

// Markdown handed to whoever writes a chapter: the entry, plus video-level must-cover items no chapter has claimed.
export function entryBrief(e: PlanEntry, videoDepth?: string) {
  let md = `## Plan\n- answers: ${e.question}\n- depth: ${e.depth || videoDepth || '(video default)'}\n`;
  if (e.must.length) md += `- must say:\n${e.must.map(m => `  - ${m}`).join('\n')}\n`;
  if (e.avoid.length) md += `- must not say:\n${e.avoid.map(m => `  - ${m}`).join('\n')}\n`;
  return md + '\n';
}

export function unclaimed(plan: PlanFile, mustCover: string[]) {
  const hay = plan.chapters.map(e => [e.title, e.question, ...e.must].join(' ').toLowerCase()).join('\n');
  return mustCover.filter(m => !m.toLowerCase().split(/\W+/).filter(w => w.length > 3).some(w => hay.includes(w)));
}

if (import.meta.main) {
  const sb: RawStoryboard = { title: 't', slug: 't', style: '3blue', voice: '', model: '', tone: '', lead: 0, tail: 0, chrome: {}, captions: {},
    music: { enabled: false, volume: 0 }, chapters: [{ id: 'a', title: 'A', narration: 'x' }, { id: 'b', title: 'B', narration: 'y' }] };
  const plan = fromStoryboard(sb);
  assert.deepEqual(validatePlan(plan).errors, []);
  assert.match(planGate(plan, sb).join(' '), /new or changed for a, b/);
  stamp(plan, sb, 'all');
  assert.deepEqual(planGate(plan, sb), []);
  plan.chapters[1]!.depth = 'show the request body';
  assert.match(planGate(plan, sb).join(' '), /changed for b/);
  insertAt(plan, { id: 'c', title: 'C', question: 'why?', must: ['poll the task'], avoid: [] }, { after: 'a' });
  assert.match(planGate(plan, sb).join(' '), /new: c/);
  const r = syncStoryboard(plan, sb, false);
  assert.deepEqual(r.added, ['c']);
  assert.deepEqual(sb.chapters.map(c => c.id), ['a', 'c', 'b']);
  stamp(plan, sb, ['b', 'c']);
  assert.deepEqual(planGate(plan, sb), []);
  plan.chapters.pop();
  assert.throws(() => syncStoryboard(plan, sb, false), /not in plan/);
  assert.deepEqual(syncStoryboard(plan, sb, true).removed.map(c => c.id), ['b']);
  assert.deepEqual(unclaimed(plan, ['polling the task', 'licensing']), ['licensing']);
  assert.match(validatePlan({ chapters: [{ id: 'out', title: 'x', question: 'y', must: [], avoid: [] }] }).errors.join(), /reserved/);
  console.log('plan.ts ok');
}
