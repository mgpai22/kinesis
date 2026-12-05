import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// final pins the bytes of the work files its gates read (absolute path -> bytes, null for a missing file), so every
// gate sees the bytes final checked and compares, never a later edit.
export const pins = new Map<string, Buffer | null>();
// f's pinned bytes, else the file's; a file pinned as missing throws ENOENT like a missing file.
export function readPinned(f: string): Buffer {
  const p = pins.get(resolve(f));
  if (p === null) throw Object.assign(new Error(`ENOENT: no such file or directory, open '${f}'`), { code: 'ENOENT' });
  return p ?? readFileSync(f);
}

// The one spelling of an existing path that every comparison and record uses. On Windows, realpathSync.native expands
// 8.3 short names (RUNNER~1), as git prints paths, where realpathSync keeps them, and the drive letter is upper-cased,
// since drive letters compare without case.
export function canonical(p: string): string {
  if (process.platform !== 'win32') return realpathSync(p);
  const real = realpathSync.native(p);
  return /^[a-z]:/.test(real) ? real[0]!.toUpperCase() + real.slice(1) : real;
}

// On Windows a rename over a file can fail for a moment while antivirus, the search indexer or a media player
// holds src or dst open; retry those codes briefly. Elsewhere a rename is atomic and never needs this.
const WIN = process.platform === 'win32';
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const DELAYS = [25, 50, 100, 200, 400, 600, 800];   // ~2.2 s in all
const sleeper = new Int32Array(new SharedArrayBuffer(4));

function hinted(e: unknown, dst: string): unknown {
  const err = e as NodeJS.ErrnoException;
  if (err && BUSY.has(err.code ?? '')) err.message += ` (is ${dst} open in another program?)`;
  return e;
}
const busy = (e: unknown) => BUSY.has((e as NodeJS.ErrnoException)?.code ?? '');

export function renameOverSync(src: string, dst: string): void {
  if (!WIN) return renameSync(src, dst);
  for (let i = 0; ; i++) {
    try { return renameSync(src, dst); } catch (e) {
      if (!busy(e) || i >= DELAYS.length) throw hinted(e, dst);
      Atomics.wait(sleeper, 0, 0, DELAYS[i]);
    }
  }
}

export async function renameOver(src: string, dst: string): Promise<void> {
  if (!WIN) return rename(src, dst);
  for (let i = 0; ; i++) {
    try { return await rename(src, dst); } catch (e) {
      if (!busy(e) || i >= DELAYS.length) throw hinted(e, dst);
      await new Promise(r => setTimeout(r, DELAYS[i]));
    }
  }
}

// Windows only: a folder reached through its 8.3 short name canonicalizes to the long name, with either drive-letter case.
if (import.meta.main) {
  if (process.platform !== 'win32') console.log('fsx: the short-name check runs only on Windows');
  else {
    const long = mkdtempSync(join(tmpdir(), 'kinesis-long-folder-name-'));
    try {
      const short = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'for %I in (.) do @echo %~sI'], { cwd: long, encoding: 'utf8' }).stdout.trim();
      if (!/~\d/.test(short)) console.log(`fsx: short names are disabled here (${short}); short-name check skipped`);
      else {
        assert.equal(canonical(short), canonical(long));
        assert.doesNotMatch(canonical(short), /~\d/);
        assert.equal(canonical(short[0]!.toLowerCase() + short.slice(1)), canonical(long));
        console.log('fsx ok');
      }
    } finally { rmSync(long, { recursive: true, force: true }); }
  }
}
