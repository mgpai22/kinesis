import { deepStrictEqual, equal, notEqual, rejects, throws } from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { constants, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { copyFile, link, lstat, mkdir, mkdtemp, open, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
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

// The hash a take pointer holds. Render uses a take only while its pointer hash matches its json and the narration.
export const takeHash = (model: string, voice: string, source: string) => sha1([model, voice, source]);

// A cue lands on the start of word `index`, or on the end of the last word.
function cueTimes(cueAt: Record<string, number>, words: readonly TakeWord[]): Record<string, number> {
  const cues: Record<string, number> = Object.create(null);
  for (const [name, index] of Object.entries(cueAt)) cues[name] = words[index]?.t ?? words.at(-1)?.end ?? 0;
  return cues;
}

const takeJson = (take: Take) => JSON.stringify(take, null, 2) + '\n';

// Takes in work/audio/. Every take is written once into its own generation folder, <id>/<gen>/ (take.wav and
// take.json), and never changed; once replaced it gains <gen>/retired. The pointer <id>.take ({gen, hash}) names the
// live generation; renaming a new pointer over it is the only commit, so a reader that resolved a pointer keeps a
// whole take. A failed take is its own generation in <id>/failed/<gen>/, and <id>.failed names the latest; render
// refuses a chapter whose failed pointer is newer than its take pointer. Generation names sort by creation time.
// Writers hold <id>.lock, a folder.
interface Pointer { gen: string; hash: string }
const GEN = /^\d{13}-[0-9a-f]{8}$/;
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT';

function readPointer(file: string): Pointer | undefined {
  let p: Partial<Pointer> | null;
  try { p = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if (missing(e) || e instanceof SyntaxError) return; throw e; }
  return typeof p?.gen === 'string' && GEN.test(p.gen) && typeof p.hash === 'string' ? p as Pointer : undefined;
}

export interface LiveTake { take: Take; wav: string; gen: string; hash: string }
let fault = (_step: string) => {};   // the self-check throws from, or acts at, chosen steps

// Chapter `id` as render sees it. live: the take its pointer names, when pointer, json and wav agree with each other and
// with `source`. failed: the failed take's json, when the last voice check failed after the live take was committed.
// present: some take file exists, committed or not.
export function readTake(audio: string, id: string, source: string): { live?: LiveTake; failed?: string; present: boolean } {
  // .failed first: a commit between the two reads then yields a take newer than that failure, never an old take
  // whose failure was removed in between.
  const bad = readPointer(join(audio, `${id}.failed`));
  fault('between pointers');
  const ref = readPointer(join(audio, `${id}.take`));
  const present = [`${id}.take`, `${id}.failed`, id, `${id}.json`, `${id}.wav`].some(name => existsSync(join(audio, name)));
  const failed = bad && (!ref || bad.gen > ref.gen) ? join(audio, id, 'failed', bad.gen, 'take.json') : undefined;
  if (!ref) return { failed, present };
  const dir = join(audio, id, ref.gen), wav = join(dir, 'take.wav');
  let take: Take | null;
  try { take = JSON.parse(readFileSync(join(dir, 'take.json'), 'utf8')); } catch (e) { if (missing(e) || e instanceof SyntaxError) return { failed, present }; throw e; }
  if (take?.source !== source || ref.hash !== takeHash(take.model, take.voice, source) || !existsSync(wav)) return { failed, present };
  return { live: { take, wav, gen: ref.gen, hash: ref.hash }, failed, present };
}

const notFolder = (p: string) => new Error(`${p} is not a folder (a symlink?); remove it and rerun tts`);

// Cleanup: an error is logged, never thrown, so it cannot hide the error or result that led here.
async function tidy(log: (...a: unknown[]) => void, what: string, fn: () => Promise<unknown>): Promise<void> {
  try { fault(`tidy ${what}`); await fn(); } catch (e) { log(`could not ${what}: ${e instanceof Error ? e.message : e}`); }
}

async function writeSynced(file: string, data: string | Uint8Array): Promise<void> {
  const handle = await open(file, 'wx');
  try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
}

// Write a unique temp beside dst and rename it over dst, so a symlink planted at dst is replaced, not followed.
async function putFile(dst: string, data: string | Uint8Array): Promise<void> {
  const temp = `${dst}.${randomUUID()}.tmp`;
  try {
    await writeSynced(temp, data);
    await renameOver(temp, dst);
  } finally { await rm(temp, { force: true }); }
}

// One process at a time per chapter: mkdir is atomic, so the folder is the lock. The holder refreshes its time, so
// only a lock left by a dead process goes stale; that one is reported, never taken over.
const LOCK_STALE_MS = 10 * 60_000;
async function locked<T>(lock: string, log: (...a: unknown[]) => void, fn: () => Promise<T>): Promise<T> {
  for (let waited = false; ; waited = true) {
    try { await mkdir(lock); break; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    let age = 0;
    try {
      const s = await lstat(lock);
      if (!s.isDirectory()) throw notFolder(lock);
      age = Date.now() - s.mtimeMs;
    } catch (e) { if (missing(e)) continue; throw e; }
    if (age > LOCK_STALE_MS) throw new Error(`Another tts run has held ${lock} for over 10 minutes; if none is running, remove that folder and rerun tts.`);
    if (!waited) log(`waiting for another tts run to release ${lock} (if none is running, remove that folder)`);
    await Bun.sleep(250);
  }
  const beat = setInterval(() => { const now = new Date(); utimes(lock, now, now).catch(() => {}); }, 60_000);
  try { return await fn(); } finally {
    clearInterval(beat);
    await tidy(log, `remove lock ${lock}`, () => rm(lock, { recursive: true, force: true }));
  }
}

// Write a new generation of chapter `id` (audio: wav bytes, or a committed wav to link) and point <id>.<kind> at it.
// Before the pointer swap nothing visible changes and the partial generation is removed. After it, old generations go:
// every failed take but the newest 3, and a take only on proof it has been out of use for over an hour. Each take that
// is not live and has no <gen>/retired gets one with the current time (the take just replaced, or one a crashed
// commit left behind), and a take goes once that time is over an hour old, so a stitch that resolved an older pointer
// keeps its files that long. A record that cannot be read or written keeps the take. A passing take also removes
// <id>.failed.
const KEEP_MS = 60 * 60_000;
async function expired(dir: string, log: (...a: unknown[]) => void): Promise<boolean> {
  const record = join(dir, 'retired');
  let since: number;
  try { since = Date.parse((await readFile(record, 'utf8')).trim()); } catch (e) {
    if (missing(e)) await tidy(log, `record retirement of ${dir}`, () => putFile(record, new Date(Date.now()).toISOString() + '\n'));
    return false;
  }
  return Date.now() - since > KEEP_MS;   // NaN (an unreadable record) keeps it
}
async function commit(audio: string, id: string, kind: 'take' | 'failed', data: Buffer | string, take: Take, hash: string, log: (...a: unknown[]) => void): Promise<void> {
  const parent = kind === 'take' ? join(audio, id) : join(audio, id, 'failed'), pointer = join(audio, `${id}.${kind}`);
  // Names sort by creation time (zero-padded milliseconds, then random hex), and a new name always sorts after both
  // pointers, so a failure and a take written in the same millisecond still compare in the order they happened.
  const ms = Math.max(Date.now(), ...['take', 'failed'].map(k => Number(readPointer(join(audio, `${id}.${k}`))?.gen.slice(0, 13) ?? -1) + 1));
  const gen = `${String(ms).padStart(13, '0')}-${randomUUID().slice(0, 8)}`, dir = join(parent, gen), wav = join(dir, 'take.wav');
  let made = false, swapped = false;
  try {
    // A plain mkdir never follows a symlink planted at its own path, and lstat refuses one, so nothing is written
    // outside audio/. The generation itself is new.
    for (const folder of new Set([audio, join(audio, id), parent])) {
      await mkdir(folder).catch(e => { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; });
      if (!(await lstat(folder)).isDirectory()) throw notFolder(folder);
    }
    fault('gen');
    await mkdir(dir);
    made = true;
    fault('wav');
    if (typeof data === 'string') await link(data, wav).catch(() => copyFile(data, wav, constants.COPYFILE_EXCL));
    else await writeSynced(wav, data);
    fault('json');
    await writeSynced(join(dir, 'take.json'), takeJson(take));
    fault('pointer');
    await putFile(pointer, JSON.stringify({ gen, hash }) + '\n');
    swapped = true;
  } finally {
    if (made && !swapped) await tidy(log, `remove partial take ${dir}`, () => rm(dir, { recursive: true, force: true }));
  }
  if (kind === 'take') await tidy(log, `remove ${id}.failed`, () => rm(join(audio, `${id}.failed`), { force: true }));
  let gens: string[] = [];
  await tidy(log, `list ${parent}`, async () => {
    // Only real folders: a link or junction with a generation name is skipped, never stamped, followed or removed.
    for (const entry of await readdir(parent, { withFileTypes: true })) {
      if (!GEN.test(entry.name)) continue;
      const s = entry.isDirectory() && !entry.isSymbolicLink() ? await lstat(join(parent, entry.name)) : undefined;
      if (s?.isDirectory() && !s.isSymbolicLink()) gens.push(entry.name);
      else log(`skipped ${join(parent, entry.name)}: not a folder (a symlink?)`);
    }
    gens.sort();
  });
  for (const [i, name] of gens.entries()) {
    const old = kind === 'failed' ? i < gens.length - 3 : name !== gen && await expired(join(parent, name), log);
    if (old) await tidy(log, `remove old take ${join(parent, name)}`, () => rm(join(parent, name), { recursive: true, force: true }));
  }
}

// Takes made before generations: audio/<id>.wav, .json and .hash. A committed one (hash matches its json) becomes the
// live generation, then the flat files go; anything else is left alone and ignored.
async function migrate(audio: string, id: string, log: (...a: unknown[]) => void): Promise<boolean> {
  const flat = join(audio, id);
  let take: Take, hash: string;
  try {
    hash = (await readFile(`${flat}.hash`, 'utf8')).trim();
    take = JSON.parse(await readFile(`${flat}.json`, 'utf8'));
  } catch (e) { if (missing(e) || e instanceof SyntaxError) return false; throw e; }
  if (hash !== takeHash(take?.model, take?.voice, take?.source) || !existsSync(`${flat}.wav`)) return false;
  await commit(audio, id, 'take', `${flat}.wav`, take, hash, log);
  for (const ext of ['hash', 'json', 'wav']) await tidy(log, `remove ${flat}.${ext}`, () => rm(`${flat}.${ext}`, { force: true }));
  return true;
}

export async function voiceChapters(work: string, sb: Storyboard, opts: { force?: boolean; model?: string; voice?: string; check?: boolean }, log: (...a: unknown[]) => void): Promise<void> {
  const errors = lintNarration(sb);
  if (errors.length) throw new Error(errors.join('\n'));
  const directory = join(work, 'audio');
  await mkdir(directory, { recursive: true });
  if (!(await lstat(directory)).isDirectory()) throw notFolder(directory);   // before any lock is made in it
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
    const id = chapter.id;
    if (isSilent(chapter.text)) { log(id, '(no narration)'); return; }
    const prepared = toFishText(chapter.text, tone);
    const source = fishTextHash(chapter.text, tone);
    // Moving a {cue} keeps the take: cue times and the cue check are recomputed from stored words and ASR.
    const hash = takeHash(model, voice, source);
    const cueRefs = (cues: Record<string, number>) => Object.fromEntries(Object.entries(prepared.cueAt).map(([name, index]) => [name, { index, t: cues[name]! }]));
    if (!existsSync(join(directory, `${id}.take`)) && await migrate(directory, id, log)) log(id, `(moved the take into audio/${id}/)`);
    const state = readTake(directory, id, source);
    const cached = !opts.force && state.live?.hash === hash ? state.live : undefined;
    if (cached) {
      const { take } = cached, cues = cueTimes(prepared.cueAt, take.words);
      const updated: Take = { ...take, cues };
      if (checking) {
        updated.asr ??= await transcribe(await readFile(cached.wav), apiKey());
        updated.check = { ...assess(take.words, updated.asr, cueRefs(cues)), retried: take.check?.retried ?? false };
      } else if (JSON.stringify(cues) !== JSON.stringify(take.cues)) delete updated.check;
      if (!checking || updated.check!.ok) {
        // A newer failed take makes render refuse this one, so a pass commits it again, after the failure.
        const changed = takeJson(updated) !== takeJson(take) || !!state.failed;
        if (changed) await commit(directory, id, 'take', cached.wav, updated, hash, log);
        log(id, changed ? '(cached take, cues or check updated)' : '(cached)');
        return;
      }
      // Render refuses the cached take from here on, even if the re-voice below throws.
      await commit(directory, id, 'failed', cached.wav, updated, hash, log);
      log(id, '(cached take fails the voice check; re-voicing)');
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
    let selected = await makeTake();
    if (selected.take.check && !selected.take.check.ok) {
      selected = await makeTake();
      selected.take.check!.retried = true;
    }
    const check = selected.take.check;
    const summary = [`${selected.take.speech.toFixed(2)}s`, check ? `wer ${check.wer.toFixed(3)} drift ${check.cueDrift.toFixed(2)}s${check.retried ? ' (re-voiced)' : ''}` : ''];
    if (check && !check.ok) {
      // Kept only so the failure can be heard and read; render refuses the chapter until a take passes.
      await commit(directory, id, 'failed', selected.audio, selected.take, hash, log);
      failed.push(id);
      log(id, ...summary, `(voice check failed${check.missingCues.length ? `, missing cues ${check.missingCues.join(' ')}` : ''}; take in audio/${id}/failed/)`);
      return;
    }
    await commit(directory, id, 'take', selected.audio, selected.take, hash, log);
    log(id, ...summary);
  }
  await Promise.all(Array.from({ length: Math.min(4, jobs, sb.chapters.length) }, async () => {
    while (next < sb.chapters.length) {
      const chapter = sb.chapters[next++];
      if (chapter) await locked(join(directory, `${chapter.id}.lock`), log, () => chapterVoice(chapter));
    }
  }));
  if (failed.length) {
    throw new Error(`Voice check failed after a retry: ${failed.join(', ')}. Each failed take is in audio/<id>/failed/ for diagnosis and is not used; fix the narration and rerun tts, or pass --no-check.`);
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
  const work = await mkdtemp(join(tmpdir(), 'kinesis-tts-')), audio = join(work, 'audio');
  const storyboard = (narration: string) => ({ tone: '', chapters: [{ id: 'c1', title: 'C', narration, text: narration }] }) as unknown as Storyboard;
  let lines: string[] = [];
  const quiet = (...a: unknown[]) => { lines.push(a.join(' ')); };
  // Same words, so the same source and take; only the cue moves.
  const narration = 'One {c} two, three.', moved = 'One two, {c} three.';
  const state = (text = narration) => readTake(audio, 'c1', fishTextHash(text, ''));
  const liveTake = (text = narration) => { const { live } = state(text); if (!live) throw new Error('no live take'); return live; };
  const gens = async (sub = '') => (await readdir(join(audio, 'c1', sub)).catch(() => [] as string[])).filter(name => GEN.test(name)).sort();
  // Pointers replace symlinks planted at their names instead of writing through them.
  const victim = `${work}.victim`;
  await writeFile(victim, 'victim');
  await mkdir(audio);
  for (const name of ['c1.take', 'c1.failed']) {
    try { await symlink(victim, join(audio, name)); } catch (e) {
      // Windows without Developer Mode refuses file symlinks (EPERM): plant nothing, and the checks below pass trivially.
      if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
      console.log('skipping symlink checks: enable Windows Developer Mode to run them');
      break;
    }
  }
  // A take whose check fails twice is never used: it becomes a failed generation and the run throws.
  heard = ['one', 'three'];
  await rejects(voiceChapters(work, storyboard(narration), {}, quiet), /Voice check failed after a retry: c1/);
  equal(state().live, undefined);
  equal((JSON.parse(await readFile(state().failed!, 'utf8')) as Take).check?.ok, false);
  equal((await gens('failed')).length, 1);
  // A passing take is committed with its source, display tokens and ASR words; it replaces the failed pointer.
  heard = ['one', 'two', 'three'];
  await voiceChapters(work, storyboard(narration), {}, quiet);
  equal(await readFile(victim, 'utf8'), 'victim');
  equal((await lstat(join(audio, 'c1.take'))).isFile(), true);
  deepStrictEqual((await readdir(audio)).sort(), ['c1', 'c1.take']);
  let take = liveTake().take;
  equal(state().failed, undefined);
  equal(take.source, fishTextHash(narration, ''));
  deepStrictEqual(take.words.map(word => word.display), ['One', 'two,', 'three.']);
  deepStrictEqual(take.asr?.map(word => word.text), heard);
  deepStrictEqual({ ...take.cues }, { c: 0.3 });
  // Moving the cue reuses the take and rechecks the cue from the stored ASR, with no request, as a new generation.
  requests = 0;
  const first = liveTake();
  await voiceChapters(work, storyboard(moved), {}, quiet);
  equal(requests, 0);
  take = liveTake(moved).take;
  notEqual(liveTake(moved).gen, first.gen);
  deepStrictEqual({ ...take.cues }, { c: 0.6 });
  equal(take.check?.ok, true);
  deepStrictEqual(await readFile(liveTake(moved).wav), await readFile(first.wav));
  equal(isSilent('[warm] {pause}'), true);
  // A take cached before the ambiguous-repeat flag (version quiet-gaps-2) misses the cache and is re-voiced.
  const legacy = sha1([toFishText(moved, '').text, 'quiet-gaps-2']);
  await commit(audio, 'c1', 'take', liveTake(moved).wav, { ...take, source: legacy }, sha1([DEFAULT_MODEL, DEFAULT_VOICE, legacy]), quiet);
  equal(state(moved).live, undefined);
  requests = 0;
  await voiceChapters(work, storyboard(moved), {}, quiet);
  equal(requests > 0, true, 'legacy take was reused');
  take = liveTake(moved).take;
  // A cached take that now fails its cue check, with a re-voice that fails too: render refuses the chapter, and the
  // stale take's generation stays whole behind the newer failed pointer.
  const stale = { ...take, asr: take.asr!.slice(0, 2) };
  await commit(audio, 'c1', 'take', liveTake(moved).wav, stale, liveTake(moved).hash, quiet);
  const staleGen = liveTake(moved).gen;
  heard = ['one', 'two'];
  await rejects(voiceChapters(work, storyboard(moved), {}, quiet), /Voice check failed after a retry: c1/);
  equal(liveTake(moved).gen, staleGen);
  equal(state(moved).failed !== undefined, true);
  equal((await gens('failed')).length, 3);   // the first failure, the failed recheck, the failed re-voice
  // Same stale take, but the re-voice throws: the failed recheck alone still makes render refuse.
  heard = ['one', 'two', 'three'];
  await voiceChapters(work, storyboard(moved), {}, quiet);
  equal(state(moved).failed, undefined);
  await commit(audio, 'c1', 'take', liveTake(moved).wav, { ...liveTake(moved).take, asr: stale.asr }, liveTake(moved).hash, quiet);
  const fixtureFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('', { status: 500 })) as unknown as typeof fetch;
  await rejects(voiceChapters(work, storyboard(moved), {}, quiet), /HTTP 500/);
  globalThis.fetch = fixtureFetch;
  equal((JSON.parse(await readFile(state(moved).failed!, 'utf8')) as Take).check?.ok, false);
  // --no-check still never commits a take whose timestamps run past its audio.
  const before = liveTake(moved).gen;
  globalThis.fetch = (async () => new Response(sse(chunk(0, 0, 0.8, 0.8, [{ text: 'One', start: 0, end: 0.4 }, { text: 'two.', start: 0.85, end: 1 }])))) as unknown as typeof fetch;
  await rejects(voiceChapters(work, storyboard('One two.'), { check: false }, quiet), /ended early/);
  globalThis.fetch = fixtureFetch;
  equal(liveTake(moved).gen, before);

  // A failure at any step before the pointer swap leaves the old take live and whole: same generation, same bytes, no
  // partial generation left behind.
  await voiceChapters(work, storyboard(narration), { force: true }, quiet);
  const good = liveTake(), goodWav = await readFile(good.wav), goodGens = await gens();
  for (const step of ['gen', 'wav', 'json', 'pointer']) {
    fault = s => { if (s === step) throw new Error(`fault at ${s}`); };
    await rejects(voiceChapters(work, storyboard(narration), { force: true }, quiet), new RegExp(`fault at ${step}`));
    fault = () => {};
    deepStrictEqual(liveTake(), good, step);
    deepStrictEqual(await readFile(good.wav), goodWav, step);
    deepStrictEqual(await gens(), goodGens, step);
  }
  // A cleanup failure on top of it is logged and never replaces the error; the orphan goes with old takes an hour
  // later (below).
  lines = [];
  fault = s => { if (s === 'pointer' || s.startsWith('tidy remove partial')) throw new Error(`fault at ${s}`); };
  await rejects(voiceChapters(work, storyboard(narration), { force: true }, quiet), /fault at pointer/);
  fault = () => {};
  equal(lines.some(line => line.startsWith('could not remove partial take')), true, lines.join('\n'));
  deepStrictEqual(liveTake(), good);
  equal((await gens()).length, goodGens.length + 1);
  await voiceChapters(work, storyboard(narration), { force: true }, quiet);
  equal((await gens()).length, goodGens.length + 2);

  // Two forced writers on one chapter, then a cached recheck (cue moved) racing --force: the lock runs them one after
  // the other, both succeed, and the pointer names one whole generation.
  for (const cachedFirst of [false, true]) {
    if (cachedFirst) await voiceChapters(work, storyboard(moved), {}, quiet);
    lines = [];
    await Promise.all([voiceChapters(work, storyboard(narration), { force: !cachedFirst }, quiet), voiceChapters(work, storyboard(moved), { force: true }, quiet)]);
    equal(lines.some(line => line.startsWith('waiting for another tts run')), true, lines.join('\n'));
    const now = liveTake();
    equal([0.3, 0.6].includes(now.take.cues.c!), true);
    equal((await readFile(now.wav)).length > 44, true);
    equal(existsSync(join(audio, 'c1.lock')), false);
  }

  // A stitch that resolved the pointer keeps its generation for an hour after it stops being live: two commits in
  // quick succession keep all three generations. A commit over an hour later removes every take but the live one and
  // the one it replaced, the orphan above included.
  const resolved = liveTake(moved), resolvedWav = await readFile(resolved.wav);
  await voiceChapters(work, storyboard(moved), { force: true }, quiet);
  const second = liveTake(moved).gen;
  await voiceChapters(work, storyboard(moved), { force: true }, quiet);
  const third = liveTake(moved).gen;
  deepStrictEqual((await gens()).filter(gen => [resolved.gen, second, third].includes(gen)), [resolved.gen, second, third]);
  deepStrictEqual(await readFile(resolved.wav), resolvedWav);
  const realNow = Date.now;
  Date.now = () => realNow() + KEEP_MS + 60_000;
  await voiceChapters(work, storyboard(moved), { force: true }, quiet);
  Date.now = realNow;
  deepStrictEqual(await gens(), [third, liveTake(moved).gen]);
  // An orphan named after the live take (a commit that stopped before its swap) never shortens the live take's hour:
  // one replacement long after the orphan was named keeps the take it replaced, and stamps the orphan, so it goes an
  // hour later rather than now.
  const replaced = liveTake(moved), replacedWav = await readFile(replaced.wav);
  fault = s => { if (s === 'pointer' || s.startsWith('tidy remove partial')) throw new Error(`fault at ${s}`); };
  await rejects(voiceChapters(work, storyboard(moved), { force: true }, quiet), /fault at pointer/);
  fault = () => {};
  const orphan = (await gens()).at(-1)!;
  equal(orphan > replaced.gen, true);
  Date.now = () => realNow() + 3 * KEEP_MS;
  await voiceChapters(work, storyboard(moved), { force: true }, quiet);
  Date.now = realNow;
  deepStrictEqual(await gens(), [replaced.gen, orphan, liveTake(moved).gen]);
  deepStrictEqual(await readFile(replaced.wav), replacedWav);
  // A retirement record that cannot be written keeps its take; the next commit writes it with that commit's time, so
  // the take survives both commits even long after it was named.
  const unrecorded = liveTake(moved), unrecordedWav = await readFile(unrecorded.wav);
  lines = [];
  fault = s => { if (s.startsWith('tidy record retirement')) throw new Error(`fault at ${s}`); };
  Date.now = () => realNow() + 5 * KEEP_MS;
  await voiceChapters(work, storyboard(moved), { force: true }, quiet);
  fault = () => {};
  equal(lines.some(line => line.startsWith('could not record retirement')), true, lines.join('\n'));
  equal(existsSync(join(audio, 'c1', unrecorded.gen, 'retired')), false);
  await voiceChapters(work, storyboard(moved), { force: true }, quiet);
  Date.now = realNow;
  deepStrictEqual(await readFile(unrecorded.wav), unrecordedWav);
  equal((await gens()).includes(orphan), false);   // stamped at +3 hours, gone at +5

  // A commit between readTake's two pointer reads (old take with a newer failure, then a passing commit swaps the take
  // and removes the failure) yields the new take, never the old one as live.
  const current = liveTake(moved), oldPointer = await readFile(join(audio, 'c1.take'), 'utf8');
  await commit(audio, 'c1', 'failed', current.wav, current.take, current.hash, quiet);
  const failedPointer = await readFile(join(audio, 'c1.failed'), 'utf8');
  await commit(audio, 'c1', 'take', current.wav, current.take, current.hash, quiet);
  const passed = liveTake(moved).gen, passedPointer = await readFile(join(audio, 'c1.take'), 'utf8');
  await writeFile(join(audio, 'c1.take'), oldPointer);
  await writeFile(join(audio, 'c1.failed'), failedPointer);
  notEqual(state(moved).failed, undefined);
  fault = s => { if (s === 'between pointers') { writeFileSync(join(audio, 'c1.take'), passedPointer); rmSync(join(audio, 'c1.failed')); } };
  const between = state(moved);
  fault = () => {};
  equal(between.live?.gen, passed);
  equal(between.failed, undefined);

  // Repeated failed runs: every failed take gets its own generation, never overwritten; the newest 3 are kept.
  heard = ['one', 'three'];
  await rm(join(audio, 'c1', 'failed'), { recursive: true });
  const seen: Record<string, string> = {};
  for (let run = 0; run < 4; run++) {
    await rejects(voiceChapters(work, storyboard(moved), { force: true }, quiet), /Voice check failed/);
    for (const name of await gens('failed')) {
      const json = await readFile(join(audio, 'c1', 'failed', name, 'take.json'), 'utf8');
      if (name in seen) equal(json, seen[name], name); else seen[name] = json;
    }
    equal(state(moved).failed, join(audio, 'c1', 'failed', (await gens('failed')).at(-1)!, 'take.json'));
  }
  equal(Object.keys(seen).length, 4);
  deepStrictEqual(await gens('failed'), Object.keys(seen).sort().slice(-3));
  heard = ['one', 'two', 'three'];

  // A symlink planted at audio/c1/failed is refused before a failed take is written through it.
  const dirLink = process.platform === 'win32' ? 'junction' : 'dir', elsewhere = `${work}.elsewhere`;
  await mkdir(elsewhere);
  await rm(join(audio, 'c1', 'failed'), { recursive: true });
  await symlink(elsewhere, join(audio, 'c1', 'failed'), dirLink);
  heard = ['one', 'three'];
  await rejects(voiceChapters(work, storyboard(moved), { force: true }, quiet), /c1.failed is not a folder/);
  heard = ['one', 'two', 'three'];
  deepStrictEqual(await readdir(elsewhere), []);
  await rm(join(audio, 'c1', 'failed'), { recursive: true });
  await rm(elsewhere, { recursive: true });
  // A link named like a generation, in audio/c1/ or audio/c1/failed/, is never stamped, followed or removed by GC.
  await mkdir(elsewhere);
  await mkdir(join(audio, 'c1', 'failed'));
  const planted = ['', 'failed'].map(sub => join(audio, 'c1', sub, '0000000000001-00000000'));
  for (const link of planted) await symlink(elsewhere, link, dirLink);
  lines = [];
  heard = ['one', 'three'];
  for (let run = 0; run < 4; run++) await rejects(voiceChapters(work, storyboard(moved), { force: true }, quiet), /Voice check failed/);
  heard = ['one', 'two', 'three'];
  Date.now = () => realNow() + 10 * KEEP_MS;
  await voiceChapters(work, storyboard(moved), { force: true }, quiet);
  Date.now = realNow;
  deepStrictEqual(await readdir(elsewhere), []);
  for (const link of planted) equal((await lstat(link)).isSymbolicLink(), true, link);
  equal(lines.filter(line => line.startsWith('skipped ')).length >= 2, true, lines.join('\n'));
  for (const link of planted) await rm(link, { recursive: true });
  await rm(elsewhere, { recursive: true });

  // A lock left by a dead process is reported once stale, never taken over.
  await mkdir(join(audio, 'c1.lock'));
  const old = new Date(Date.now() - 11 * 60_000);
  await utimes(join(audio, 'c1.lock'), old, old);
  await rejects(voiceChapters(work, storyboard(moved), {}, quiet), /held .*c1\.lock for over 10 minutes/);
  await rm(join(audio, 'c1.lock'), { recursive: true });
  // A lock path that is not a folder (a dangling symlink) is an error, not an endless wait.
  await symlink(join(work, 'nowhere'), join(audio, 'c1.lock'), dirLink);
  await rejects(voiceChapters(work, storyboard(moved), {}, quiet), /c1\.lock is not a folder/);
  await rm(join(audio, 'c1.lock'), { recursive: true });

  // A committed take in the flat layout (audio/c1.wav, .json, .hash) moves into a generation with no request; a flat
  // take whose hash does not match is ignored and left alone.
  for (const committed of [true, false]) {
    const flatWork = join(work, `flat-${committed}`), flat = join(flatWork, 'audio', 'c1');
    await mkdir(join(flatWork, 'audio'), { recursive: true });
    await writeFile(`${flat}.wav`, resolvedWav);
    await writeFile(`${flat}.json`, takeJson(liveTake(moved).take));
    await writeFile(`${flat}.hash`, (committed ? liveTake(moved).hash : 'stale') + '\n');
    requests = 0; lines = [];
    await voiceChapters(flatWork, storyboard(moved), {}, quiet);
    const flatLive = readTake(join(flatWork, 'audio'), 'c1', fishTextHash(moved, '')).live!;
    if (committed) {
      equal(requests, 0);
      deepStrictEqual(lines, ['c1 (moved the take into audio/c1/)', 'c1 (cached)']);
      deepStrictEqual((await readdir(join(flatWork, 'audio'))).sort(), ['c1', 'c1.take']);
      deepStrictEqual(await readFile(flatLive.wav), resolvedWav);
    } else {
      equal(requests > 0, true);
      equal(existsSync(`${flat}.hash`), true);
    }
  }
  await rm(work, { recursive: true });
  await rm(victim);
  console.log('tts.ts ok');
}
