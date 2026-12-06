# Contributor rules

## Layout

- `skills/kinesis/`: the skill. Installers copy only this folder, so everything the skill needs at run time lives here.
- `skills/kinesis/scripts/`: the CLI (`kinesis` launcher, `kinesis.ts`, `bootstrap.ts`, `src/`, `runtime/`, `package.json`, `bun.lock`).
- `dev/`: probes and checks. Not shipped.
- `docs/`: README images and demo. Not shipped.
- `.claude-plugin/`: plugin and marketplace manifests.
- `.antigravity-plugin/`: the Antigravity plugin manifest. `agy plugin install` reads it from the repo root.

## Rules

- One version in five places: `.claude-plugin/plugin.json` `version`, `.antigravity-plugin/plugin.json` `version`, SKILL.md `metadata.version`, `skills/kinesis/scripts/package.json` `version`, and the first version heading (`## X.Y.Z`) of CHANGELOG.md. Change all five together. An `## Unreleased` section above it holds changes not yet released.
- The skill explains any subject, so `skills/` never names a subject it was tried on. Add each new test subject to `dev/subjects.txt`, which is gitignored because the names can be private; `dev/check-skill.ts` fails on a match and skips the check when the file is absent.
- No symlinks under `skills/`. Codex drops them when it copies a plugin.
- SKILL.md frontmatter holds only `name`, `description`, `license`, `compatibility` and `metadata`.
- Keep SKILL.md and `references/` harness-neutral. Do not name one agent's tools there; put per-agent detail in `references/harnesses.md`.
- Write every command as `sh <skill>/scripts/kinesis …`. Never a fixed path to a clone, never without `sh` (`gh skill` and Codex copies lose the execute bit). Native Windows uses `& bun --no-env-file --config=NUL '<skill>\scripts\kinesis.ts' …` in PowerShell and `"<skill>\scripts\kinesis.cmd" …` in cmd (backslashes). Keep the flags in step across the `sh` launcher, `kinesis.cmd` and the check at the top of `kinesis.ts`, and keep `kinesis.cmd` stored with CRLF in git (`-text`).
- The CLI never writes into the skill folder: `bootstrap.ts` installs packages into `$KINESIS_DEPS`, else `$XDG_CACHE_HOME/kinesis/deps`, else `~/.cache/kinesis/deps` (`%LOCALAPPDATA%\kinesis\deps` on Windows). A local `bun install` in `skills/kinesis/scripts` is only for typechecking.
- Takes (`src/tts.ts`): write a new generation folder `audio/<id>/<gen>/`, then rename one pointer file (`audio/<id>.take` or `audio/<id>.failed`) over the old one. Never change a file of a generation or replace several files in place. Cleanup errors are logged, never thrown.
- License: MIT (`LICENSE`, SKILL.md `license`, `.claude-plugin/plugin.json` and `.antigravity-plugin/plugin.json` `license`).

## Before you commit

```sh
bun dev/check-skill.ts
cd skills/kinesis/scripts && bunx tsc --noEmit
```
