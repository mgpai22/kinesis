import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--dry-run')) {
  throw new Error('Usage: bun scripts/install-skill.ts [--dry-run]');
}
const dryRun = args.includes('--dry-run');
const repo = resolve(import.meta.dir, '..');
const source = join(repo, 'skill');
const target = join(homedir(), '.omp/agent/skills/kinesis');
// SKILL.md names the CLI as ~/dev/kinesis; point it at wherever this repo is cloned.
// On Windows cmd and PowerShell do not expand '~' in bun's arguments: write the absolute path, with forward slashes.
const repoPath = process.platform === 'win32' ? repo.replaceAll('\\', '/')
  : repo.startsWith(homedir() + '/') ? '~' + repo.slice(homedir().length) : repo;
console.log(`CAUTION: this replaces matching files in ${target}.`);
if (dryRun) {
  console.log(`[kinesis] Would write ${join(target, 'SKILL.md')} (CLI path ${repoPath})`);
  console.log(`[kinesis] Would copy ${join(source, 'references')} to ${join(target, 'references')}`);
} else {
  await mkdir(target, { recursive: true });
  const skill = (await readFile(join(source, 'SKILL.md'), 'utf8')).replaceAll('~/dev/kinesis', repoPath);
  await writeFile(join(target, 'SKILL.md'), skill);
  await cp(join(source, 'references'), join(target, 'references'), { recursive: true, force: true });
  console.log(`[kinesis] Wrote ${target} (CLI path ${repoPath})`);
}
