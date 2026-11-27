import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const RATE = 48_000;
const TAU = 2 * Math.PI;
const CHORDS = [
  [50, 57, 62, 64, 66, 69],
  [47, 54, 62, 61, 66, 69],
  [43, 50, 59, 61, 66, 71],
  [45, 52, 59, 61, 64, 69],
] as const;
const FIGURE = [0, 2, 3, 4, 5, 4, 3, 2] as const;
const HARMONICS = [1, 0.42, 0.18, 0.08] as const;

function framesFor(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Score duration must be a positive number of seconds');
  const frames = Math.round(seconds * RATE);
  if (frames < 1 || frames > Math.floor((0xffffffff - 36) / 4)) throw new Error('Score duration exceeds the PCM WAV size limits');
  return frames;
}

function piano(midi: number): Float32Array {
  const samples = new Float32Array(Math.round(3.2 * RATE));
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  for (let k = 1; k <= 4; k++) {
    const amplitude = HARMONICS[k - 1]!;
    const omega = TAU * frequency * k / RATE;
    const decay = Math.exp(-(1.6 + (k - 1) * 0.9) / RATE);
    let envelope = amplitude;
    for (let i = 0; i < samples.length; i++) {
      samples[i] = samples[i]! + Math.sin(i * omega) * envelope * Math.min(1, i / (0.0025 * RATE));
      envelope *= decay;
    }
  }
  return samples;
}

function pad(chord: readonly number[]): Float32Array {
  const samples = new Float32Array(8 * RATE);
  for (const midi of chord.toSorted((a, b) => a - b).slice(0, 3)) {
    const frequency = 440 * 2 ** ((midi - 12 - 69) / 12);
    for (const detune of [-0.12, 0, 0.12]) {
      const omega = TAU * (frequency + detune) / RATE;
      for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! + Math.sin(i * omega) * (0.06 / 9);
    }
  }
  for (let i = 0; i < samples.length; i++) {
    samples[i] = samples[i]! * Math.min(1, i / (2.5 * RATE), (samples.length - 1 - i) / (2.5 * RATE));
  }
  return samples;
}

/** Original D-major piano and pad score. Notes and pads reuse finite sample buffers. */
export function writeScore(file: string, seconds: number, seed = 1): void {
  const frames = framesFor(seconds);
  if (!Number.isFinite(seed)) throw new Error('Score seed must be finite');
  const audio = new Float32Array(frames * 2);
  const notes = new Map<number, Float32Array>();
  let state = seed >>> 0;
  function random(): number {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  }

  // Four beats per bar: bars five through eight occupy seconds sixteen through thirty-two.
  for (let step = 0; step * RATE / 2 < frames; step++) {
    if (random() < 0.12) continue;
    const start = step * RATE / 2;
    const chord = CHORDS[Math.floor(step / 16) % 4]!;
    const tone = FIGURE[step % FIGURE.length]!;
    const octave = Math.floor(step / 8) % 8 >= 4 && tone >= 4 ? 12 : 0;
    const midi = chord[tone]! + octave;
    let note = notes.get(midi);
    if (!note) { note = piano(midi); notes.set(midi, note); }
    const pan = 0.5 + 0.3 * Math.sin(TAU * 0.031 * start / RATE);
    const level = step % 8 === 0 ? 0.11 : 0.085;
    const left = level * Math.sqrt(1 - pan);
    const right = level * Math.sqrt(pan);
    const length = Math.min(note.length, frames - start);
    for (let i = 0, out = start * 2; i < length; i++, out += 2) {
      const sample = note[i]!;
      audio[out] = audio[out]! + sample * left;
      audio[out + 1] = audio[out + 1]! + sample * right;
    }
  }

  const pads = CHORDS.map(pad);
  const swellOmega = TAU * 0.07 / RATE;
  const swellCoefficient = 2 * Math.cos(swellOmega);
  let previous = -Math.sin(swellOmega);
  let current = 0;
  for (let start = 0, chord = 0; start < frames; start += 8 * RATE, chord++) {
    const samples = pads[chord % 4]!;
    const length = Math.min(samples.length, frames - start);
    for (let i = 0, out = start * 2; i < length; i++, out += 2) {
      const sample = samples[i]! * (1 + 0.2 * current);
      audio[out] = audio[out]! + sample;
      audio[out + 1] = audio[out + 1]! + sample;
      const next = swellCoefficient * current - previous;
      previous = current;
      current = next;
    }
  }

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

  let peak = 0;
  for (let i = 0, out = 0; i < frames; i++, out += 2) {
    const fade = Math.min(1, i / (3 * RATE), (frames - 1 - i) / (5 * RATE));
    const left = audio[out]! * fade;
    const right = audio[out + 1]! * fade;
    audio[out] = left;
    audio[out + 1] = right;
    peak = Math.max(peak, Math.abs(left), Math.abs(right));
  }

  const wav = Buffer.allocUnsafe(44 + frames * 4);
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
  const scale = peak > 0 ? 0.8 * 32767 / peak : 0;
  for (let i = 0; i < audio.length; i++) wav.writeInt16LE(Math.round(audio[i]! * scale), 44 + i * 2);
  writeFileSync(file, wav);
}

// Keyed by exact sample count; written under a unique temp name, then renamed, so readers never see a partial file.
export async function musicBed(work: string, seconds: number): Promise<string> {
  const frames = framesFor(seconds);
  const directory = join(work, 'audio');
  const file = join(directory, `score-${frames}.wav`);
  if (!existsSync(file)) {
    mkdirSync(directory, { recursive: true });
    const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeScore(temp, frames / RATE);
      renameSync(temp, file);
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
  try {
    const first = join(directory, 'first.wav');
    const second = join(directory, 'second.wav');
    writeScore(first, 40, 42);
    writeScore(second, 40, 42);
    const wav = readFileSync(first);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(4), wav.length - 8);
    assert.equal(wav.readUInt16LE(22), 2);
    assert.equal(wav.readUInt16LE(34), 16);
    assert.equal(wav.readUInt32LE(40) / wav.readUInt32LE(28), 40);
    assert.equal(createHash('sha256').update(wav).digest('hex'),
      createHash('sha256').update(readFileSync(second)).digest('hex'));
    let peak = 0;
    for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)) / 32767);
    assert.ok(Math.abs(peak - 0.8) < 1 / 32767);
    assert.equal(wav.readInt16LE(44), 0);
    assert.equal(wav.readInt16LE(wav.length - 2), 0);
    for (const invalid of [0, -1, NaN, Infinity]) assert.throws(() => writeScore(second, invalid));
    assert.throws(() => duckFilter(10, -1));
    assert.ok(duckFilter(2, 0).includes('st=0:d=4'));
    const score = await musicBed(directory, 10);
    const modified = statSync(score).mtimeMs;
    assert.equal(await musicBed(directory, 10), score);
    assert.equal(statSync(score).mtimeMs, modified);
    assert.equal(score, join(directory, 'audio', `score-${10 * RATE}.wav`));
    assert.equal(readFileSync(score).readUInt32LE(40), 10 * RATE * 4);
    assert.deepEqual(readdirSync(join(directory, 'audio')), [`score-${10 * RATE}.wav`]);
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
    const probe = Bun.spawnSync(['ffmpeg', '-v', 'error', '-i', join(directory, 'pulse.wav'), '-i', await musicBed(directory, 2),
      '-filter_complex', duckFilter(2, 0), '-map', '[out]', '-f', 's16le', '-ac', '2', '-']);
    assert.equal(probe.exitCode, 0, probe.stderr.toString());
    const pcm = Buffer.from(probe.stdout);
    assert.equal(pcm.length / 4, frames);
    const hits: number[] = [];
    for (let i = 0; i < pcm.length; i += 4) if (Math.abs(pcm.readInt16LE(i)) > 100) hits.push(i / 4);
    assert.deepEqual(hits, pulses);
    // Mono 0.5 upmixes to 0.5/sqrt(2) per channel; the limiter adds no gain.
    for (const at of pulses) assert.ok(Math.abs(pcm.readInt16LE(at * 4) - 16384 / Math.SQRT2) < 2);
    const mix = Bun.spawnSync(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
      'sine=frequency=220:sample_rate=48000:duration=10', '-i', score,
      '-filter_complex', duckFilter(10, 0.42), '-map', '[out]', '-t', '10', '-ar', '48000', join(directory, 'mix.wav')]);
    assert.equal(mix.exitCode, 0, mix.stderr.toString());
    assert.ok(statSync(join(directory, 'mix.wav')).size > 44);
    const start = performance.now();
    writeScore(join(directory, 'long.wav'), 900);
    console.log(`[kinesis] music self-check passed; 900 s synthesis: ${((performance.now() - start) / 1000).toFixed(2)} s`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
