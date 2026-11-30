// The patterns of references/unslop.md that a script can find. Errors stop tts, final and lesson; warnings only print,
// since words like "vector" or "surface" are real terms in many technical videos. Rule numbers match unslop.md.
import { deepStrictEqual, equal } from 'node:assert/strict';
import type { QuizCard, QuizOption, Storyboard } from './types.ts';

export type SlopLevel = 'error' | 'warn';
export interface SlopFinding { rule: number; match: string; level: SlopLevel }
type Pattern = { rule: number; level: SlopLevel; re: RegExp; word?: string };

const HINT: Record<number, string> = {
  7: 'use a plain word',
  8: 'say "is" or "has"',
  9: 'state the point',
  13: 'use a period or a comma; in narration, say "x minus y" for subtraction',
  18: 'delete the emoji',
  19: 'use straight quotes',
  20: 'delete the chatbot phrase',
  22: 'delete the praise and start with the point',
  23: 'cut the filler: "in order to" becomes "to"',
  24: 'keep one hedge at most',
  26: 'use the concrete word, unless this is the literal term',
  31: 'say "use"; the noun, as in the leverage of a lever, is fine',
};

// Whole words or phrases, case-insensitive; a space matches any run of whitespace, so markup removed between words does not hide them.
// An `opener` form matches only at the start of the text or of a sentence.
const words = (rule: number, level: SlopLevel, forms: Record<string, string>, opener = false): Pattern[] => Object.entries(forms)
  .map(([word, form]) => ({ rule, level, word, re: new RegExp(`${opener ? '(?<=^\\s*|[.!?]\\s+)' : '\\b'}(?:${form.replaceAll(' ', '\\s+')})\\b`, 'gi') }));
// A subject pronoun, modal or "to" just before "leverage" makes it a verb; "and" and "you" do not ("torque and leverage", "gives you leverage").
const VERB_BEFORE = '\\b(?:we|they|i|he|she|can|could|will|would|should|must|may|might|to)\\s+';

const PATTERNS: Pattern[] = [
  ...words(7, 'error', { additionally: 'additionally', crucial: 'crucial(?:ly)?', delve: 'delv(?:e|es|ed|ing)', enhance: 'enhanc(?:e|es|ed|ing)',
    foster: 'foster(?:s|ed|ing)?', landscape: 'landscapes?', pivotal: 'pivotal(?:ly)?', showcase: 'showcas(?:e|es|ed|ing)',
    testament: 'testaments?', underscore: 'underscor(?:e|es|ed|ing)', vibrant: 'vibrant(?:ly)?' }),
  // Rule 8's "features" stays a manual check: it is the plain noun in ML and product videos ("input features").
  ...words(8, 'error', { 'serves as': 'serv(?:e|es|ed|ing) as', 'stands as': 'st(?:and|ands|anding|ood) as', boasts: 'boast(?:s|ed|ing)?' }),
  { rule: 13, level: 'error', re: /[\u2014\u2013]|(?<=\s)--?(?=\s)/g },
  // Whole emoji sequences (keycaps, skin tones, flags, joined families); a text-style selector (U+FE0E) asks for a plain symbol.
  { rule: 18, level: 'error', re: /\p{RGI_Emoji}(?!\uFE0E)/gv },
  { rule: 19, level: 'error', re: /[\u201C\u201D\u2018\u2019]/g },
  ...words(20, 'error', { 'hope this helps': '(?:i )?hope (?:this|that) helps', 'let me know if': 'let me know if',
    'feel free to': 'feel free to', 'happy to help': 'happy to help' }),
  ...words(22, 'error', { 'great question': "(?:(?:what|that['\u2019]s|that is) an? )?(?:great|good|excellent) question", 'absolutely right': "you(?:['\u2019]re| are) absolutely right" }, true),
  ...words(23, 'error', { 'in order to': 'in order to', 'important to note': "it(?:['\u2019]s| is) important to note", 'worth noting': "it(?:['\u2019]s| is) worth noting" }),
  // Only unambiguous verb forms of "leverage" are errors; the noun, "leveraged" and other uses only warn.
  ...words(31, 'error', { utilize: 'utili[sz](?:e|es|ed|ing|ation)', leverage: `leverag(?:es|ing)|(?<=${VERB_BEFORE})leverage` }),
  ...words(31, 'warn', { leverage: `(?<!${VERB_BEFORE})leveraged?` }),
  ...words(26, 'warn', { substrate: 'substrates?', wedge: 'wedges?', vector: 'vectors?', nexus: 'nexus(?:es)?', primitive: 'primitives?',
    harness: 'harness(?:es)?', surface: 'surfaces?', scaffolding: 'scaffolding', paradigm: 'paradigms?', ratchet: 'ratchets?',
    'north star': 'north stars?', flywheel: 'flywheels?' }),
];
const HEDGE = /\b(?:may|might|could|perhaps|possibly)\b/gi;
// Rule 9 runs once per clause: a regex spanning "not just ... but" would rescan the rest of the clause for each "not just".
const NOT_JUST = /\bnot\s+(?:just|only)\b/i, BUT = /\bbut\b/i;
// A brace or bracket class stops at the next opener too, so an unclosed one never rescans the rest of the text.
const MARKUP = /\{[^{}]*\}|\[[^[\]]*\]/g;
// In written fields, " - " between a one-letter or numeric operand (or brackets) on each side is subtraction: "x - y", "n - 1", "f(x) - (y)".
const MINUS_LEFT = /(?:(?<![\p{L}\p{N}])\p{L}|\p{N}|[)\]])\s$/u, MINUS_RIGHT = /^\s(?:\p{L}(?![\p{L}\p{N}])|\p{N}|[(\[])/u;

// `allow` holds words the storyboard declares as real terms of its subject; a finding is dropped when its listed
// word or its exact match is allowed. Only narration has {cue}, {pause} and [tag] markup; other fields show brackets as written.
export function slopFindings(text: string, opts: { allow?: readonly string[]; narration?: boolean } = {}): SlopFinding[] {
  const plain = opts.narration ? text.replace(MARKUP, ' ') : text, allowed = new Set((opts.allow ?? []).map(a => a.toLowerCase()));
  const found: SlopFinding[] = [];
  for (const { rule, level, re, word } of PATTERNS) {
    for (const m of plain.matchAll(re)) {
      const match = m[0].replace(/\s+/g, ' '), at = m.index;
      if (rule === 13 && match === '-' && !opts.narration && MINUS_LEFT.test(plain.slice(Math.max(0, at - 3), at)) && MINUS_RIGHT.test(plain.slice(at + 1, at + 4))) continue;
      if (!allowed.has(match.toLowerCase()) && !(word && allowed.has(word))) found.push({ rule, match, level });
    }
  }
  for (const clause of plain.split(/[.!?;:]/)) {
    const start = NOT_JUST.exec(clause), but = start && BUT.exec(clause.slice(start.index + start[0].length));
    if (start && but) found.push({ rule: 9, match: clause.slice(start.index, start.index + start[0].length + but.index + 3).replace(/\s+/g, ' '), level: 'error' });
  }
  for (const sentence of plain.split(/(?<=[.!?])\s+/)) {
    if ((sentence.match(HEDGE)?.length ?? 0) > 1) found.push({ rule: 24, match: sentence.trim().replace(/\s+/g, ' '), level: 'warn' });
  }
  return found;
}

// Every string a viewer hears or reads: where it sits, the text, and whether it is narration. New viewer-text fields go here.
// A list field of the wrong shape goes to `problems`, so a storyboard this check reads before loadSB validates it cannot crash it.
function viewerTexts(sb: Storyboard, problems: string[]): [string, unknown, boolean?][] {
  const list = (where: string, v: unknown): unknown[] => {
    if (v === undefined || Array.isArray(v)) return v ?? [];
    problems.push(`${where} must be a list`);
    return [];
  };
  return [['title', sb.title], ...sb.chapters.flatMap(c => [
    [`${c.id} title`, c.title],
    [`${c.id} narration`, Array.isArray(c.narration) ? c.narration.join(' ') : c.narration, true],
    [`${c.id} takeaway`, c.takeaway],
    // Only the fields the lesson page shows for the card's kind: spot shows its options, the other kinds their answer and points.
    ...list(`${c.id} quiz`, c.quiz).flatMap((card, i): [string, unknown][] => {
      const at = `${c.id} quiz[${i}]`, q = (card ?? {}) as Partial<QuizCard>;
      if (q.kind === 'spot') return [[`${at} prompt`, q.prompt], ...list(`${at} options`, q.options).flatMap((o, k): [string, unknown][] =>
        [[`${at} options[${k}] text`, (o as QuizOption | null)?.text], [`${at} options[${k}] why`, (o as QuizOption | null)?.why]])];
      return [[`${at} prompt`, q.prompt], [`${at} answer`, q.answer], ...list(`${at} points`, q.points).map((p, k): [string, unknown] => [`${at} points[${k}]`, p])];
    }),
  ] as [string, unknown, boolean?][])];
}

// Errors as lines for the caller to refuse on; warnings go to `warn` and never block.
export function checkViewerText(sb: Storyboard, warn: (line: string) => void = console.warn): string[] {
  const errors = new Set<string>(), warnings = new Set<string>(), problems: string[] = [];
  for (const [where, text, narration] of viewerTexts(sb, problems)) {
    if (typeof text !== 'string') continue;
    for (const f of slopFindings(text, { allow: sb.unslop?.allow, narration })) (f.level === 'error' ? errors : warnings).add(`${where}: rule ${f.rule} "${f.match}": ${HINT[f.rule]}`);
  }
  warnings.forEach(w => warn(w));
  return [...problems, ...errors];
}

if (import.meta.main) {
  const rules = (t: string, allow?: string[], narration?: boolean) => slopFindings(t, { allow, narration }).map(f => `${f.level} ${f.rule} ${f.match}`);
  deepStrictEqual(rules('Let us delve in \u2014 now.'), ['error 7 delve', 'error 13 \u2014']);
  deepStrictEqual(rules('It delves, enhanced, fostering, showcases, underscored.').map(r => r.split(' ')[1]), ['7', '7', '7', '7', '7']);
  deepStrictEqual(rules('The {enhance} [delve] cue names are markup.', [], true), []);
  deepStrictEqual(rules('A quiz shows [we delve] and {delve} as written.'), ['error 7 delve', 'error 7 delve']);
  deepStrictEqual(rules('It serves as a key, stood as a sign and boasts speed. Input features are columns.'), ['error 8 serves as', 'error 8 stood as', 'error 8 boasts']);
  deepStrictEqual(rules('Not just fast, but cheap.'), ['error 9 Not just fast, but']);
  deepStrictEqual(rules('Not just fast. But cheap.'), []);
  deepStrictEqual(rules('A \u2013 B, fast - slow, an x-ray and a well-known one.'), ['error 13 \u2013', 'error 13 -']);
  deepStrictEqual(rules('What is x - y? Then n - 1, f(x) - (y) and 10 - 3.'), []);
  deepStrictEqual(rules('Then x - y.', [], true), ['error 13 -']);
  deepStrictEqual(rules('Launch \u{1F680} \u00A9 2026 \u2764\uFE0F'), ['error 18 \u{1F680}', 'error 18 \u2764\uFE0F']);
  deepStrictEqual(rules('Step 1\uFE0F\u20E3, \u231A, text \u231A\uFE0E, \u{1F44D}\u{1F3FD}, \u{1F1FA}\u{1F1F8}, \u{1F468}\u200D\u{1F469}\u200D\u{1F467}.'),
    ['1\uFE0F\u20E3', '\u231A', '\u{1F44D}\u{1F3FD}', '\u{1F1FA}\u{1F1F8}', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'].map(e => `error 18 ${e}`));
  deepStrictEqual(rules('It\u2019s \u201Cfast\u201D.'), ['error 19 \u2019', 'error 19 \u201C', 'error 19 \u201D']);
  deepStrictEqual(rules('Great question! I hope this helps.'), ['error 20 I hope this helps', 'error 22 Great question']);
  deepStrictEqual(rules('Yes. That is a great question, and a good question in the middle is fine.'), ['error 22 That is a great question']);
  deepStrictEqual(rules('{cue} You are absolutely right.', [], true), ['error 22 You are absolutely right']);
  deepStrictEqual(rules("In order {cue} to see it, it's worth noting the cache.", [], true), ['error 23 In order to', "error 23 it's worth noting"]);
  deepStrictEqual(rules('We utilize it, leverage the cache, want to leverage it, and are leveraging it.'),
    ['error 31 utilize', 'error 31 leverage', 'error 31 leveraging', 'warn 31 leverage']);
  deepStrictEqual(rules('We leverage cached results. Teams leveraging caches. They can leverage it. The system leverages caching.'),
    ['error 31 leverage', 'error 31 leveraging', 'error 31 leverage', 'error 31 leverages']);
  deepStrictEqual(rules('Compare torque and leverage. This gives you leverage. It leveraged a lever. Mechanical leverage helps. The leverage of a lever is large.'),
    ['leverage', 'leverage', 'leveraged', 'leverage', 'leverage'].map(m => `warn 31 ${m}`));
  deepStrictEqual(rules('The landscape and its landscapes.', ['Landscape']), []);
  deepStrictEqual(rules('A vector on the surface.'), ['warn 26 vector', 'warn 26 surface']);
  deepStrictEqual(rules('It may rain. It might, perhaps, snow.'), ['warn 24 It might, perhaps, snow.']);
  const sb = { title: 'A vibrant title', unslop: { allow: ['foster'] }, chapters: [{ id: 'c1', title: 'Foster care', narration: ['The vector', 'in order to go.'], takeaway: 'Plain.',
    quiz: [{ kind: 'spot', prompt: 'Why delve?', options: [{ text: 'Yes', correct: true }, { text: 'No', why: 'It is crucial.' }] }] }] } as unknown as Storyboard;
  const warned: string[] = [];
  deepStrictEqual(checkViewerText(sb, w => warned.push(w)), ['title: rule 7 "vibrant": use a plain word',
    'c1 narration: rule 23 "in order to": cut the filler: "in order to" becomes "to"', 'c1 quiz[0] prompt: rule 7 "delve": use a plain word',
    'c1 quiz[0] options[1] why: rule 7 "crucial": use a plain word']);
  equal(warned.join(), 'c1 narration: rule 26 "vector": use the concrete word, unless this is the literal term');
  // The page shows no answer or points on a spot card and no options on the other kinds, so those are not checked.
  const kinds = { title: 'T', chapters: [{ id: 'c1', title: 'T', narration: 'One.', quiz: [
    { kind: 'spot', prompt: 'Which?', answer: 'Great question, we delve.', points: ['crucial'], options: [{ text: 'A', correct: true }, null] },
    { kind: 'explain', prompt: 'Why?', points: ['It reads once.'], options: {} },
    { kind: 'predict', prompt: 'What next?', answer: 'It is pivotal.', pause: 'x' }] }] } as unknown as Storyboard;
  deepStrictEqual(checkViewerText(kinds), ['c1 quiz[2] answer: rule 7 "pivotal": use a plain word']);
  const bad = { title: 'T', chapters: [{ id: 'c1', title: 'T', narration: 'One.', quiz: [{ kind: 'apply', prompt: 'P', points: 'delve' }, { kind: 'spot', prompt: 'P', options: {} }] },
    { id: 'c2', title: 'T', narration: 'Two.', quiz: {} }] } as unknown as Storyboard;
  deepStrictEqual(checkViewerText(bad), ['c1 quiz[0] points must be a list', 'c1 quiz[1] options must be a list', 'c2 quiz must be a list']);
  // Inputs that made the old patterns rescan the rest of the text: many "not only" with no "but", unclosed markup, long prose.
  for (const [name, unit] of [['not only', 'not only '], ['open brace', '{ ['], ['prose', 'The cache may grow - and a vector stands as one. ']] as const) {
    const text = unit.repeat(Math.ceil(100_000 / unit.length)).slice(0, 100_000);
    for (const narration of [false, true]) {
      const t0 = performance.now();
      slopFindings(text, { narration });
      const ms = performance.now() - t0;
      if (ms >= 50) throw new Error(`slopFindings took ${ms.toFixed(1)} ms on 100 KB of "${name}" (narration ${narration}); the limit is 50 ms`);
    }
  }
  console.log('unslop.ts ok');
}
