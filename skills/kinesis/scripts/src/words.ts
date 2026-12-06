// One definition of "spoken word", shared by the term audit, TTS cue alignment and the voice check.
// Markup: {cue} and {pause...} are not spoken; [tags] are Fish direction tags, not spoken.

const MARKUP = /\{[^}]*\}|\[[^\]]*\]/g;

export function normWord(w: string): string {
  return w.toLowerCase().replace(/[’‘]/g, "'").replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '').replace(/^'+|'+$/g, '');
}

// Spoken tokens in order: `display` keeps the author's case and punctuation (for captions),
// `norm` is the matching key (for timestamps, the term audit and the voice check).
// Standalone punctuation ("—", "…") is not a word: it joins the previous token's display.
export function spokenTokens(text: string): { display: string; norm: string }[] {
  const out: { display: string; norm: string }[] = [];
  let lead = '';
  for (const display of text.replace(MARKUP, ' ').split(/\s+/).filter(Boolean)) {
    const norm = normWord(display);
    const last = out.at(-1);
    if (norm) out.push({ display: lead + display, norm }), lead = '';
    else if (last) last.display += ' ' + display;
    else lead += display + ' ';
  }
  return out;
}

// Spoken words of a narration string, normalized, in order.
export function spokenWords(text: string): string[] {
  return spokenTokens(text).map(t => t.norm);
}

export const isSilent = (text: string): boolean => spokenTokens(text).length === 0;

// Whether the spoken words `said` hold `phrase` as whole words. Its last word may add a plural or possessive ending
// (cats, boxes, cat's), so `cat` matches `cats` but never `catapult`.
export function hasPhrase(said: string[], phrase: string[]): boolean {
  const last = phrase.length - 1;
  return phrase.length > 0 && said.some((_, i) => phrase.every((t, k) =>
    k < last ? said[i + k] === t : ['', 's', 'es', "'s", "s'"].some(end => said[i + k] === t + end)));
}

if (import.meta.main) {
  const got = spokenWords("[warm] Imagine {hook} adding two lists — {pause} it's “fast”. {end}");
  const want = ['imagine', 'adding', 'two', 'lists', "it's", 'fast'];
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`spokenWords: ${JSON.stringify(got)}`);
  console.log('words.ts ok');
  const tokens = spokenTokens('Watch this, {cue} then move! [warm] {pause}');
  if (JSON.stringify(tokens.map(t => t.display)) !== '["Watch","this,","then","move!"]') throw new Error(`spokenTokens: ${JSON.stringify(tokens)}`);
  if (!isSilent('[warm] {pause}')) throw new Error('isSilent');
  const dash = spokenTokens('Watch this — then move!').map(t => t.display);
  if (JSON.stringify(dash) !== '["Watch","this —","then","move!"]') throw new Error(`standalone punctuation: ${JSON.stringify(dash)}`);
}
