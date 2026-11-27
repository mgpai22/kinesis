import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function fishKey(): string {
  const exported = process.env.FISH_API_KEY?.trim();
  if (exported) return exported;
  try {
    const lines = readFileSync(join(homedir(), '.config/kinesis/env'), 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const value = line.startsWith('FISH_API_KEY=') ? line.slice(13).trim() : !line.includes('=') ? line : '';
      const unquoted = value.replace(/^(['"])(.*)\1$/, '$2').trim();
      if (unquoted) return unquoted;
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  throw new Error('FISH_API_KEY not set: export it or put FISH_API_KEY=… in ~/.config/kinesis/env');
}
