# dev/

Checks and probes for working on kinesis. Nothing here ships: installers copy only `skills/kinesis/`. CI (`.github/workflows/check.yml`) runs every one of them.

| File | What it checks | Run it with | Runs on |
|---|---|---|---|
| `check-skill.ts` | SKILL.md frontmatter, the one version in five places, no symlinks under `skills/`, no fixed clone path, and no test subject named in `skills/` | `bun dev/check-skill.ts` | any OS |
| `cli-probe.ts` | offline CLI behaviour on throwaway work folders: takes, captions, cues, drafts, intake and term hashes, final's voice check, and discover, series and init on local git repositories, a `file://` clone included. Needs ffmpeg, git and Playwright Chromium | `bun dev/cli-probe.ts` | any OS |
| `seek-probe.ts` | `runtime/runtime.js` gives the same frame for the same time in any seek order | `bun dev/seek-probe.ts` | any OS |
| `install-smoke.sh` | the `sh` launcher from a read-only 0644 copy, two first runs at once on an empty dependency cache, then `doctor` | `sh dev/install-smoke.sh` (`CHROMIUM=1` also installs Chromium) | Linux, macOS, Git Bash |
| `win-args.ps1` | the two Windows routes, PowerShell straight to `kinesis.ts` and `kinesis.cmd` from cmd: titles with shell metacharacters arrive exactly, the Bun flags are enforced, and a project `.env` or `bunfig.toml` has no effect | `& dev/win-args.ps1` | Windows only |

`win-args.ps1` has no Linux twin on purpose. It tests the PowerShell and cmd launchers, which exist only on Windows. On Linux and macOS, the `sh` launcher is covered by `install-smoke.sh` and `cli-probe.ts`.

## Test subjects

`dev/subjects.txt` is a local, gitignored list of the subjects kinesis was tried on, one name per line. `check-skill.ts` fails if `skills/` names any of them, and prints only the file and line, so the private names stay out of logs. It skips that check when the file is absent, as it is in CI.
