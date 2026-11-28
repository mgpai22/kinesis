# Changelog

## 0.3.0

- Add `kinesis intake`: every video starts with clarifying questions. A fresh-context subagent on the lightest available model drafts them, always including one that asks the user to describe the depth in their own words. The agent asks the user each question word for word and records the replies with `intake <slug> answer`. A second light-model pass turns the answers into `work/depth.json`: what the viewer already knows, what to explain, cover, and skip, what may appear on screen, and the term budget. `terms` and `tts` refuse until `intake --check` passes, and changed answers make the profile stale.
- Make the term gate follow the depth profile: the auditor hears the script as the described viewer and ignores terms that viewer knows. The budget is 40 to 150 spoken words per new term and 3 to 15 proper nouns; the profile is part of the audit hash.
- Add `kinesis plan`, a chapter outline in `work/plan.json` that the user steers with `add`, `set`, `must`, `avoid`, `unmust`, `unavoid`, `move`, `rm`, `sync`, `done`, `import`, and `show`. Each storyboard chapter stores the hash of the entry it was written from, so changing an entry, including its per-chapter depth, marks only that chapter stale. `tts` refuses while a chapter is new, stale, or out of order. `brief` includes the chapter's plan entry and the video depth.
- Document the light-model choice per agent in `references/harnesses.md`.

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
- Support native Windows 10/11. PowerShell runs `& bun --no-env-file --config=NUL '<skill>\scripts\kinesis.ts'` directly, so no execution policy applies; `scripts/kinesis.cmd` (cmd) finds Bun on `PATH` or in `%USERPROFILE%\.bun\bin`, requires 1.4.4 or later, adds the same flags, and forwards `%*` without `call` or delayed expansion. It is stored with CRLF in git. `kinesis.ts` itself refuses to start under Bun older than 1.4.4, without `--no-env-file` and exactly one `--config` naming the null device (`/dev/null`; `NUL` or Git Bash's `nul` on Windows), or with `--env-file` or a preload, and prints the command to use. This check catches mistyped commands; Bun runs a preload before it, so the documented commands are the protection. Windows PowerShell 5.1 drops double quotes and empty values from arguments, and cmd cannot pass `"` beside `& | < > ^`; the docs send such titles to `storyboard.json`. Printed commands on Windows are PowerShell commands that run the current Bun, with single-quoted paths. Chapter ids, slugs and titles that would name a Windows device (`CON`, `NUL`, `COM1`, …) are refused on Windows and draw a warning elsewhere, and a drive-relative `C:demo` is a path. The package cache defaults to `%LOCALAPPDATA%\kinesis\deps`. Renames over a busy file retry briefly, `doctor` prints winget, choco and scoop fixes, and CI runs the checks, the probes and exact-argument tests from PowerShell 5.1, PowerShell 7 and cmd on `windows-latest`.
- Store each narration take once in its own folder, `audio/<id>/<gen>/`, and never change it. The file `audio/<id>.take` names the take in use, and replacing that one file is the only commit, so `render` never reads half of a take or the audio of one take with the words of another. Each commit gives every take folder not in use a `retired` file with the current time if it has none, and deletes a take only an hour after that time, so a running `stitch` keeps its files. Failed takes get their own folders under `audio/<id>/failed/`, and `audio/<id>.failed` names the newest. A lock folder lets one `tts` run at a time voice a chapter. Takes in the old layout move to the new one on the next `tts` run, without new voicing.

## 0.1.0

- Add the kinesis video CLI: storyboard, term audit gate, Fish Audio narration with word-timed cues and voice checks, scene rendering in headless Chromium, motion audit, captions, and 1080p publishing.
- Add the OMP skill and its install script.
- Add a music score made for each video: per-video seeds, chapter moods, and custom tracks.
- Add the README with examples and music options.
