// Repo checks the skill installers do not make: SKILL.md frontmatter against the Agent Skills spec
// (https://agentskills.io/specification), one version in every place, no symlinks and no
// machine-specific path under skills/.
// Usage: bun dev/check-skill.ts
import fs from 'node:fs';
import path from 'node:path';

const repo = path.join(import.meta.dir, '..');
const skills = path.join(repo, 'skills');
const errors: string[] = [];
const fail = (m: string) => errors.push(m);
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8');

const SPEC_FIELDS: Record<string, true> = { name: true, description: true, license: true, compatibility: true, metadata: true, 'allowed-tools': true };
const versions: Record<string, unknown> = {};
for (const name of fs.readdirSync(skills)) {
  const rel = `skills/${name}/SKILL.md`;
  if (!fs.existsSync(path.join(repo, rel))) { fail(`${rel}: missing`); continue; }
  const m = read(rel).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) { fail(`${rel}: no YAML frontmatter`); continue; }
  const fm = Bun.YAML.parse(m[1]!) as Record<string, unknown>;
  for (const k of Object.keys(fm)) if (!SPEC_FIELDS[k]) fail(`${rel}: field "${k}" is not in the spec`);
  const n = fm.name;
  if (n !== name) fail(`${rel}: name "${n}" must equal the folder name "${name}"`);
  if (typeof n !== 'string' || n.length > 64 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(n)) fail(`${rel}: name must be 1-64 of a-z, 0-9 and single inner hyphens`);
  const d = fm.description;
  if (typeof d !== 'string' || !d.trim() || d.length > 1024) fail(`${rel}: description must be 1-1024 characters (has ${typeof d === 'string' ? d.length : typeof d})`);
  if ('compatibility' in fm && (typeof fm.compatibility !== 'string' || !fm.compatibility || fm.compatibility.length > 500)) fail(`${rel}: compatibility must be 1-500 characters`);
  const meta = fm.metadata;
  if (meta !== undefined && (typeof meta !== 'object' || meta === null || Object.values(meta).some(v => typeof v !== 'string'))) fail(`${rel}: metadata must map strings to strings`);
  if (name === 'kinesis') versions[`${rel} metadata.version`] = (meta as Record<string, unknown> | undefined)?.version;
}

versions['.claude-plugin/plugin.json version'] = JSON.parse(read('.claude-plugin/plugin.json')).version;
versions['.antigravity-plugin/plugin.json version'] = JSON.parse(read('.antigravity-plugin/plugin.json')).version;
versions['skills/kinesis/scripts/package.json version'] = JSON.parse(read('skills/kinesis/scripts/package.json')).version;
versions['CHANGELOG.md first version heading'] = read('CHANGELOG.md').match(/^## \[?v?(\d+\.\d+\.\d+[^\]\s]*)/m)?.[1];
if (new Set(Object.values(versions)).size !== 1 || Object.values(versions).some(v => typeof v !== 'string')) {
  fail(`versions differ:\n${Object.entries(versions).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`);
}

// Installers copy skills/ as files; a symlink breaks on Windows and in copies that do not follow links.
// node_modules is gitignored, installed per machine, and holds its own links, so it is skipped.
// The skill explains any subject, so it never names one it was tried on. dev/subjects.txt lists those names, one a line.
// It is gitignored because the names can be private, so a failure gives only the file and line, never the name; without
// the list this check is skipped. A name matches where no letter, digit or underscore touches it, so C++ and
// @scope/pkg match as written.
const subjectsFile = path.join(repo, 'dev', 'subjects.txt');
const subjects = (fs.existsSync(subjectsFile) ? fs.readFileSync(subjectsFile, 'utf8') : '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
const namePattern = (names: string[]) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
{
  const p = namePattern(['C++', '@scope/test', 'fd']);
  if (![' in C++.', '(@scope/test)', 'use FD now'].every(t => p.test(t)) || ['fdisk', 'C++x', 'x@scope/testing'].some(t => p.test(t))) fail('dev/check-skill.ts: the subject name pattern is broken');
}
const subjectName = subjects.length ? namePattern(subjects) : null;
const walk = (dir: string) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name), rel = path.relative(repo, p);
    if (e.name === 'node_modules') continue;
    if (e.isSymbolicLink()) fail(`${rel}: symlink`);
    else if (e.isDirectory()) walk(p);
    else {
      const text = fs.readFileSync(p, 'utf8');
      if (text.includes('~/dev/kinesis')) fail(`${rel}: contains ~/dev/kinesis`);
      if (subjectName) text.split('\n').forEach((l, i) => { if (subjectName.test(l)) fail(`${rel}:${i + 1}: names a test subject listed in dev/subjects.txt; keep the skill generic`); });
    }
  }
};
walk(skills);

// gh skill and Codex copies drop the launcher's execute bit, so docs must run it through sh.
// Native Windows: PowerShell runs & bun --no-env-file --config=NUL '<skill>\scripts\kinesis.ts' (printed commands put
// Bun's full path in place of bun), cmd runs "<skill>\scripts\kinesis.cmd". Backslashes, and never the extensionless sh script.
const docs = ['README.md', 'AGENTS.md', 'skills/kinesis/SKILL.md', ...fs.readdirSync(path.join(skills, 'kinesis', 'references')).map(f => `skills/kinesis/references/${f}`)];
for (const rel of docs) {
  read(rel).split('\n').forEach((l, i) => {
    const at = `${rel}:${i + 1}:`;
    if (/(?<!sh )<skill>\/scripts\/kinesis /.test(l)) fail(`${at} run the launcher as sh <skill>/scripts/kinesis`);
    if (/<skill>\/scripts\/kinesis\.|<skill>\\scripts\\kinesis(?![.\w])/.test(l)) fail(`${at} on Windows write <skill>\\scripts\\kinesis.ts or kinesis.cmd, with backslashes`);
    if (/kinesis\.ps1/.test(l)) fail(`${at} kinesis.ps1 is gone; PowerShell runs & bun --no-env-file --config=NUL '<skill>\\scripts\\kinesis.ts'`);
    if (/(?<!--no-env-file --config=NUL ')<skill>\\scripts\\kinesis\.ts/.test(l)) fail(`${at} write --no-env-file --config=NUL '<skill>\\scripts\\kinesis.ts'`);
    if (/(?<!")<skill>\\scripts\\kinesis\.cmd(?!")/.test(l)) fail(`${at} write "<skill>\\scripts\\kinesis.cmd" in double quotes`);
  });
}
// cmd misreads labels in a batch file with bare LF line endings. gh skill writes the git blob's bytes, not a checkout,
// so the blob itself must hold CRLF: .gitattributes marks the launcher -text, and this reads the staged blob.
{
  const rel = 'skills/kinesis/scripts/kinesis.cmd';
  const blob = Bun.spawnSync(['git', 'cat-file', 'blob', `:${rel}`], { cwd: repo }).stdout.toString();
  if (!blob || /(?<!\r)\n/.test(blob)) fail(`${rel}: the git blob needs CRLF line endings (git add it with the -text attribute)`);
  if (/(?<!\r)\n/.test(read(rel))) fail(`${rel}: needs CRLF line endings`);
}

if (errors.length) {
  console.error(errors.map(e => `FAIL ${e}`).join('\n'));
  process.exit(1);
}
console.log(`ok skills/: frontmatter, version ${Object.values(versions)[0]}, no symlinks, no ~/dev/kinesis, ${subjects.length ? `no test subject named (${subjects.length} listed)` : 'no dev/subjects.txt, subject check skipped'}`);
