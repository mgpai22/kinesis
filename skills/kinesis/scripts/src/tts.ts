import { deepStrictEqual, equal, rejects, throws } from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fishKey } from './env.ts';
import { renameOver } from './fsx.ts';
import { assess, transcribe } from './voicecheck.ts';
import { DEFAULT_MODEL, DEFAULT_TONE, DEFAULT_VOICE, type Storyboard, type Take, type TakeWord } from './types.ts';
import { isSilent, normWord, spokenTokens, spokenWords } from './words.ts';

const MARKUP = /\{([^}]*)\}|\[([^\]]*)\]/g;
const PAUSE = /^pause(?::(long|\d+))?$/;
const CUE = /^[A-Za-z0-9_-]+$/;
const BALANCE = 'Fish API balance empty: top up at fish.audio/app/developers or use --model s2.1-pro-free';

function narrationProblems(text: string): { problem: string; at: number }[] {
  const problems: { problem: string; at: number }[] = [];
  let open = '', start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '{' || char === '[') {
      if (open) problems.push({ problem: 'nested markup', at: i });
      else { open = char; start = i; }
    } else if (char === '}' || char === ']') {
      if (!open || (open === '{' ? char !== '}' : char !== ']')) problems.push({ problem: 'unbalanced brackets', at: i });
      else {
        const content = text.slice(start + 1, i);
        if (open === '{' && !PAUSE.test(content) && (!CUE.test(content) || content.startsWith('pause:'))) {
          problems.push({ problem: 'unknown narration markup', at: start });
        }
        open = '';
      }
    } else if (!open && /[0-9%$&+=<>/\\^*#@~|()_]/.test(char)) {
      problems.push({ problem: /[0-9]/.test(char) ? 'write digits as spoken words' : `write symbol ${char} as spoken words`, at: i });
    }
  }
  if (open) problems.push({ problem: 'unbalanced brackets', at: start });
  return problems;
}

export function lintNarration(sb: Storyboard): string[] {
  return sb.chapters.flatMap(chapter => narrationProblems(chapter.text).map(({ problem, at }) =>
    `${chapter.id}: ${problem} near "${chapter.text.slice(Math.max(0, at - 15), at + 25).replace(/\s+/g, ' ')}"`));
}

export function toFishText(narration: string, tone: string): { text: string; words: string[]; cueAt: Record<string, number> } {
  const problems = narrationProblems(narration);
  if (problems.length) throw new Error(`Invalid narration: ${problems[0]!.problem}`);
  const cueAt: Record<string, number> = Object.create(null);
  const text = narration.replace(MARKUP, (markup: string, brace: string | undefined, _tag: string | undefined, offset: number) => {
    if (brace === undefined) return markup;
    const pause = PAUSE.exec(brace);
    if (pause) return pause[1] === 'long' || Number(pause[1]) >= 600 ? ' [long-break] ' : ' [break] ';
    if (Object.hasOwn(cueAt, brace)) throw new Error(`Duplicate narration cue: ${brace}`);
    cueAt[brace] = spokenWords(narration.slice(0, offset)).length;
    return ' ';
  });
  return { text: [tone.trim(), text.replace(/\s+/g, ' ').trim()].filter(Boolean).join(' '), words: spokenWords(narration), cueAt };
}

interface Segment { text: string; start: number; end: number }
interface ChunkAlignment { offset: number; segments: Segment[]; length: number }

function segmentsOf(alignment: unknown): Segment[] {
  const segments: unknown = Array.isArray(alignment) ? alignment
    : alignment && typeof alignment === 'object' && 'segments' in alignment ? alignment.segments : undefined;
  if (!Array.isArray(segments)) throw new Error('Fish TTS returned an invalid alignment');
  return segments.map((segment: unknown) => {
    if (!segment || typeof segment !== 'object' || !('text' in segment) || typeof segment.text !== 'string'
      || !('start' in segment) || typeof segment.start !== 'number' || !Number.isFinite(segment.start)
      || !('end' in segment) || typeof segment.end !== 'number' || !Number.isFinite(segment.end)
      || segment.start < 0 || segment.end < segment.start) throw new Error('Fish TTS returned an invalid timestamp segment');
    return { text: segment.text, start: segment.start, end: segment.end };
  });
}

function wav(pcm: Buffer): Buffer<ArrayBuffer> {
  if (!pcm.length || pcm.length % 2) throw new Error('Fish TTS returned empty or incomplete PCM audio');
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(44100, 24); header.writeUInt32LE(88200, 28); header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const TTS_DEADLINE_MS = 300_000;

async function synthesize(text: string, model: string, voice: string, key: string): Promise<{ audio: Buffer<ArrayBuffer>; segments: Segment[]; duration: number }> {
  // One deadline covers the retries and the whole stream.
  const deadline = AbortSignal.timeout(TTS_DEADLINE_MS);
  try {
    let response: Response;
    for (let attempt = 0; ; attempt++) {
      response = await fetch('https://api.fish.audio/v1/tts/stream/with-timestamp', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', model }, signal: deadline,
        body: JSON.stringify({ text, reference_id: voice, format: 'pcm', sample_rate: 44100, normalize: false, latency: 'normal' }),
      });
      if (response.ok) break;
      if (response.status === 401) throw new Error('Fish API key rejected: check FISH_API_KEY');
      if (response.status === 402) throw new Error(BALANCE);
      if (![429, 503].includes(response.status) || attempt === 2) throw new Error(`Fish TTS failed (HTTP ${response.status})`);
      await response.body?.cancel();
      await Bun.sleep(1000 * 2 ** attempt);
    }
    // Never retry past this point: the stream has started and a second request bills again.
    if (!response.body) throw new Error('Fish TTS returned no audio stream');
    return await readStream(response.body);
  } catch (error) {
    if (deadline.aborted) throw new Error(`Fish TTS timed out after ${TTS_DEADLINE_MS / 1000} s`);
    throw error;
  }
}

// Fish documents no terminal event (docs.fish.audio, "Text to Speech Stream with Timestamps"), so EOF ends the
// stream. A cut stream is caught here (audio shorter than the chunk durations or segment ends Fish reported)
// and in alignWords (timestamps stop before the last word, or a word starts after the audio ends).
async function readStream(body: ReadableStream<Uint8Array>): Promise<{ audio: Buffer<ArrayBuffer>; segments: Segment[]; duration: number }> {
  const audio: Buffer[] = [];
  const alignments = new Map<number, ChunkAlignment>();
  function event(block: string): void {
    const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return;
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== 'object') throw new Error('Fish TTS returned an invalid stream event');
    if ('error' in value) throw new Error('Fish TTS reported a stream error');
    if ('audio_base64' in value && value.audio_base64 !== null && value.audio_base64 !== '') {
      if (typeof value.audio_base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value.audio_base64)) throw new Error('Fish TTS returned invalid audio encoding');
      audio.push(Buffer.from(value.audio_base64, 'base64'));
    }
    if ('alignment' in value && value.alignment !== null) {
      if (!('chunk_seq' in value) || !Number.isInteger(value.chunk_seq)
        || !('chunk_audio_offset_sec' in value) || typeof value.chunk_audio_offset_sec !== 'number'
        || !Number.isFinite(value.chunk_audio_offset_sec) || value.chunk_audio_offset_sec < 0) throw new Error('Fish TTS returned an invalid chunk offset');
      const reported = value.alignment && typeof value.alignment === 'object' && 'audio_duration' in value.alignment ? value.alignment.audio_duration : undefined;
      if (reported !== undefined && (typeof reported !== 'number' || !Number.isFinite(reported) || reported < 0)) throw new Error('Fish TTS returned an invalid chunk duration');
      const segments = segmentsOf(value.alignment);
      alignments.set(value.chunk_seq as number, { offset: value.chunk_audio_offset_sec, segments, length: Math.max(reported ?? 0, ...segments.map(segment => segment.end)) });
    }
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending = (pending + decoder.decode(value, { stream: !done })).replace(/\r\n/g, '\n');
      let boundary: number;
      while ((boundary = pending.indexOf('\n\n')) !== -1) {
        event(pending.slice(0, boundary)); pending = pending.slice(boundary + 2);
      }
      if (done) break;
    }
    if (pending.trim()) event(pending);
  } finally { await reader.cancel(); reader.releaseLock(); }
  const pcm = Buffer.concat(audio);
  if (pcm.subarray(0, 4).toString() === 'RIFF') throw new Error('Fish returned WAV for a PCM request');
  const duration = pcm.length / 88200;
  const covered = Math.max(0, ...[...alignments.values()].map(chunk => chunk.offset + chunk.length));
  // A cut stream drops whole PCM events, so a shortfall of up to one typical (median) event, or 50 ms of
  // audio_duration rounding, is tolerated. The event term is capped at 100 ms so a stream sent as a few big
  // events cannot hide a lost tail. ponytail: bounds unverified against a recorded Fish stream; tighten from one.
  const events = audio.map(event => event.length / 88200).sort((a, b) => a - b);
  const slack = Math.max(0.05, Math.min(events[events.length >> 1] ?? 0, 0.1));
  if (covered - duration > slack) throw new Error(`Fish TTS stream ended early: ${duration.toFixed(2)} s of audio for ${covered.toFixed(2)} s of timestamps`);
  const segments = [...alignments.entries()].sort(([a], [b]) => a - b).flatMap(([, chunk]) => chunk.segments.map(segment => ({
    text: segment.text, start: segment.start + chunk.offset, end: segment.end + chunk.offset,
  })));
  return { audio: wav(pcm), segments, duration };
}

function alignWords(words: string[], segments: Segment[], duration: number): TakeWord[] {
  const timestamps = segments.flatMap(segment => {
    const pieces = spokenWords(segment.text);
    return pieces.map((text, i) => ({ text: normWord(text), t: segment.start + (segment.end - segment.start) * i / pieces.length,
      end: segment.start + (segment.end - segment.start) * (i + 1) / pieces.length }));
  });
  const aligned: (TakeWord | undefined)[] = Array(words.length);
  const stampOf = new Int32Array(words.length).fill(-1);
  // Each word takes the next timestamp that spells it; equal counts get no blind position pairing, so a
  // mismatch ("one two two" for "one two three") leaves that word to the gap fill below.
  let cursor = 0;
  for (let i = 0; i < words.length; i++) {
    let match = -1;
    for (let j = cursor; j <= Math.min(timestamps.length - 1, cursor + 3); j++) {
      if (timestamps[j]!.text === normWord(words[i]!)) { match = j; break; }
    }
    if (match >= 0) {
      const stamp = timestamps[match]!;
      if (stamp.t >= duration) throw new Error(`Fish TTS stream ended early: "${words[i]}" starts at ${stamp.t.toFixed(2)} s, after ${duration.toFixed(2)} s of audio`);
      aligned[i] = { text: words[i]!, t: stamp.t, end: Math.min(duration, stamp.end) };
      stampOf[i] = match;
      cursor = match + 1;
    }
  }
  if (words.length && !aligned.some(Boolean)) throw new Error('Fish TTS returned no usable word timestamps');
  if (timestamps.length < words.length && !aligned.at(-1)) {
    throw new Error(`Fish TTS stream ended early: timestamps for ${timestamps.length} of ${words.length} words, last word missing`);
  }
  // Partial alignments leave gaps. Distribute those words between the known bounds.
  for (let i = 0; i < words.length;) {
    if (aligned[i]) { i++; continue; }
    const start = i;
    while (i < words.length && !aligned[i]) i++;
    const from = aligned[start - 1]?.end ?? 0;
    const to = Math.max(from, aligned[i]?.t ?? duration);
    for (let j = start; j < i; j++) aligned[j] = {
      text: words[j]!, t: from + (to - from) * (j - start) / (i - start), end: from + (to - from) * (j - start + 1) / (i - start),
    };
  }
  // An adjacent repeat ("the the") whose occurrences did not each get their own consecutive timestamp lost one
  // in the TTS alignment: which occurrence a surviving time belongs to is unknown, so assess fails cues on it.
  for (let start = 0, i = 1; i <= words.length; i++) {
    if (i < words.length && normWord(words[i]!) === normWord(words[start]!)) continue;
    let lost = false;
    for (let j = start; j < i; j++) lost ||= stampOf[j]! < 0 || j > start && stampOf[j] !== stampOf[j - 1]! + 1;
    if (i - start > 1 && lost) for (let j = start; j < i; j++) aligned[j]!.ambiguous = true;
    start = i;
  }
  return aligned.map(word => { if (!word) throw new Error('Missing word alignment'); return word; });
}

const FRAME = 441;  // 10 ms of 44.1 kHz mono
const RAMP = 882;   // 20 ms fade at an edge that touches speech
const WINDOW = 30;  // frames: Fish word timestamps can be off by up to ~0.3 s

/**
 * Fish S2 fills pauses ({pause} [break] and plain sentence ends) with rhythmic breath bursts that sound
 * like panting. They are about as loud as speech, so a level gate cannot remove them. Silence each gap
 * between timed words instead. A 10 ms frame within 40 dB of the loud speech level counts as speech.
 * Timestamps can be ~0.3 s off, so the 0.3 s after a word's end and before the next word's start are
 * uncertain: any speech frame there belongs to the word, as does speech contiguous with it. Keep 40 ms
 * after that tail and 100 ms before that onset, skip gaps under 120 ms, and fade over 20 ms. The cost: a
 * breath within 0.3 s of a word stays. Edits the 16-bit WAV in place. Bump CLEANUP when this changes.
 */
export function quietGaps(wav: Buffer, words: readonly TakeWord[]): void {
  const samples = (wav.length - 44) >> 1, frames = Math.floor(samples / FRAME);
  if (!words.length || !frames) return;
  const power = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let i = f * FRAME; i < (f + 1) * FRAME; i++) sum += wav.readInt16LE(44 + 2 * i) ** 2;
    power[f] = sum / FRAME;
  }
  const speechAbove = power.toSorted()[Math.floor(frames * 0.95)]! * 1e-4;
  const speech = (f: number) => (power[f] ?? 0) > speechAbove;
  const duration = samples / 44100;
  for (let i = 0; i <= words.length; i++) {
    const first = i === 0, last = i === words.length;
    const lo = first ? 0 : Math.round(words[i - 1]!.end * 100), hi = last ? frames : Math.round(words[i]!.t * 100);
    let from = lo, to = hi;
    if (!first) {
      for (let f = Math.min(hi, lo + WINDOW); f > lo; f--) if (speech(f - 1)) { from = f; break; }
      while (from < hi && speech(from)) from++;
    }
    if (!last) {
      for (let f = Math.max(from, hi - WINDOW); f < hi; f++) if (speech(f)) { to = f; break; }
      while (to > from && speech(to - 1)) to--;
    }
    const start = first ? 0 : from / 100 + 0.04, end = last ? duration : to / 100 - 0.1;
    if (end - start < 0.12) continue;
    const n0 = Math.round(start * 44100), n1 = Math.min(samples, Math.round(end * 44100));
    for (let n = n0; n < n1; n++) {
      const gain = Math.max(first ? 0 : 1 - (n - n0) / RAMP, last ? 0 : 1 - (n1 - 1 - n) / RAMP, 0);
      wav.writeInt16LE(Math.round(wav.readInt16LE(44 + 2 * n) * gain), 44 + 2 * n);
    }
  }
}

// Version of take alignment (alignWords, its ambiguous-repeat flag) and cleanup (quietGaps). Part of every take's
// source hash, so bumping it re-voices every take; takes made before a bump never pass a recheck on stale data.
const TAKE_VERSION = 'quiet-gaps-2+ambiguous-repeats';
const sha1 = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex');

// Identity of the narration a take was made from. Take.source holds it; render rejects a take whose source differs.
export function fishTextHash(narration: string, tone: string): string {
  return sha1([toFishText(narration, tone).text, TAKE_VERSION]);
}

// Contents of audio/<id>.hash, the take's commit marker (written last). Render uses a take only while it matches.
export const takeHash = (model: string, voice: string, source: string) => sha1([model, voice, source]);

// A cue lands on the start of word `index`, or on the end of the last word.
function cueTimes(cueAt: Record<string, number>, words: readonly TakeWord[]): Record<string, number> {
  const cues: Record<string, number> = Object.create(null);
  for (const [name, index] of Object.entries(cueAt)) cues[name] = words[index]?.t ?? words.at(-1)?.end ?? 0;
  return cues;
}

const takeJson = (take: Take) => JSON.stringify(take, null, 2) + '\n';

async function cachedTake(path: string, hash: string): Promise<{ take: Take; audio: Buffer<ArrayBuffer> } | undefined> {
  try {
    if ((await readFile(`${path}.hash`, 'utf8')).trim() !== hash) return;
    const audio = await readFile(`${path}.wav`);
    return { take: JSON.parse(await readFile(`${path}.json`, 'utf8')) as Take, audio };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
}

// Replace audio/<id>.{wav,json,hash}. The new files go to unique temps first. The old hash, then the old json, are
// renamed aside before the new wav lands; if the wav cannot land (on Windows a media player may hold it open), the
// json and then the hash are renamed back and the old take stays whole. A backup that cannot be renamed back is kept,
// and so is every backup after it (never a hash without its json), and the error names them. After the wav, the json
// and then the hash land; if either cannot, no hash is left (render refuses the half-replaced take), the old json and
// hash backups are kept, and the error, a WavReplaced, names them. A crash at any point leaves no hash or a hash matching
// its wav and json: a cache miss (re-voice), never a stale pairing.
// ponytail: no lock, so two tts processes voicing one chapter at once can interleave renames; add a lock file if that happens.
class WavReplaced extends Error {}
let takeMove = renameOver;   // the self-check swaps it to fail one rename inside voiceChapters
async function commitTake(path: string, audio: Buffer, take: Take, hash: string, move = takeMove): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`, aside: string[] = [], kept: string[] = [];
  try {
    await writeFile(`${temp}.wav`, audio);
    await writeFile(`${temp}.json`, takeJson(take));
    await writeFile(`${temp}.hash`, hash + '\n');
    try {
      for (const ext of ['hash', 'json']) {
        try {
          await move(`${path}.${ext}`, `${temp}.${ext}.old`);
          aside.unshift(ext);
        } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      }
      await move(`${temp}.wav`, `${path}.wav`);
    } catch (error) {
      let restoreError: unknown;
      for (const ext of aside) {
        if (!restoreError) try { await move(`${temp}.${ext}.old`, `${path}.${ext}`); continue; } catch (e) { restoreError = e; }
        kept.push(`${temp}.${ext}.old`);
      }
      if (kept.length) throw new Error(`Could not replace ${path}.wav (${String(error)}), then could not restore the old take (${String(restoreError)}). Kept ${kept.join(' and ')}: rename the .json.old backup to ${path}.json and the .hash.old backup to ${path}.hash, or rerun tts --force.`, { cause: error });
      throw error;
    }
    try {
      for (const ext of ['json', 'hash']) await move(`${temp}.${ext}`, `${path}.${ext}`);
    } catch (error) {
      kept.push(...aside.map(ext => `${temp}.${ext}.old`));
      throw new WavReplaced(`Replaced ${path}.wav but could not install its .json and .hash (${String(error)}), so the take is not committed; rerun tts.${kept.length ? ` Kept the old take's ${kept.join(' and ')}; do not rename them back, the old wav is gone.` : ''}`, { cause: error });
    }
  } finally { for (const ext of ['wav', 'json', 'hash', 'json.old', 'hash.old']) if (!kept.includes(`${temp}.${ext}`)) await rm(`${temp}.${ext}`, { force: true }); }
}

// Write a unique temp beside dst and rename it over dst, so a symlink planted at dst is replaced, not followed.
async function putFile(dst: string, data: string | Uint8Array): Promise<void> {
  const temp = `${dst}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, data, { flag: 'wx' });
    await renameOver(temp, dst);
  } finally { await rm(temp, { force: true }); }
}

export async function voiceChapters(work: string, sb: Storyboard, opts: { force?: boolean; model?: string; voice?: string; check?: boolean }, log: (...a: unknown[]) => void): Promise<void> {
  const errors = lintNarration(sb);
  if (errors.length) throw new Error(errors.join('\n'));
  const directory = join(work, 'audio'), failedDirectory = join(directory, 'failed');
  await mkdir(directory, { recursive: true });
  const model = opts.model ?? sb.model ?? DEFAULT_MODEL;
  const voice = opts.voice ?? sb.voice ?? DEFAULT_VOICE;
  const tone = sb.tone ?? DEFAULT_TONE;
  const checking = opts.check !== false;
  let key: string | undefined;
  const apiKey = () => key ??= fishKey();
  let next = 0;
  const failed: string[] = [];
  const jobs = Number(process.env.KINESIS_JOBS ?? 4);
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error('KINESIS_JOBS must be a positive integer');
  async function chapterVoice(chapter: Storyboard['chapters'][number]): Promise<void> {
    if (isSilent(chapter.text)) { log(chapter.id, '(no narration)'); return; }
    const prepared = toFishText(chapter.text, tone);
    const source = fishTextHash(chapter.text, tone);
    // Moving a {cue} keeps the take: cue times and the cue check are recomputed from stored words and ASR.
    const hash = takeHash(model, voice, source);
    const path = join(directory, chapter.id);
    const cueRefs = (cues: Record<string, number>) => Object.fromEntries(Object.entries(prepared.cueAt).map(([name, index]) => [name, { index, t: cues[name]! }]));
    const cached = opts.force ? undefined : await cachedTake(path, hash);
    let stale: Take | undefined;   // the cached take, with the recheck it just failed
    if (cached) {
      const { take } = cached, cues = cueTimes(prepared.cueAt, take.words);
      const updated: Take = { ...take, cues };
      if (checking) {
        updated.asr ??= await transcribe(cached.audio, apiKey());
        updated.check = { ...assess(take.words, updated.asr, cueRefs(cues)), retried: take.check?.retried ?? false };
      } else if (JSON.stringify(cues) !== JSON.stringify(take.cues)) delete updated.check;
      if (!checking || updated.check!.ok) {
        const changed = takeJson(updated) !== takeJson(take);
        if (changed) await putFile(`${path}.json`, takeJson(updated));
        log(chapter.id, changed ? '(cached take, cues or check updated)' : '(cached)');
        return;
      }
      stale = updated;
      log(chapter.id, '(cached take fails the voice check; re-voicing)');
    }
    const display = spokenTokens(chapter.text).map(token => token.display);
    async function makeTake(): Promise<{ take: Take; audio: Buffer<ArrayBuffer> }> {
      const result = await synthesize(prepared.text, model, voice, apiKey());
      const words = alignWords(prepared.words, result.segments, result.duration).map((word, i) => ({ ...word, display: display[i]! }));
      quietGaps(result.audio, words);
      const cues = cueTimes(prepared.cueAt, words);
      const take: Take = { source, words, cues, speech: result.duration, model, voice };
      if (checking) {
        take.asr = await transcribe(result.audio, apiKey());
        take.check = assess(words, take.asr, cueRefs(cues));
      }
      return { take, audio: result.audio };
    }
    const failedFiles = ['wav', 'json', 'previous.wav', 'previous.json'].map(ext => join(failedDirectory, `${chapter.id}.${ext}`));
    let committed = false, wroteFailed = false;
    try {
      let selected = await makeTake();
      if (selected.take.check && !selected.take.check.ok) {
        selected = await makeTake();
        selected.take.check!.retried = true;
      }
      const check = selected.take.check;
      const summary = [`${selected.take.speech.toFixed(2)}s`, check ? `wer ${check.wer.toFixed(3)} drift ${check.cueDrift.toFixed(2)}s${check.retried ? ' (re-voiced)' : ''}` : ''];
      if (check && !check.ok) {
        // Never cached: kept only so the failure can be heard and read.
        await mkdir(failedDirectory, { recursive: true });
        await putFile(failedFiles[0]!, selected.audio);
        await putFile(failedFiles[1]!, takeJson(selected.take));
        wroteFailed = true;
        failed.push(chapter.id);
        log(chapter.id, ...summary, `(voice check failed${check.missingCues.length ? `, missing cues ${check.missingCues.join(' ')}` : ''}; take in audio/failed/)`);
        return;
      }
      try {
        await commitTake(path, selected.audio, selected.take, hash);
      } catch (error) {
        if (!stale || !(error instanceof WavReplaced)) throw error;
        // The new wav already replaced the stale take's, so the new take stays whole in audio/ (no hash: render refuses
        // it) and the stale take's json goes to audio/failed/ alone; never pair it with audio of another take.
        const old = stale;
        stale = undefined;
        await mkdir(failedDirectory, { recursive: true });
        await rm(failedFiles[2]!, { force: true });
        await putFile(failedFiles[3]!, takeJson(old));
        await putFile(`${path}.json`, takeJson(selected.take));
        error.message += ` The new take is ${path}.wav and ${path}.json; the old take's failed recheck is ${failedFiles[3]}, without audio.`;
        throw error;
      }
      committed = true;
      for (const file of failedFiles) await rm(file, { force: true });
      log(chapter.id, ...summary);
    } finally {
      if (stale && !committed) {
        // The cached take failed its recheck: take it out of audio/ (hash first) even when the re-voice threw, so
        // render stops. With no fresh failed take it becomes audio/failed/<id>.*, the failed-voice marker.
        const [wavTo, jsonTo] = wroteFailed ? [failedFiles[2]!, failedFiles[3]!] : [failedFiles[0]!, failedFiles[1]!];
        await mkdir(failedDirectory, { recursive: true });
        await rm(`${path}.hash`, { force: true });
        await putFile(jsonTo, takeJson(stale));
        await rm(`${path}.json`, { force: true });
        await renameOver(`${path}.wav`, wavTo);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, jobs, sb.chapters.length) }, async () => {
    while (next < sb.chapters.length) {
      const chapter = sb.chapters[next++];
      if (chapter) await chapterVoice(chapter);
    }
  }));
  if (failed.length) {
    throw new Error(`Voice check failed after a retry: ${failed.join(', ')}. Takes are in audio/failed/ for diagnosis and were not cached; fix the narration and rerun tts, or pass --no-check.`);
  }
}

if (import.meta.main) {
  const prepared = toFishText('{intro} A [warm] circle {pause} moves. {pause:599} Now {pause:600} it {pause:long} stops. {end}', '[curious]');
  equal(prepared.text, '[curious] A [warm] circle [break] moves. [break] Now [long-break] it [long-break] stops.');
  deepStrictEqual(prepared.words, ['a', 'circle', 'moves', 'now', 'it', 'stops']);
  deepStrictEqual({ ...prepared.cueAt }, { intro: 0, end: 6 });
  for (const text of ['two 2', 'a + b', 'bad {pause:soon}', 'bad [tag', 'bad }', 'bad {nested[x]}']) {
    equal(narrationProblems(text).length > 0, true, text);
  }
  equal(narrationProblems('{cue_2} [tone2] two.').length, 0);
  throws(() => toFishText('{x} one {x} two', ''));
  deepStrictEqual(alignWords(['a', 'b'], [{ text: 'wrong', start: 0, end: 0 }, { text: 'b', start: 1, end: 2 }], 2),
    [{ text: 'a', t: 0, end: 1 }, { text: 'b', t: 1, end: 2 }]);
  // Equal counts, different words: the second "two" must not stand in for "three".
  deepStrictEqual(alignWords(['one', 'two', 'three'], ['One', 'two', 'two'].map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.3 })), 1),
    [{ text: 'one', t: 0, end: 0.3 }, { text: 'two', t: 0.3, end: 0.6 }, { text: 'three', t: 0.6, end: 1 }]);
  deepStrictEqual(alignWords(['a', 'b', 'c'], [{ text: 'a', start: 0, end: 1 }, { text: 'c', start: 2, end: 3 }], 3),
    [{ text: 'a', t: 0, end: 1 }, { text: 'b', t: 1, end: 2 }, { text: 'c', t: 2, end: 3 }]);
  // Speech at 0-1 s and 2-3 s, breath bursts at 1.2-1.8 s; timestamps end early and start late.
  const pulses = (t: number, from: number, to: number) => t >= from && t < to && (t - from) % 0.08 < 0.03;
  function fixture(seconds: number, level: (t: number) => number): Buffer<ArrayBuffer> {
    const take = wav(Buffer.alloc(seconds * 88200));
    for (let n = 0; n < seconds * 44100; n++) take.writeInt16LE(Math.round(level(n / 44100) * Math.sin(2 * Math.PI * 220 * n / 44100)), 44 + 2 * n);
    return take;
  }
  function cleaned(take: Buffer, words: TakeWord[], kept: [number, number][], silent: [number, number][]): void {
    const before = Buffer.from(take);
    quietGaps(take, words);
    for (const [from, to] of kept) for (let n = Math.round(from * 44100); n < to * 44100; n++) equal(take.readInt16LE(44 + 2 * n), before.readInt16LE(44 + 2 * n), `kept at ${n / 44100}`);
    for (const [from, to] of silent) for (let n = Math.round(from * 44100); n < to * 44100; n++) equal(take.readInt16LE(44 + 2 * n), 0, `silent at ${n / 44100}`);
  }
  cleaned(fixture(3, t => t < 1 || t >= 2 ? 10000 : pulses(t, 1.2, 1.8) ? 8000 : 0),
    [{ text: 'a', t: 0, end: 0.9 }, { text: 'b', t: 2.15, end: 3 }], [[0, 1], [2, 3]], [[1.2, 1.8]]);
  // An isolated onset (2.20-2.25 s) before a timestamp 0.25 s late: the old backward scan erased it.
  cleaned(fixture(3, t => t < 1 || t >= 2.4 ? 10000 : t >= 2.2 && t < 2.25 ? 6000 : pulses(t, 1.4, 1.9) ? 8000 : 0),
    [{ text: 'a', t: 0, end: 1 }, { text: 'b', t: 2.45, end: 3 }], [[0, 1], [2.2, 3]], [[1.4, 1.9]]);
  // A soft tail (1.10-1.18 s) after a quiet dip, past an early end timestamp: the old forward scan erased it.
  cleaned(fixture(3, t => t < 1 || t >= 2.5 ? 10000 : t >= 1.1 && t < 1.18 ? 2000 : pulses(t, 1.5, 2) ? 8000 : 0),
    [{ text: 'a', t: 0, end: 0.9 }, { text: 'b', t: 2.5, end: 3 }], [[0, 1.18], [2.5, 3]], [[1.5, 2]]);

  // SSE: latest snapshot per chunk_seq wins, chunk offsets apply, and a stream cut short is rejected.
  const sse = (...events: object[]) => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')).body!;
  const pcm = (seconds: number) => Buffer.alloc(Math.round(seconds * 88200)).toString('base64');
  const chunk = (seq: number, offset: number, seconds: number, audioDuration: number, segments: Segment[]) =>
    ({ audio_base64: pcm(seconds), content: '', chunk_seq: seq, chunk_audio_offset_sec: offset, alignment: { audio_duration: audioDuration, segments } });
  const stream = await readStream(sse(
    chunk(0, 0, 0.3, 0.3, [{ text: 'Hel', start: 0, end: 0.3 }]),
    chunk(0, 0, 0.2, 0.5, [{ text: 'Hello', start: 0, end: 0.4 }]),
    chunk(1, 0.5, 0.5, 0.5, [{ text: 'world.', start: 0, end: 0.45 }]),
  ));
  deepStrictEqual(stream.segments, [{ text: 'Hello', start: 0, end: 0.4 }, { text: 'world.', start: 0.5, end: 0.95 }]);
  equal(stream.duration, 1);
  await rejects(readStream(sse(chunk(0, 0, 0.5, 1, [{ text: 'Hello', start: 0, end: 0.4 }]))), /ended early/);
  // 0.8 s of PCM for 1.0 s reported, as one big event or as 0.1 s events; 0.96 s in 0.12 s events passes (40 ms short).
  await rejects(readStream(sse(chunk(0, 0, 0.8, 1, [{ text: 'Hello', start: 0, end: 0.4 }]))), /ended early/);
  const split = (seconds: number, count: number) => sse(chunk(0, 0, 0, 1, [{ text: 'Hello', start: 0, end: 0.4 }]),
    ...Array.from({ length: count }, () => ({ audio_base64: pcm(seconds / count) })));
  await rejects(readStream(split(0.8, 8)), /ended early/);
  equal((await readStream(split(0.96, 8))).duration, 0.96);
  throws(() => alignWords(['hello', 'big', 'world'], [{ text: 'Hello', start: 0, end: 0.4 }], 0.5), /ended early/);
  // Review probe: 0.8 s of PCM, 0.8 s reported, a word timed 0.85-1.0 s. Segment ends count toward coverage.
  await rejects(readStream(sse(chunk(0, 0, 0.8, 0.8, [{ text: 'Hello', start: 0, end: 0.4 }, { text: 'world.', start: 0.85, end: 1 }]))), /ended early/);
  // Within the slack, a word that starts after the audio ends is still not in the take.
  const tail = await readStream(sse(chunk(0, 0, 0.8, 0.8, [{ text: 'Hello', start: 0, end: 0.4 }, { text: 'world.', start: 0.82, end: 0.86 }])));
  throws(() => alignWords(['hello', 'world'], tail.segments, tail.duration), /ended early/);
  // Review probe: Fish timestamps lost one "the" of "the the"; both occurrences are marked ambiguous.
  const repeat = alignWords(['keep', 'the', 'the', 'values'], ['keep', 'the', 'values'].map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.3 })), 1);
  deepStrictEqual(repeat.map(word => word.ambiguous), [undefined, true, true, undefined]);
  equal(alignWords(['the', 'the'], [{ text: 'the the', start: 0, end: 0.6 }], 1).some(word => word.ambiguous), false);

  // voiceChapters against fixture Fish responses: no network, no key file.
  process.env.FISH_API_KEY = 'fixture';
  let heard = ['one', 'two', 'three'], requests = 0;
  globalThis.fetch = (async (url: string | URL) => {
    requests++;
    if (String(url).endsWith('/v1/asr')) return Response.json({ segments: heard.map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.3 })) });
    return new Response(sse(chunk(0, 0, 1, 1, ['One', 'two,', 'three.'].map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.3 })))));
  }) as typeof fetch;
  const work = await mkdtemp(join(tmpdir(), 'kinesis-tts-'));
  const storyboard = (narration: string) => ({ tone: '', chapters: [{ id: 'c1', title: 'C', narration, text: narration }] }) as unknown as Storyboard;
  const quiet = () => {};
  const readTake = async () => JSON.parse(await readFile(join(work, 'audio/c1.json'), 'utf8')) as Take;
  // Failure diagnostics replace symlinks planted at their names instead of writing through them.
  const victim = `${work}.victim`;
  await writeFile(victim, 'victim');
  // Windows without Developer Mode refuses file symlinks (EPERM): plant nothing, and the checks below pass trivially.
  let linked = true;
  const plant = async (...names: string[]) => {
    for (const name of names) {
      if (!linked) return;
      try { await symlink(victim, join(work, 'audio/failed', name)); } catch (e) {
        if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
        linked = false;
        console.log('skipping symlink checks: enable Windows Developer Mode to run them');
      }
    }
  };
  const replaced = async (...names: string[]) => {
    equal(await readFile(victim, 'utf8'), 'victim');
    for (const name of names) equal((await lstat(join(work, 'audio/failed', name))).isFile(), true, name);
  };
  await mkdir(join(work, 'audio/failed'), { recursive: true });
  await plant('c1.wav', 'c1.json');
  // A take whose check fails twice is never cached: it goes to audio/failed/ and the run throws.
  heard = ['one', 'three'];
  await rejects(voiceChapters(work, storyboard('One {c} two, three.'), {}, quiet), /Voice check failed after a retry: c1/);
  deepStrictEqual((await readdir(join(work, 'audio'))).sort(), ['failed']);
  deepStrictEqual((await readdir(join(work, 'audio/failed'))).sort(), ['c1.json', 'c1.wav']);
  await replaced('c1.wav', 'c1.json');
  // A passing take is committed with its source, display tokens and ASR words; the failed copy goes.
  heard = ['one', 'two', 'three'];
  await voiceChapters(work, storyboard('One {c} two, three.'), {}, quiet);
  deepStrictEqual((await readdir(join(work, 'audio'))).sort(), ['c1.hash', 'c1.json', 'c1.wav', 'failed']);
  deepStrictEqual(await readdir(join(work, 'audio/failed')), []);
  let take = await readTake();
  equal(take.source, fishTextHash('One {c} two, three.', ''));
  deepStrictEqual(take.words.map(word => word.display), ['One', 'two,', 'three.']);
  deepStrictEqual(take.asr?.map(word => word.text), heard);
  deepStrictEqual({ ...take.cues }, { c: 0.3 });
  // Moving the cue reuses the take and rechecks the cue from the stored ASR, with no request.
  requests = 0;
  await voiceChapters(work, storyboard('One two, {c} three.'), {}, quiet);
  take = await readTake();
  equal(requests, 0);
  deepStrictEqual({ ...take.cues }, { c: 0.6 });
  equal(take.check?.ok, true);
  equal(fishTextHash('One two, {c} three.', ''), take.source);
  equal(isSilent('[warm] {pause}'), true);
  // A take cached before the ambiguous-repeat flag (version quiet-gaps-2) misses the cache and is re-voiced.
  const legacy = sha1([toFishText('One two, {c} three.', '').text, 'quiet-gaps-2']);
  await writeFile(join(work, 'audio/c1.hash'), sha1([DEFAULT_MODEL, DEFAULT_VOICE, legacy]) + '\n');
  await writeFile(join(work, 'audio/c1.json'), takeJson({ ...take, source: legacy }));
  requests = 0;
  await voiceChapters(work, storyboard('One two, {c} three.'), {}, quiet);
  equal(requests > 0, true, 'legacy take was reused');
  take = await readTake();
  equal(take.source, fishTextHash('One two, {c} three.', ''));
  // A cached take that now fails its cue check, with a re-voice that fails too, leaves audio/ for audio/failed/.
  await writeFile(join(work, 'audio/c1.json'), takeJson({ ...take, asr: take.asr!.slice(0, 2) }));
  await plant('c1.previous.json');
  heard = ['one', 'two'];
  await rejects(voiceChapters(work, storyboard('One two, {c} three.'), {}, quiet), /Voice check failed after a retry: c1/);
  deepStrictEqual((await readdir(join(work, 'audio'))).sort(), ['failed']);
  deepStrictEqual((await readdir(join(work, 'audio/failed'))).sort(), ['c1.json', 'c1.previous.json', 'c1.previous.wav', 'c1.wav']);
  await replaced('c1.previous.json');
  // Same stale cached take, but the re-voice throws: the take still leaves audio/ and becomes the failed-voice marker.
  heard = ['one', 'two', 'three'];
  await voiceChapters(work, storyboard('One two, {c} three.'), {}, quiet);
  await writeFile(join(work, 'audio/c1.json'), takeJson({ ...(await readTake()), asr: heard.slice(0, 2).map((text, i) => ({ text, t: i * 0.3, end: i * 0.3 + 0.3 })) }));
  const fixtureFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('', { status: 500 })) as unknown as typeof fetch;
  await rejects(voiceChapters(work, storyboard('One two, {c} three.'), {}, quiet), /HTTP 500/);
  globalThis.fetch = fixtureFetch;
  // --no-check still never caches a take whose timestamps run past its audio.
  globalThis.fetch = (async () => new Response(sse(chunk(0, 0, 0.8, 0.8, [{ text: 'One', start: 0, end: 0.4 }, { text: 'two.', start: 0.85, end: 1 }])))) as unknown as typeof fetch;
  await rejects(voiceChapters(work, storyboard('One two.'), { check: false }, quiet), /ended early/);
  globalThis.fetch = fixtureFetch;
  deepStrictEqual((await readdir(join(work, 'audio'))).sort(), ['failed']);
  deepStrictEqual((await readdir(join(work, 'audio/failed'))).sort(), ['c1.json', 'c1.wav']);
  equal((JSON.parse(await readFile(join(work, 'audio/failed/c1.json'), 'utf8')) as Take).check?.ok, false);
  // A stale cached take (2 s) is re-voiced (1 s), but the new json cannot install after the new wav landed: no hash is
  // left, the new take stays whole in audio/, and audio/failed/ holds the stale json alone, never beside the new audio.
  await voiceChapters(work, storyboard('One two, {c} three.'), {}, quiet);
  await writeFile(join(work, 'audio/c1.wav'), wav(Buffer.alloc(2 * 88200)));
  await writeFile(join(work, 'audio/c1.json'), takeJson({ ...(await readTake()), speech: 2, asr: heard.slice(0, 2).map((text, i) => ({ text, t: i * 0.3, end: i * 0.3 + 0.3 })) }));
  takeMove = async (src, dst) => {
    if (dst === join(work, 'audio/c1.json')) throw Object.assign(new Error('locked'), { code: 'EPERM' });
    await renameOver(src, dst);
  };
  await rejects(voiceChapters(work, storyboard('One two, {c} three.'), {}, quiet), /could not install .*previous\.json, without audio/);
  takeMove = renameOver;
  deepStrictEqual((await readdir(join(work, 'audio'))).filter(name => !name.endsWith('.old')).sort(), ['c1.json', 'c1.wav', 'failed']);
  const newSeconds = ((await readFile(join(work, 'audio/c1.wav'))).length - 44) / 88200;
  equal(newSeconds, 1);
  equal((await readTake()).speech, newSeconds);
  deepStrictEqual(await readdir(join(work, 'audio/failed')), ['c1.previous.json']);
  equal((JSON.parse(await readFile(join(work, 'audio/failed/c1.previous.json'), 'utf8')) as Take).speech, 2);
  // A wav that cannot be replaced (or an old json that cannot move aside) leaves the old take whole, with no backups
  // or temps; a normal commit then replaces all three.
  const commits = join(work, 'commit'), at = join(commits, 'c');
  await mkdir(commits);
  const files = async () => Object.fromEntries(await Promise.all((await readdir(commits)).sort().map(async name => [name, await readFile(join(commits, name), 'utf8')])));
  await commitTake(at, Buffer.from('old wav'), take, 'old');
  const before = await files();
  deepStrictEqual(Object.keys(before), ['c.hash', 'c.json', 'c.wav']);
  const fresh = { ...take, source: 'new' };
  for (const lockedDst of [`${at}.wav`, '.json.old']) {
    await rejects(commitTake(at, Buffer.from('new wav'), fresh, 'new', async (src, dst) => {
      if (dst.endsWith(lockedDst)) throw Object.assign(new Error('locked'), { code: 'EPERM' });
      await renameOver(src, dst);
    }), /locked/);
    deepStrictEqual(await files(), before, lockedDst);
  }
  // The wav and then the json restore fail: no hash is left (a cache miss), both backups are kept with the old bytes and
  // named in the error, and renaming them back as the error says restores the old take.
  let message = '';
  await commitTake(at, Buffer.from('new wav'), fresh, 'new', async (src, dst) => {
    if (dst === `${at}.wav` || dst === `${at}.json`) throw Object.assign(new Error('locked'), { code: 'EPERM' });
    await renameOver(src, dst);
  }).catch((error: Error) => { message = error.message; });
  const left = await files(), backup = (ext: string) => Object.keys(left).find(name => name.endsWith(`.tmp.${ext}.old`))!;
  deepStrictEqual(Object.keys(left).filter(name => !name.endsWith('.old')), ['c.wav']);
  equal(left[backup('json')], before['c.json']);
  equal(left[backup('hash')], before['c.hash']);
  for (const ext of ['json', 'hash']) {
    equal(message.includes(join(commits, backup(ext))), true, message);
    await renameOver(join(commits, backup(ext)), `${at}.${ext}`);
  }
  equal(message.includes('locked'), true, message);
  deepStrictEqual(await files(), before);
  // The wav lands but the json cannot: no hash is left (render refuses the pair) and both old backups are kept and named.
  message = '';
  await commitTake(at, Buffer.from('new wav'), fresh, 'new', async (src, dst) => {
    if (dst === `${at}.json`) throw Object.assign(new Error('locked'), { code: 'EPERM' });
    await renameOver(src, dst);
  }).catch((error: Error) => { message = error.message; });
  const half = await files();
  deepStrictEqual(Object.keys(half).filter(name => !name.endsWith('.old')), ['c.wav']);
  equal(half['c.wav'], 'new wav');
  for (const ext of ['json', 'hash']) {
    const name = Object.keys(half).find(name => name.endsWith(`.tmp.${ext}.old`))!;
    equal(half[name], before[`c.${ext}`]);
    equal(message.includes(join(commits, name)), true, message);
    await rm(join(commits, name));
  }
  await commitTake(at, Buffer.from('new wav'), fresh, 'new');
  deepStrictEqual(await files(), { 'c.hash': 'new\n', 'c.json': takeJson(fresh), 'c.wav': 'new wav' });
  await rm(work, { recursive: true });
  await rm(victim);
  console.log('tts.ts ok');
}
