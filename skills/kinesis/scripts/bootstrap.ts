// Installs the locked dependencies into a writable cache on first run and after package.json or bun.lock change.
// kinesis.ts imports this before anything that needs a dependency, then loads them from DEPS by absolute path.
// The skill folder itself may be read-only or replaced on update (gh skill, plugin caches), so nothing is written there.
// Cache: $KINESIS_DEPS, else $XDG_CACHE_HOME/kinesis/deps, else ~/.cache/kinesis/deps (Windows: %LOCALAPPDATA%\kinesis\deps);
// one folder per lock hash.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const STALE_MS = 10 * 60_000;
const src = import.meta.dir;
const key = createHash('sha256').update(readFileSync(join(src, 'package.json'))).update(readFileSync(join(src, 'bun.lock'))).digest('hex').slice(0, 16);
const cache = process.platform === 'win32' ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local') : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
// Absolute, so createRequire accepts it even when KINESIS_DEPS is relative (resolved against the current directory).
const root = resolve(process.env.KINESIS_DEPS || join(cache, 'kinesis', 'deps'));
export const DEPS = join(root, key);
const keyFile = join(DEPS, '.kinesis-install-key'), lock = `${DEPS}.lock`;
const ready = () => { try { return readFileSync(keyFile, 'utf8').trim() === key; } catch { return false; } };
const fail = (msg: string): never => { console.error(`[kinesis] ERROR: ${msg}`); process.exit(1); };

if (!ready()) {
  try { mkdirSync(root, { recursive: true }); } catch (e) {
    fail(`cannot create the dependency cache ${root} (${(e as Error).message}); set KINESIS_DEPS to a writable directory`);
  }
  // Only one process installs; the others wait for its key file. mkdir is atomic, so it is the lock.
  let owned = false;
  for (let waited = false; !ready(); waited = true) {
    try { mkdirSync(lock); owned = true; break; } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') fail(`cannot lock ${lock}: ${(e as Error).message}`);
    }
    let age = 0;
    try { age = Date.now() - statSync(lock).mtimeMs; } catch { continue; }
    if (age > STALE_MS) fail(`another kinesis install has held ${lock} for over 10 minutes; if none is running, remove that folder and retry`);
    if (!waited) console.error('[kinesis] waiting for another kinesis process to install dependencies');
    Bun.sleepSync(250);
  }
  if (owned) {
    const unlock = () => rmSync(lock, { recursive: true, force: true });
    try {
      if (!ready()) {
        console.error(`[kinesis] installing dependencies into ${DEPS} (bun install --frozen-lockfile --production)`);
        rmSync(DEPS, { recursive: true, force: true });
        mkdirSync(DEPS);
        for (const f of ['package.json', 'bun.lock']) copyFileSync(join(src, f), join(DEPS, f));
        // stdout goes to stderr too, so commands that print data (brief) keep a clean stdout.
        const r = spawnSync(process.execPath, ['install', '--frozen-lockfile', '--production'], { cwd: DEPS, stdio: ['ignore', 2, 2] });
        if (r.status !== 0) {
          unlock(); // process.exit skips finally
          fail(`bun install failed in ${DEPS} (exit ${r.status ?? r.signal}); rerun the same command to retry, or run that bun install there to see why`);
        }
        writeFileSync(keyFile, key + '\n'); // written last: its presence means the install finished
      }
    } finally {
      unlock();
    }
  }
}
