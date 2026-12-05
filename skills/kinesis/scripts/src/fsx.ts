import { readFileSync, renameSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { resolve } from 'node:path';

// final pins the bytes of the work files its gates read (absolute path -> bytes, null for a missing file), so every
// gate sees the bytes final checked and compares, never a later edit.
export const pins = new Map<string, Buffer | null>();
// f's pinned bytes, else the file's; a file pinned as missing throws ENOENT like a missing file.
export function readPinned(f: string): Buffer {
  const p = pins.get(resolve(f));
  if (p === null) throw Object.assign(new Error(`ENOENT: no such file or directory, open '${f}'`), { code: 'ENOENT' });
  return p ?? readFileSync(f);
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
