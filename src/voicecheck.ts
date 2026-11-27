import { deepStrictEqual, equal } from 'node:assert/strict';
import type { TakeCheck, TakeWord } from './types.ts';
import { spokenWords } from './words.ts';

const ASR_DEADLINE_MS = 120_000;

// ASR words in order. ASR can group several words into one segment; only segment bounds are
// available, so each word gets an equal share of its segment.
function heardWords(value: unknown): TakeWord[] {
  if (!value || typeof value !== 'object' || !('segments' in value) || !Array.isArray(value.segments)) {
    throw new Error('Fish ASR returned no timestamp segments');
  }
  return value.segments.flatMap((segment: unknown) => {
    if (!segment || typeof segment !== 'object' || !('text' in segment) || typeof segment.text !== 'string'
      || !('start' in segment) || typeof segment.start !== 'number' || !Number.isFinite(segment.start)
      || !('end' in segment) || typeof segment.end !== 'number' || !Number.isFinite(segment.end)
      || segment.start < 0 || segment.end < segment.start) throw new Error('Fish ASR returned an invalid segment');
    const { start, end } = segment, words = spokenWords(segment.text);
    return words.map((text, i) => ({ text, t: start + (end - start) * i / words.length, end: start + (end - start) * (i + 1) / words.length }));
  });
}

/**
 * Compare the script with what ASR heard. `expected` are the take's normalized words with their TTS times;
 * each cue names the index of the word it lands on (expected.length = after the last word). A cue passes
 * only when that exact word occurrence is aligned to a heard word, so the same word elsewhere cannot stand in
 * for it. Among alignments with the fewest edits, the one whose paired words are closest in time wins, so a
 * dropped word of an adjacent repeat ("the the") is charged to the occurrence ASR did not hear. When the TTS
 * timestamps themselves lost an occurrence (word.ambiguous), no time identifies it, so a cue on that repeat fails.
 */
export function assess(expected: readonly Pick<TakeWord, 'text' | 't' | 'ambiguous'>[], heard: readonly TakeWord[], cues: Record<string, { index: number; t: number }>): TakeCheck {
  const width = heard.length + 1;
  const distance = new Uint32Array((expected.length + 1) * width);
  const drift = new Float64Array(distance.length);
  const step = new Uint8Array(distance.length);   // 0 pair (match or substitute), 1 skip expected, 2 skip heard
  for (let j = 1; j < width; j++) { distance[j] = j; step[j] = 2; }
  for (let i = 1; i <= expected.length; i++) {
    distance[i * width] = i; step[i * width] = 1;
    for (let j = 1; j < width; j++) {
      const at = i * width + j, pair = at - width - 1, up = at - width, left = at - 1;
      let best = distance[pair]! + Number(expected[i - 1]!.text !== heard[j - 1]!.text);
      let bestDrift = drift[pair]! + Math.abs(expected[i - 1]!.t - heard[j - 1]!.t), move = 0;
      if (distance[up]! + 1 < best || distance[up]! + 1 === best && drift[up]! < bestDrift) { best = distance[up]! + 1; bestDrift = drift[up]!; move = 1; }
      if (distance[left]! + 1 < best || distance[left]! + 1 === best && drift[left]! < bestDrift) { best = distance[left]! + 1; bestDrift = drift[left]!; move = 2; }
      distance[at] = best; drift[at] = bestDrift; step[at] = move;
    }
  }
  const matches = new Map<number, number>();
  for (let i = expected.length, j = heard.length; i || j;) {
    const move = step[i * width + j];
    if (move === 0) {
      if (expected[i - 1]!.text === heard[j - 1]!.text) matches.set(i - 1, j - 1);
      i--; j--;
    } else if (move === 1) i--;
    else j--;
  }
  let cueDrift = 0;
  const missingCues: string[] = [];
  for (const [name, cue] of Object.entries(cues)) {
    // An end cue has no following word. Its check uses the end of the last heard word.
    const at = cue.index >= expected.length ? heard.at(-1)?.end : expected[cue.index]!.ambiguous ? undefined : heard[matches.get(cue.index) ?? -1]?.t;
    if (at === undefined) missingCues.push(name);
    else cueDrift = Math.max(cueDrift, Math.abs(cue.t - at));
  }
  const errors = distance[expected.length * width + heard.length]!;
  const wer = expected.length ? errors / expected.length : heard.length ? 1 : 0;
  return { wer, missingCues, cueDrift, ok: wer <= 0.05 && missingCues.length === 0, retried: false };
}

// Fish ASR of a WAV take. The words are stored in Take.asr so a moved cue can be rechecked offline.
export async function transcribe(wav: Uint8Array<ArrayBuffer>, key: string): Promise<TakeWord[]> {
  const form = new FormData();
  form.set('audio', new Blob([wav], { type: 'audio/wav' }), 'take.wav');
  form.set('language', 'en');
  form.set('ignore_timestamps', 'false');
  const deadline = AbortSignal.timeout(ASR_DEADLINE_MS);
  try {
    const response = await fetch('https://api.fish.audio/v1/asr', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, model: 'transcribe-1-pro' }, body: form, signal: deadline,
    });
    if (!response.ok) {
      if (response.status === 401) throw new Error('Fish API key rejected: check FISH_API_KEY');
      if (response.status === 402) throw new Error('Fish API balance empty: top up at fish.audio/app/developers or use --model s2.1-pro-free');
      throw new Error(`Fish ASR failed (HTTP ${response.status})`);
    }
    return heardWords(await response.json());
  } catch (error) {
    if (deadline.aborted) throw new Error(`Fish ASR timed out after ${ASR_DEADLINE_MS / 1000} s`);
    throw error;
  }
}

if (import.meta.main) {
  const heard = heardWords({ segments: [{ text: 'A small circle.', start: 0, end: 3 }] });
  deepStrictEqual(heard.map(w => w.text), ['a', 'small', 'circle']);
  const timed = (words: string[]) => words.map((text, i) => ({ text, t: i / 2, end: (i + 1) / 2 }));
  deepStrictEqual(assess(heard, heard, { show: { index: 2, t: 2 }, end: { index: 3, t: 3 } }),
    { wer: 0, missingCues: [], cueDrift: 0, ok: true, retried: false });
  const bad = assess(timed(['a', 'large', 'circle']), heard, { absent: { index: 1, t: 1 } });
  equal(bad.ok, false);
  deepStrictEqual(bad.missingCues, ['absent']);
  equal(assess([], [], {}).wer, 0);
  // Review probe: the second "cache" was not spoken. The first one must not satisfy a cue on the second.
  const script = timed('we store the cache so the model reads it once and then the cache serves every later token from memory fast'.split(' '));
  const dropped = assess(script, timed(script.filter((_, i) => i !== 13).map(word => word.text)), { serve: { index: 13, t: 6.5 } });
  deepStrictEqual(dropped.missingCues, ['serve']);
  equal(dropped.ok, false);
  // Review probe: adjacent repeat, ASR drops one "the". The heard "the" belongs to the occurrence closest in time.
  const repeat = timed('when we cache the keys we keep the the values too so each new token reads them once from memory fast'.split(' '));
  equal(repeat.length, 21);
  const cuesOnBoth = { first: { index: 7, t: 3.5 }, second: { index: 8, t: 4 } };
  deepStrictEqual(assess(repeat, repeat.filter((_, i) => i !== 8), cuesOnBoth).missingCues, ['second']);
  deepStrictEqual(assess(repeat, repeat.filter((_, i) => i !== 7), cuesOnBoth).missingCues, ['first']);
  // Review probe: TTS timestamps and ASR both lost a "the", so alignWords marked the repeat ambiguous. The
  // surviving "the" must not satisfy a cue on either occurrence.
  const lost = repeat.map((word, i) => i === 7 || i === 8 ? { ...word, ambiguous: true as const } : word);
  deepStrictEqual(assess(lost, repeat.filter((_, i) => i !== 7), cuesOnBoth).missingCues, ['first', 'second']);
  console.log('voicecheck.ts ok');
}