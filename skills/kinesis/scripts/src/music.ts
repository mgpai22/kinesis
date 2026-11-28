import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { renameOverSync } from './fsx.ts';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import type { Mood } from './types.ts';

const RATE = 48_000;
const TAU = 2 * Math.PI;
const CROSSFADE = RATE;   // half of the 2 s crossfade at a section boundary

interface MoodSpec {
  scale: readonly number[];                      // semitones of the seven degrees above the tonic
  voicing: readonly number[];                    // scale degrees above the chord root, lowest first
  progressions: readonly (readonly number[])[];  // chord roots as scale degrees, sixteen eighth notes each
  figures: readonly (readonly number[])[];       // arpeggio: indices into the voicing, one per eighth note
  bpm: readonly [number, number];
  skip: number;                                  // chance that an eighth note rests
  pad: number;                                   // pad level, calm = 1
  register: number;                              // semitone shift of the figure's bass note (voicing index 0)
}
const MAJOR = [0, 2, 4, 5, 7, 9, 11], LYDIAN = [0, 2, 4, 6, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
const NINTH = [0, 4, 7, 8, 9, 11], SUSPENDED = [0, 4, 8, 10, 11, 14];
export const MOODS: Record<Mood, MoodSpec> = {
  calm: { scale: MAJOR, voicing: NINTH, progressions: [[0, 5, 3, 4], [0, 3, 5, 4], [0, 4, 5, 3]],
    figures: [[0, 2, 3, 4, 5, 4, 3, 2], [0, 3, 2, 4, 3, 5, 4, 2], [0, 2, 4, 3, 5, 3, 4, 1]], bpm: [56, 66], skip: 0.12, pad: 1, register: 0 },
  curious: { scale: LYDIAN, voicing: SUSPENDED, progressions: [[0, 1, 0, 4], [0, 4, 1, 5], [0, 1, 5, 4]],
    figures: [[0, 3, 5, 2, 4, 1], [1, 4, 2, 5, 3, 4], [0, 2, 5, 1, 4, 3]], bpm: [66, 78], skip: 0.22, pad: 0.8, register: 0 },
  tense: { scale: MINOR, voicing: NINTH, progressions: [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6], [0, 5, 3, 6]],
    figures: [[0, 4, 0, 5, 0, 3, 0, 4], [0, 3, 4, 5, 0, 3, 4, 5], [0, 5, 3, 4, 0, 5, 3, 2]], bpm: [72, 86], skip: 0.06, pad: 1, register: -12 },
  resolve: { scale: MAJOR, voicing: NINTH, progressions: [[3, 0, 4, 0], [5, 3, 4, 0], [1, 4, 0, 0]],
    figures: [[0, 2, 4, 5], [0, 3, 4, 5, 4, 3], [0, 2, 3, 5]], bpm: [50, 58], skip: 0.04, pad: 1.15, register: 0 },
};
const TIMBRES = [[1, 0.42, 0.18, 0.08], [1, 0.3, 0.22, 0.04, 0.03], [1, 0.55, 0.12, 0.1, 0.02], [1, 0.2, 0.08, 0.02]] as const;

export interface Section { mood: Mood; seconds: number }
export type MusicPlan = { file: string } | { seed: number; sections: readonly Section[] };

const mod = (n: number, m: number) => ((n % m) + m) % m;

function framesFor(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Score duration must be a positive number of seconds');
  const frames = Math.round(seconds * RATE);
  if (frames < 1 || frames > Math.floor((0xffffffff - 36) / 4)) throw new Error('Score duration exceeds the PCM WAV size limits');
  return frames;
}

// mulberry32 seeded from a hash of the whole key, so nearby seeds give unrelated sequences and 42 differs from 42 + 2**32.
function rng(key: string): () => number {
  let state = createHash('sha256').update(key).digest().readUInt32LE(0);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

// MIDI notes of the chord on scale degree `root`; the tonic sits at D3 (50) plus `key`.
function chordNotes(spec: MoodSpec, root: number, key: number): number[] {
  const base = root >= 3 ? root - 7 : root;
  return spec.voicing.map(d => { const n = base + d; return 50 + key + 12 * Math.floor(n / 7) + spec.scale[mod(n, 7)]!; });
}

// Everything the seed decides: key, timbre, and per mood the progression, figure and tempo (eighth note in frames).
function choose(seed: number) {
  const random = rng(String(seed));
  const key = Math.floor(random() * 12) - 5;
  const timbre = TIMBRES[Math.floor(random() * TIMBRES.length)]!;
  const moods = {} as Record<Mood, { chords: number[][]; figure: readonly number[]; step: number }>;
  for (const mood of Object.keys(MOODS) as Mood[]) {
    const spec = MOODS[mood];
    const progression = spec.progressions[Math.floor(random() * spec.progressions.length)]!;
    const figure = spec.figures[Math.floor(random() * spec.figures.length)]!;
    const bpm = spec.bpm[0] + Math.floor(random() * (spec.bpm[1] - spec.bpm[0] + 1));
    moods[mood] = { chords: progression.map(root => chordNotes(spec, root, key)), figure, step: Math.round(RATE * 30 / bpm) };
  }
  return { key, timbre, moods };
}

function piano(midi: number, harmonics: readonly number[]): Float32Array {
  const samples = new Float32Array(Math.round(3.2 * RATE));
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  for (let k = 1; k <= harmonics.length; k++) {
    const omega = TAU * frequency * k / RATE;
    const decay = Math.exp(-(1.6 + (k - 1) * 0.9) / RATE);
    let envelope = harmonics[k - 1]!;
    for (let i = 0; i < samples.length; i++) {
      samples[i] = samples[i]! + Math.sin(i * omega) * envelope * Math.min(1, i / (0.0025 * RATE));
      envelope *= decay;
    }
  }
  return samples;
}

function pad(chord: readonly number[], length: number): Float32Array {
  const samples = new Float32Array(length);
  for (const midi of chord.toSorted((a, b) => a - b).slice(0, 3)) {
    const frequency = 440 * 2 ** ((midi - 12 - 69) / 12);
    for (const detune of [-0.12, 0, 0.12]) {
      const omega = TAU * (frequency + detune) / RATE;
      for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! + Math.sin(i * omega) * (0.06 / 9);
    }
  }
  const fade = Math.min(2.5 * RATE, length / 3);
  for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! * Math.min(1, i / fade, (samples.length - 1 - i) / fade);
  return samples;
}

// Equal-power gain of a section spanning [a, b) whose crossfades reach `fadeIn` before a and `fadeOut` past b.
function weight(t: number, a: number, b: number, fadeIn: number, fadeOut: number): number {
  let w = 1;
  if (fadeIn > 0 && t < a + fadeIn) w = t <= a - fadeIn ? 0 : Math.sin(Math.PI / 4 * (t - a + fadeIn) / fadeIn);
  if (fadeOut > 0 && t > b - fadeOut) w *= t >= b + fadeOut ? 0 : Math.cos(Math.PI / 4 * (t - b + fadeOut) / fadeOut);
  return w;
}

/** Piano and pad score: one section per mood span, key and timbre fixed by `seed`, sections crossfaded over 2 s.
 * The last section runs to `seconds`. Notes and pads reuse finite sample buffers. */
export function writeScore(file: string, seconds: number, sections: readonly Section[], seed: number): void {
  const frames = framesFor(seconds);
  if (!Number.isSafeInteger(seed)) throw new Error('Score seed must be an integer');
  if (!sections.length) throw new Error('Score needs at least one section');
  const spans: { mood: Mood; a: number; b: number }[] = [];
  let at = 0;
  for (const s of sections) {
    if (!Object.hasOwn(MOODS, s.mood)) throw new Error(`Unknown mood ${JSON.stringify(s.mood)}`);
    if (!Number.isFinite(s.seconds) || s.seconds <= 0) throw new Error('Section durations must be positive numbers of seconds');
    const a = Math.min(frames, Math.round(at * RATE));
    at += s.seconds;
    if (a < frames) spans.push({ mood: s.mood, a, b: frames });
    if (spans.length > 1) spans.at(-2)!.b = a;
  }
  const plan = choose(seed);
  const audio = new Float32Array(frames * 2);
  const notes = new Map<number, Float32Array>();
  const pads = new Map<Mood, Float32Array[]>();
  const swellOmega = TAU * 0.07 / RATE;

  spans.forEach(({ mood, a, b }, index) => {
    const spec = MOODS[mood], m = plan.moods[mood];
    const half = (s: { a: number; b: number } | undefined) => s ? Math.floor((s.b - s.a) / 2) : 0;
    const fadeIn = index ? Math.min(CROSSFADE, half(spans[index - 1]), half(spans[index])) : 0;
    const fadeOut = index < spans.length - 1 ? Math.min(CROSSFADE, half(spans[index]), half(spans[index + 1])) : 0;
    const from = a - fadeIn, to = Math.min(frames, b + fadeOut);
    const random = rng(`${seed}:${index}`);

    // Steps before `a` (negative) play the end of the progression into the section's first chord.
    for (let step = Math.ceil(-fadeIn / m.step); a + step * m.step < to; step++) {
      if (random() < spec.skip) continue;
      const start = a + step * m.step;
      if (weight(start, a, b, fadeIn, fadeOut) < 0.01) continue;
      const chord = m.chords[mod(Math.floor(step / 16), m.chords.length)]!;
      const tone = m.figure[mod(step, m.figure.length)]!;
      const octave = mod(Math.floor(step / m.figure.length), 8) >= 4 && tone >= 4 ? 12 : 0;
      const midi = chord[tone]! + octave + (tone === 0 ? spec.register : 0);
      let note = notes.get(midi);
      if (!note) { note = piano(midi, plan.timbre); notes.set(midi, note); }
      const pan = 0.5 + 0.3 * Math.sin(TAU * 0.031 * start / RATE);
      const level = mod(step, 8) === 0 ? 0.11 : 0.085;
      const left = level * Math.sqrt(1 - pan);
      const right = level * Math.sqrt(pan);
      // The fade applies per sample, so a note tail stops where its section's crossfade ends.
      const end = Math.min(start + note.length, to);
      const flat = start >= a + fadeIn && end <= b - fadeOut;
      for (let t = start, out = start * 2; t < end; t++, out += 2) {
        const sample = flat ? note[t - start]! : note[t - start]! * weight(t, a, b, fadeIn, fadeOut);
        audio[out] = audio[out]! + sample * left;
        audio[out + 1] = audio[out + 1]! + sample * right;
      }
    }

    const chordFrames = 16 * m.step;
    let buffers = pads.get(mood);
    if (!buffers) { buffers = m.chords.map(chord => pad(chord, chordFrames)); pads.set(mood, buffers); }
    for (let block = Math.floor(-fadeIn / chordFrames); a + block * chordFrames < to; block++) {
      const start = a + block * chordFrames, samples = buffers[mod(block, buffers.length)]!;
      const end = Math.min(start + chordFrames, to);
      for (let t = Math.max(start, from); t < end; t++) {
        const sample = samples[t - start]! * spec.pad * weight(t, a, b, fadeIn, fadeOut) * (1 + 0.2 * Math.sin(swellOmega * t));
        audio[t * 2] = audio[t * 2]! + sample;
        audio[t * 2 + 1] = audio[t * 2 + 1]! + sample;
      }
    }
  });

  const echo83 = Math.round(0.083 * RATE) * 2;
  const echo191 = Math.round(0.191 * RATE) * 2;
  const echo370 = Math.round(0.370 * RATE) * 2;
  // Work backwards so every tap reads the dry signal, without echo feedback.
  for (let i = frames - 1; i >= 0; i--) {
    const out = i * 2;
    let left = audio[out]!;
    let right = audio[out + 1]!;
    if (out >= echo83) {
      left += audio[out - echo83 + 1]! * 0.28;
      right += audio[out - echo83]! * 0.28;
    }
    if (out >= echo191) {
      left += audio[out - echo191 + 1]! * 0.20;
      right += audio[out - echo191]! * 0.20;
    }
    if (out >= echo370) {
      left += audio[out - echo370 + 1]! * 0.13;
      right += audio[out - echo370]! * 0.13;
    }
    audio[out] = left;
    audio[out + 1] = right;
  }

  writeWav(file, audio, true);
}

// Fades stereo `audio` in over 3 s and out over 5 s, reaching 0 at both ends however short it is, then writes
// 16-bit PCM: peak-normalised to 0.8, or at its own level (clipped) for a user's track.
function writeWav(file: string, audio: Float32Array, normalize: boolean): void {
  const frames = audio.length / 2;
  let peak = 0;
  for (let i = 0, out = 0; i < frames; i++, out += 2) {
    const fade = Math.min(1, i / (3 * RATE), (frames - 1 - i) / (5 * RATE));
    const left = audio[out]! * fade;
    const right = audio[out + 1]! * fade;
    audio[out] = left;
    audio[out + 1] = right;
    if (Math.abs(left) > peak) peak = Math.abs(left);
    if (Math.abs(right) > peak) peak = Math.abs(right);
  }

  const wav = Buffer.from(new ArrayBuffer(44 + frames * 4));
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + frames * 4, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 4, 40);
  const scale = !normalize ? 32767 : peak > 0 ? 0.8 * 32767 / peak : 0;
  // ponytail: native-endian view; every target (x64, arm64) is little-endian like WAV.
  const pcm = new Int16Array(wav.buffer, 44, audio.length);
  for (let i = 0; i < audio.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(audio[i]! * scale)));
  writeFileSync(file, wav);
}

// The user's own track, decoded once (at most `frames` long, timestamps reset so a late-starting stream begins at
// sample 0), then looped with a 50 ms crossfade at each wrap and faded like the score.
async function writeTrack(file: string, source: string, frames: number): Promise<void> {
  const ffmpeg = Bun.spawn(['ffmpeg', '-nostdin', '-v', 'error', '-i', source, '-map', '0:a:0',
    '-af', `asetpts=N/SR/TB,aresample=${RATE},aformat=sample_fmts=flt:channel_layouts=stereo,atrim=end_sample=${frames}`,
    '-f', 'f32le', '-'], { stdout: 'pipe', stderr: 'pipe' });
  const [raw, error] = await Promise.all([new Response(ffmpeg.stdout).arrayBuffer(), new Response(ffmpeg.stderr).text()]);
  if (await ffmpeg.exited !== 0) throw new Error(`music.file ${source}: ffmpeg could not read it as audio\n${error.slice(-2000)}`);
  const track = new Float32Array(raw, 0, Math.floor(raw.byteLength / 8) * 2);
  const length = track.length / 2;
  if (!length) throw new Error(`music.file ${source} holds no audio samples`);
  const join = Math.min(Math.round(0.05 * RATE), Math.floor(length / 4));
  const audio = new Float32Array(frames * 2);
  // Copy k starts at k * (length - join); it fades in over its first `join` frames (after the first copy) and out
  // over its last `join` frames, where the next copy fades in, so the two gains sum to 1.
  for (let start = 0, copy = 0; start < frames; start += length - join, copy++) {
    const end = Math.min(length, frames - start);
    for (let i = 0, out = start * 2; i < end; i++, out += 2) {
      const gain = i < join && copy ? i / join : i >= length - join ? (length - i) / join : 1;
      audio[out] = audio[out]! + track[i * 2]! * gain;
      audio[out + 1] = audio[out + 1]! + track[i * 2 + 1]! * gain;
    }
  }
  writeWav(file, audio, false);
}

// Keyed by everything that changes the bytes (for a track: its content and this decoder's version); written under a
// unique temp name, then renamed, so readers never see a partial file.
export async function musicBed(work: string, seconds: number, plan: MusicPlan): Promise<string> {
  const frames = framesFor(seconds);
  const key = createHash('sha256').update(JSON.stringify('file' in plan
    ? ['track-2', frames, createHash('sha1').update(readFileSync(plan.file)).digest('hex')]
    : ['score-3', frames, plan.seed, plan.sections.map(s => [s.mood, s.seconds])])).digest('hex').slice(0, 16);
  const directory = join(work, 'audio');
  const file = join(directory, `score-${key}.wav`);
  if (!existsSync(file)) {
    mkdirSync(directory, { recursive: true });
    const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      if ('file' in plan) await writeTrack(temp, plan.file, frames);
      else writeScore(temp, frames / RATE, plan.sections, plan.seed);
      renameOverSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  }
  return file;
}

export function duckFilter(total: number, volume: number): string {
  framesFor(total);
  if (!Number.isFinite(volume) || volume < 0) throw new Error('Music volume must be a nonnegative number');
  return `[1:a]aformat=channel_layouts=stereo,volume=${volume},afade=t=out:st=${Math.max(0, total - 4)}:d=4[m];` +
    '[0:a]aformat=channel_layouts=stereo,asplit=2[v][sc];' +
    '[m][sc]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=600[md];' +
    // latency=1 compensates the lookahead (else the mix shifts ~240 samples late and loses its tail); level=0 keeps unity gain.
    '[v][md]amix=inputs=2:normalize=0,alimiter=limit=0.95:latency=1:level=0[out]';
}

if (import.meta.main) {
  const directory = mkdtempSync(join(tmpdir(), 'kinesis-music-'));
  const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
  const calm = (seconds: number): Section[] => [{ mood: 'calm', seconds }];
  try {
    const first = join(directory, 'first.wav');
    const second = join(directory, 'second.wav');
    writeScore(first, 40, calm(40), 42);
    writeScore(second, 40, calm(40), 42);
    const wav = readFileSync(first);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(4), wav.length - 8);
    assert.equal(wav.readUInt16LE(22), 2);
    assert.equal(wav.readUInt16LE(34), 16);
    assert.equal(wav.readUInt32LE(40) / wav.readUInt32LE(28), 40);
    assert.equal(sha(first), sha(second));
    writeScore(second, 40, calm(40), 43);
    assert.notEqual(sha(first), sha(second), 'a different seed gives different bytes');
    writeScore(second, 40, [{ mood: 'calm', seconds: 20 }, { mood: 'tense', seconds: 20 }], 42);
    assert.notEqual(sha(first), sha(second), 'a different mood gives different bytes');
    writeScore(second, 40, calm(40), 42 + 2 ** 32);
    assert.notEqual(sha(first), sha(second), 'seeds 2**32 apart give different bytes');
    assert.throws(() => writeScore(second, 10, calm(10), 2 ** 53));
    let peak = 0;
    for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)) / 32767);
    assert.ok(Math.abs(peak - 0.8) < 1 / 32767);
    assert.equal(wav.readInt16LE(44), 0);
    assert.equal(wav.readInt16LE(wav.length - 2), 0);
    for (const invalid of [0, -1, NaN, Infinity]) assert.throws(() => writeScore(second, invalid, calm(1), 1));
    assert.throws(() => writeScore(second, 10, calm(10), 1.5));
    assert.throws(() => writeScore(second, 10, [{ mood: 'loud' as Mood, seconds: 10 }], 1));
    assert.throws(() => duckFilter(10, -1));
    assert.ok(duckFilter(2, 0).includes('st=0:d=4'));

    // No click at a boundary: a step of s in the waveform shows as a second difference of about s, while the
    // music itself stays near 0.01 (largest seen inside a section: 0.027). Check the 2 s crossfade around each boundary.
    const moods: Section[] = (['calm', 'curious', 'tense', 'resolve'] as const).map(mood => ({ mood, seconds: 12 }));
    writeScore(second, 48, moods, 42);
    const pcm = readFileSync(second);
    const sample = (i: number, c: number) => pcm.readInt16LE(44 + i * 4 + c) / 32767;
    for (const boundary of [12, 24, 36]) {
      let most = 0;
      for (let i = (boundary - 1) * RATE; i < (boundary + 1) * RATE; i++) for (const c of [0, 2]) {
        most = Math.max(most, Math.abs(sample(i, c) - 2 * sample(i - 1, c) + sample(i - 2, c)));
      }
      assert.ok(most < 0.04, `boundary ${boundary} s: second difference ${most.toFixed(4)}`);
    }

    // A section's dry signal stops where its crossfade ends (13 s here) and the echo of its faded tail by 13.37 s,
    // so after that the previous mood changes nothing but the overall scale.
    const tail = (previous: Mood) => {
      writeScore(second, 24, [{ mood: previous, seconds: 12 }, { mood: 'tense', seconds: 12 }], 42);
      const b = readFileSync(second), from = 44 + Math.round(13.4 * RATE) * 4;
      return Array.from({ length: Math.round(4.6 * RATE) * 2 }, (_, i) => b.readInt16LE(from + i * 2));
    };
    const [x, y] = [tail('calm'), tail('curious')];
    let xy = 0, xx = 0, yy = 0;
    for (let i = 0; i < x.length; i++) { xy += x[i]! * y[i]!; xx += x[i]! * x[i]!; yy += y[i]! * y[i]!; }
    let residual = 0;
    for (let i = 0; i < x.length; i++) residual += (y[i]! - xy / xx * x[i]!) ** 2;
    const residualDb = 10 * Math.log10(residual / yy);
    assert.ok(residualDb < -50, `previous mood still audible after the crossfade: ${residualDb.toFixed(1)} dB`);

    const score = await musicBed(directory, 10, { seed: 1, sections: calm(10) });
    const modified = statSync(score).mtimeMs;
    assert.equal(await musicBed(directory, 10, { seed: 1, sections: calm(10) }), score);
    assert.equal(statSync(score).mtimeMs, modified);
    assert.match(score, /score-[0-9a-f]{16}\.wav$/);
    assert.equal(readFileSync(score).readUInt32LE(40), 10 * RATE * 4);
    assert.deepEqual(readdirSync(join(directory, 'audio')), [basename(score)]);
    assert.notEqual(await musicBed(directory, 10, { seed: 2, sections: calm(10) }), score);
    assert.notEqual(await musicBed(directory, 10, { seed: 1, sections: [{ mood: 'tense', seconds: 10 }] }), score);
    assert.notEqual(await musicBed(directory, 10, { seed: 1, sections: [{ mood: 'calm', seconds: 5 }, { mood: 'calm', seconds: 5 }] }), score);

    // Impulse probe: the limiter must not delay or drop narration samples, including the last ones.
    const frames = 2 * RATE;
    const pulses = [100, frames - 10];
    const voice = Buffer.alloc(44 + frames * 2);
    voice.write('RIFF', 0); voice.writeUInt32LE(36 + frames * 2, 4); voice.write('WAVEfmt ', 8);
    voice.writeUInt32LE(16, 16); voice.writeUInt16LE(1, 20); voice.writeUInt16LE(1, 22);
    voice.writeUInt32LE(RATE, 24); voice.writeUInt32LE(RATE * 2, 28); voice.writeUInt16LE(2, 32);
    voice.writeUInt16LE(16, 34); voice.write('data', 36); voice.writeUInt32LE(frames * 2, 40);
    for (const at of pulses) voice.writeInt16LE(16384, 44 + at * 2);
    writeFileSync(join(directory, 'pulse.wav'), voice);
    const probe = Bun.spawnSync(['ffmpeg', '-v', 'error', '-i', join(directory, 'pulse.wav'), '-i', await musicBed(directory, 2, { seed: 1, sections: calm(2) }),
      '-filter_complex', duckFilter(2, 0), '-map', '[out]', '-f', 's16le', '-ac', '2', '-']);
    assert.equal(probe.exitCode, 0, probe.stderr.toString());
    const mixed = Buffer.from(probe.stdout);
    assert.equal(mixed.length / 4, frames);
    const hits: number[] = [];
    for (let i = 0; i < mixed.length; i += 4) if (Math.abs(mixed.readInt16LE(i)) > 100) hits.push(i / 4);
    assert.deepEqual(hits, pulses);
    // Mono 0.5 upmixes to 0.5/sqrt(2) per channel; the limiter adds no gain.
    for (const at of pulses) assert.ok(Math.abs(mixed.readInt16LE(at * 4) - 16384 / Math.SQRT2) < 2);
    const mix = Bun.spawnSync(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
      'sine=frequency=220:sample_rate=48000:duration=10', '-i', score,
      '-filter_complex', duckFilter(10, 0.42), '-map', '[out]', '-t', '10', '-ar', '48000', join(directory, 'mix.wav')]);
    assert.equal(mix.exitCode, 0, mix.stderr.toString());
    assert.ok(statSync(join(directory, 'mix.wav')).size > 44);

    // Own track: a 3 s mono sine loops to 40 s, fades in, ducks under a voice and encodes.
    const make = (file: string, source: string, ...extra: string[]) =>
      assert.equal(Bun.spawnSync(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', source, ...extra, file]).exitCode, 0);
    const peakIn = (wav: Buffer, from: number, to: number) => {
      let most = 0;
      for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) most = Math.max(most, Math.abs(wav.readInt16LE(44 + i * 4)));
      return most;
    };
    const sine = join(directory, 'own.mp3');
    make(sine, 'sine=frequency=330:sample_rate=44100:duration=3');
    const track = await musicBed(directory, 40, { file: sine });
    const looped = readFileSync(track);
    assert.equal(looped.readUInt32LE(40), 40 * RATE * 4);
    assert.equal(looped.readInt16LE(44), 0);
    assert.ok(peakIn(looped, 30, 31) > 1500, 'the track loops past its own length');
    const encoded = join(directory, 'own.m4a');
    const own = Bun.spawnSync(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=40', '-i', track,
      '-filter_complex', duckFilter(40, 0.42), '-map', '[out]', '-c:a', 'aac', '-b:a', '96k', encoded]);
    assert.equal(own.exitCode, 0, own.stderr.toString());
    assert.ok(statSync(encoded).size > 1000);
    writeFileSync(join(directory, 'noise.mp3'), 'not audio');
    await assert.rejects(musicBed(directory, 5, { file: join(directory, 'noise.mp3') }), /ffmpeg could not read it/);

    // A track with a header and no samples stops with an error instead of looping forever.
    const empty = join(directory, 'empty.wav'), header = Buffer.from(voice.subarray(0, 44));
    header.writeUInt32LE(36, 4);
    header.writeUInt32LE(0, 40);
    writeFileSync(empty, header);
    const settled = await Promise.race([musicBed(directory, 5, { file: empty }).then(() => 'resolved', e => String(e)), Bun.sleep(10_000).then(() => 'timed out')]);
    assert.match(settled, /holds no audio samples/);

    // Fades follow the output, not the stream's timestamps: a stream starting at 6 s begins silent at sample 0,
    // carries sound until near the end, and a 2 s bed still ends at silence.
    const late = join(directory, 'late.mka');
    make(late, 'sine=frequency=330:sample_rate=48000:duration=4', '-output_ts_offset', '6');
    const lateBed = readFileSync(await musicBed(directory, 9, { file: late }));
    assert.ok(peakIn(lateBed, 0, 0.01) < 50, 'the track starts loud');
    assert.ok(peakIn(lateBed, 0.5, 1) > 100, 'the track starts late');
    assert.ok(peakIn(lateBed, 8, 8.5) > 100, 'the track goes silent early');
    const shortBed = readFileSync(await musicBed(directory, 2, { file: late }));
    assert.ok(peakIn(shortBed, 1.996, 2) < 50, 'a short bed ends loud');

    // Loop joins crossfade: a 1.003 s sine wraps mid-cycle, yet no sample step beats the sine's own steepest step.
    const wrap = join(directory, 'wrap.wav');
    make(wrap, 'sine=frequency=440:sample_rate=48000:duration=1.003');
    const wrapped = readFileSync(await musicBed(directory, 20, { file: wrap }));
    const step = (from: number, to: number) => {
      let most = 0;
      for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) most = Math.max(most, Math.abs(wrapped.readInt16LE(44 + i * 4) - wrapped.readInt16LE(40 + i * 4)));
      return most;
    };
    const period = (Math.round(1.003 * RATE) - 0.05 * RATE) / RATE;
    assert.ok(step(3.5, 14.5) <= 1.2 * step(4 * period + 0.06, 5 * period - 0.01), `loop join steps ${step(3.5, 14.5)}`);

    // A track's key is its content: other samples at the same path, size and mtime give a new bed.
    const swapped = join(directory, 'swap.wav');
    make(swapped, 'sine=frequency=440:sample_rate=48000:duration=2');
    utimesSync(swapped, 1e9, 1e9);
    const before = await musicBed(directory, 5, { file: swapped });
    make(swapped, 'sine=frequency=880:sample_rate=48000:duration=2');
    utimesSync(swapped, 1e9, 1e9);
    assert.equal(statSync(swapped).mtimeMs, 1e12);
    assert.notEqual(await musicBed(directory, 5, { file: swapped }), before);

    // Every mood keeps comparable energy in the voice's range: level above 300 Hz within 3 dB of the other moods' mean.
    const above300 = (mood: Mood) => {
      writeScore(second, 30, [{ mood, seconds: 30 }], 2026);
      const r = Bun.spawnSync(['ffmpeg', '-v', 'info', '-i', second, '-af', 'highpass=f=300,highpass=f=300,volumedetect', '-f', 'null', '-']);
      return Number(r.stderr.toString().match(/mean_volume: (\S+) dB/)![1]);
    };
    const levels = Object.fromEntries((Object.keys(MOODS) as Mood[]).map(mood => [mood, above300(mood)]));
    const others = (levels.calm! + levels.curious! + levels.resolve!) / 3;
    assert.ok(Math.abs(levels.tense! - others) <= 3, `tense above 300 Hz: ${levels.tense} dB, others ${others.toFixed(1)} dB`);

    const start = performance.now();
    writeScore(join(directory, 'long.wav'), 900, moods.map(s => ({ ...s, seconds: 225 })), 42);
    console.log(`[kinesis] music self-check passed; 900 s synthesis: ${((performance.now() - start) / 1000).toFixed(2)} s`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
