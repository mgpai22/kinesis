# Changelog

## 0.2.0

- License the project under MIT.
- Move the skill to `skills/kinesis/`, with the CLI in `skills/kinesis/scripts/`, so `npx skills`, `gh skill` and plugin installers copy one folder that works on its own.
- Add `scripts/kinesis`, a POSIX sh launcher that finds its own folder through symlinks and requires Bun 1.4.4 or later. It runs Bun with `--no-env-file --config=/dev/null`, so a `.env` or `bunfig.toml` in the current project cannot change kinesis settings or preload code. Docs and printed commands run it as `sh <skill>/scripts/kinesis`, since `gh skill` and Codex copies drop the execute bit.
- Add a bootstrap step: on first run, and again when `package.json` or `bun.lock` changes, the CLI installs its locked packages into a per-lock folder under `~/.cache/kinesis/deps` (`$XDG_CACHE_HOME`, `$KINESIS_DEPS`). The skill folder can be read-only, and concurrent first runs wait on one install.
- Add `kinesis doctor`: checks Bun, ffmpeg with libass, ffprobe, the Chromium headless shell (`--install` downloads it), the Fish key and Fish reachability, and prints fix commands.
- Make SKILL.md work in any agent: `<skill>` paths, plain subagent wording, and `references/harnesses.md` for per-agent tools.
- Add `.claude-plugin/` plugin and marketplace manifests for Claude Code, Codex, Grok Build, Copilot and OMP.
- Add `.antigravity-plugin/plugin.json`, so `agy plugin install https://github.com/mgpai22/kinesis` installs kinesis for the Antigravity CLI and App, and document `~/.gemini/config/skills` for the IDE.
- Add CI and `dev/check-skill.ts`: frontmatter, one version everywhere, and a typecheck.
- Remove `install-skill`; the clone path no longer goes into SKILL.md.
- Support native Windows 10/11. `scripts/kinesis.cmd` is the launcher for PowerShell and cmd: it finds Bun on `PATH` or in `%USERPROFILE%\.bun\bin`, requires 1.4.4 or later, and runs Bun with `--no-env-file --config=NUL`. Printed commands on Windows use `bun --no-env-file --config=NUL "<path>/kinesis.ts"`, which runs in PowerShell, cmd and Git Bash. The package cache defaults to `%LOCALAPPDATA%\kinesis\deps`. Renames over a busy file retry briefly, `doctor` prints winget, choco and scoop fixes, and CI runs the checks and probes on `windows-latest`.

## 0.1.0

- Add the kinesis video CLI: storyboard, term audit gate, Fish Audio narration with word-timed cues and voice checks, scene rendering in headless Chromium, motion audit, captions, and 1080p publishing.
- Add the OMP skill and its install script.
- Add a music score made for each video: per-video seeds, chapter moods, and custom tracks.
- Add the README with examples and music options.
