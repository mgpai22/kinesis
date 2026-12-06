// Quiz cards of a chapter: the checks loadSB applies when a chapter has `quiz`, and the card ids the lesson page keys progress by.
import type { Chapter, QuizCard } from './types.ts';

const KINDS = ['predict', 'explain', 'apply', 'spot'];
const CARD_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Default ids count cards of one kind, so adding a card of another kind keeps them. Reordering or removing
// cards of the same kind shifts them; give a card an explicit `id` to keep its review history through that.
export function cardIds(quiz: QuizCard[]): string[] {
  const n: Record<string, number> = {};
  return quiz.map(q => q.id ?? `${q.kind}-${n[q.kind] = (n[q.kind] ?? 0) + 1}`);
}

export function quizProblems(c: Chapter): string[] {
  const quiz: unknown = c.quiz;
  if (!Array.isArray(quiz)) return [`${c.id}: quiz must be an array of cards`];
  const cues = new Set([...c.text.matchAll(/\{([A-Za-z0-9_-]+)\}/g)].map(m => m[1]!).filter(k => k !== 'pause'));
  const text = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  const texts = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(text);
  const problems: string[] = [];
  (quiz as QuizCard[]).forEach((q, i) => {
    const bad = (m: string) => problems.push(`${c.id}: quiz[${i}] ${m}`);
    if (!q || typeof q !== 'object' || !KINDS.includes(q.kind)) return bad(`kind must be one of ${KINDS.join(', ')}`);
    const cue = (field: string, v: unknown) => { if (typeof v !== 'string' || !cues.has(v)) bad(`${field} ${JSON.stringify(v)} is not a {cue} in this chapter's narration`); };
    if (!text(q.prompt)) bad('needs a prompt');
    if (q.id !== undefined && (typeof q.id !== 'string' || !CARD_ID.test(q.id))) bad(`id ${JSON.stringify(q.id)} must match ${CARD_ID}`);
    if (q.replay !== undefined) cue('replay', q.replay);
    if (q.answer !== undefined && !text(q.answer)) bad('answer must be text');
    if (q.kind === 'predict') {
      cue('pause', q.pause);
      if (!text(q.answer)) bad('predict needs an answer');
    }
    const graded = q.kind === 'explain' || q.kind === 'apply';
    if ((graded || q.points !== undefined) && !texts(q.points)) bad(`points must be a list of key points to self-grade against${graded ? ` (${q.kind} needs them)` : ''}`);
    if (q.kind === 'spot') {
      const o = q.options;
      if (!Array.isArray(o) || o.length < 2 || !o.every(x => x && typeof x === 'object' && text(x.text))) return bad('spot needs options: at least two, each with text');
      if (o.filter(x => x.correct === true).length !== 1) bad('spot needs exactly one option with "correct": true');
      o.forEach((x, k) => {
        if (x.correct !== true && !text(x.why)) bad(`options[${k}] is a wrong option and needs a "why"`);
        if (x.replay !== undefined) cue(`options[${k}].replay`, x.replay);
      });
    }
  });
  if (!problems.length) {
    const ids = cardIds(quiz as QuizCard[]), dup = ids.find((id, i) => ids.indexOf(id) !== i);
    if (dup) problems.push(`${c.id}: duplicate quiz card id "${dup}"`);
  }
  return problems;
}
