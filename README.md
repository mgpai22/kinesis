# kinesis

An agent skill that turns a concept into a narrated, captioned, 3Blue1Brown-style explainer video. The agent writes a storyboard and one HTML scene per chapter. kinesis voices the narration with Fish Audio, renders the scenes in headless Chromium, mixes in a music bed, checks motion and voice, and publishes a 1080p MP4 with chapters.

## Demo

[Watch "How KV caching works"](docs/demo.mp4) (80 s, made with kinesis 0.5.0).

![Chapter 1: slow start, fast rest](docs/images/hook.jpg)
![Chapter 2: summaries are made once and kept](docs/images/remember.jpg)
![Chapter 3: the cache fills at once](docs/images/cost.jpg)

## Install

```sh
npx skills add mgpai22/kinesis -g
```

This puts the skill in `~/.agents/skills/kinesis` and symlinks it into `~/.claude/skills`. If you pick one agent, it may copy the skill straight into that agent's folder instead. `npx skills` needs Node 22.20 or later. The repo is private, so the installer uses your git or `gh` credentials.

Or tell your agent: `Install this skill for me: https://github.com/mgpai22/kinesis`

Pick one route per agent. Two routes give the agent the skill twice.

<details><summary>Claude Code</summary>

```text
/plugin marketplace add mgpai22/kinesis
/plugin install kinesis@kinesis
```

The plugin's skill is `/kinesis:kinesis`.
</details>

<details><summary>Codex</summary>

```sh
codex plugin marketplace add mgpai22/kinesis
codex plugin add kinesis@kinesis
```

Or in Codex: `$skill-installer` with repo `mgpai22/kinesis` and path `skills/kinesis`.
</details>

<details><summary>Cursor</summary>

Use `npx skills add mgpai22/kinesis -g`. Cursor plugins need a `.cursor-plugin` marketplace, which this repo does not ship.
</details>

<details><summary>Grok Build</summary>

```sh
grok plugin install mgpai22/kinesis --trust
```

Or `npx skills add mgpai22/kinesis -g -a grok`. Grok Bot, the Slack teammate app, is not a coding agent and cannot run this skill. Grok Build, the `grok` CLI, can.
</details>

<details><summary>OpenBot</summary>

OpenBot reads `~/.agents/skills`. Use `npx skills add mgpai22/kinesis -g`.
</details>

<details><summary>OMP</summary>

OMP reads `~/.agents/skills`, so `npx skills add mgpai22/kinesis -g` works. Or in OMP: `/marketplace add mgpai22/kinesis`, then `/marketplace install kinesis@kinesis`.

Upgrading from 0.1.0: first move the old copy out of `~/.omp/agent/skills/kinesis` (and any profile copy such as `~/.omp/profiles/<name>/agent/skills/kinesis`). OMP prefers that copy, and it calls a CLI path that no longer exists.
</details>

<details><summary>Antigravity (CLI <code>agy</code>, App, IDE)</summary>

```sh
agy plugin install https://github.com/mgpai22/kinesis
```

This puts the plugin in `~/.gemini/config/plugins/kinesis`. The CLI and the App read that folder.

For the IDE, or to install only the skill: `npx skills add mgpai22/kinesis -g -a antigravity`. It copies the skill to `~/.gemini/config/skills/kinesis`, the global skill folder of the CLI, the App and the IDE. The App and the IDE do not read `~/.agents/skills`. `agy` 1.5.16 and later does, so a plain `npx skills add mgpai22/kinesis -g` covers the CLI only.
</details>

<details><summary>Gemini CLI</summary>

Gemini CLI reads `~/.agents/skills` (from its docs; not tested here). Use `npx skills add mgpai22/kinesis -g`, or:

```sh
gemini skills install https://github.com/mgpai22/kinesis --path skills/kinesis
```
</details>

<details><summary>GitHub Copilot</summary>

```sh
gh skill install mgpai22/kinesis kinesis
```
</details>

<details><summary>OpenCode</summary>

OpenCode reads `~/.agents/skills` and `~/.claude/skills`. Use `npx skills add mgpai22/kinesis -g`.
</details>

<details><summary>Manual</summary>

```sh
git clone https://github.com/mgpai22/kinesis.git ~/src/kinesis
mkdir -p ~/.agents/skills ~/.claude/skills
ln -s ~/src/kinesis/skills/kinesis ~/.agents/skills/kinesis
ln -s ~/src/kinesis/skills/kinesis ~/.claude/skills/kinesis
```

Windows (PowerShell). A junction needs no administrator rights or Developer Mode:

```powershell
git clone https://github.com/mgpai22/kinesis.git "$HOME\src\kinesis"
New-Item -ItemType Directory -Force "$HOME\.agents\skills" | Out-Null
New-Item -ItemType Junction "$HOME\.agents\skills\kinesis" -Target "$HOME\src\kinesis\skills\kinesis"
```
</details>

## Requirements

| Needs | For |
|---|---|
| Linux, macOS, WSL, or Windows 10/11 | rendering and audio tools |
| [Bun](https://bun.sh) 1.4.4 or later. Windows: `powershell -c "irm bun.sh/install.ps1\|iex"` | the CLI |
| `ffmpeg` and `ffprobe` on `PATH`, built with libass. Windows: `winget install Gyan.FFmpeg` or `choco install ffmpeg` | encoding, mixing, burned-in captions |
| Chromium headless shell (`doctor --install` downloads it) | rendering scenes |
| A [Fish Audio](https://fish.audio/app/developers) API key with API balance | narration and voice checks. App credits do not pay for the API. |
| Network on first run | package install, Chromium download, Fish Audio |

## First run

Store the Fish key once. Do not print it.

Linux, macOS, or WSL:

```sh
mkdir -p ~/.config/kinesis
printf 'FISH_API_KEY=%s\n' "$FISH_API_KEY" > ~/.config/kinesis/env
chmod 600 ~/.config/kinesis/env
```

Windows (PowerShell):

```powershell
New-Item -ItemType Directory -Force "$HOME\.config\kinesis" | Out-Null
Set-Content -NoNewline -Encoding ascii "$HOME\.config\kinesis\env" "FISH_API_KEY=$env:FISH_API_KEY"
icacls "$HOME\.config\kinesis\env" /inheritance:r /grant:r "$($env:USERNAME):F"
```

Keep `-Encoding ascii`: PowerShell 5 can otherwise write a byte-order mark. The `icacls` line is optional; it limits the file to your account.

Then check the setup. `<skill>` is the installed skill folder, for example `~/.agents/skills/kinesis`.

```sh
sh <skill>/scripts/kinesis doctor            # one ok/FAIL line per check, with fix commands
sh <skill>/scripts/kinesis doctor --install  # also downloads the Chromium headless shell
```

On native Windows, run `kinesis.ts` with Bun in PowerShell and `kinesis.cmd` in cmd (Git Bash and WSL use `sh` as above):

```powershell
& bun --no-env-file --config=NUL '<skill>\scripts\kinesis.ts' doctor   # PowerShell: put every argument in single quotes
```

```bat
"<skill>\scripts\kinesis.cmd" doctor
```

Run the launcher through `sh`: some installers (`gh skill`, Codex `$skill-installer`) copy it without its execute bit. The first command installs the CLI's packages into `~/.cache/kinesis/deps` (or `$XDG_CACHE_HOME/kinesis/deps`, or `$KINESIS_DEPS`; `%LOCALAPPDATA%\kinesis\deps` on Windows), so the skill folder can stay read-only.

## Usage

Ask your agent:

```text
Make an explainer video of how KV caching works.
```

The agent first asks how deep the video should go, in your own words, and for a request that names a product or API, a few more questions. It then shows you a chapter plan to change before it writes anything.

Or type `/kinesis how KV caching works` where your agent supports slash commands (`/kinesis:kinesis` for the Claude Code plugin). Ask for `--plain` for diagrams of systems or agents. Output goes to `~/Videos/kinesis/<slug>/<Title>.mp4` (`%USERPROFILE%\Videos\kinesis\…` on Windows), or `--out DIR`, or `$KINESIS_OUT` (`$env:KINESIS_OUT` in PowerShell).

Text the viewer hears or reads follows the writing rules in [unslop.md](skills/kinesis/references/unslop.md). `tts`, `final` and `lesson` refuse the patterns a script can find, such as "delve" or dashes.

## How it works

```text
understand (for a repo: discover + audience question → area readers → merge + check → digest plan → pick a video) → init → intake (questions + depth) → plan (optional) → storyboard.json → terms (term audit gate) → scaffold → scenes → tts → render + audit → final
```

- **Discover (code repositories):** `discover <subject> --repo <folder|git URL|owner/repo>` reads the repository at a commit; it clones a URL once into its own cache, outside your workspace. It lists every folder and docs page, splits them into areas, and writes one prompt per area for a fresh subagent that maps the area from its code, not its README, checks the docs against the code, compares it with named rivals, and proposes start, how-to, inside and why topics. While that runs, the agent asks you one question: do you want to learn it as a user, a power user or a contributor, and what do you already know? `discover --merge --check` joins the areas into one dossier and confirms that every cited `path:line` holds its quoted text at that commit and that every folder is accounted for.
- **Digest:** `series <subject>` plans one 5 to 12 minute video of what matters for your audience, from the dossier's topics. You can pick it, the full series of videos, or videos from that series. The dossier lives in `<root>/_subjects/<subject>/` and serves many videos (`init --subject S --video digest`).
- **Intake:** every new video starts with a fixed question: you describe the depth in your own words, for example "the API at the request level, I write code". For a video made from a dossier, your answer to the audience question can stand in for it. For a request that names a product, API or workflow, a light model drafts up to four more questions. A light model turns your answers into `depth.json`, which sets what the viewer already knows, what may appear on screen, and how strict the term audit is. Projects made before intake keep the strict newcomer budget.
- **Plan:** `plan <slug> add|set|must|avoid|move|rm` edits a chapter outline in `plan.json`. Changing an entry marks only that chapter for rewriting, a new depth profile marks every chapter, and `tts` and `final` wait until they are rewritten.
- **Term audit:** a fresh subagent lists every new term for the viewer you described. `tts` refuses to run below the profile's words-per-term budget (40 to 150) or above its proper-noun limit (3 to 15).
- **Voice:** Fish `s2.1-pro`, voice `1892a009ee39412b9eb6f6c9fc3b735a`. `{cue}` marks the word an animation starts on. Each take is transcribed and voiced again once if it differs from the script. Each take is written once to its own folder under `audio/`, and a small pointer file names the take in use, so a render never mixes two takes.
- **Audit:** flags static stretches, jumps, missed cues, caption overlap, and scene errors.
- **Chapters:** with more than four chapters, the agent gives each chapter to its own subagent. [harnesses.md](skills/kinesis/references/harnesses.md) maps this to each agent.

![Motion audit](docs/images/audit.jpg)

Details: [SKILL.md](skills/kinesis/SKILL.md) (workflow, markup, commands), [teaching.md](skills/kinesis/references/teaching.md), [scenes.md](skills/kinesis/references/scenes.md), [3blue.md](skills/kinesis/references/3blue.md).

## Windows notes

- Bun must be 1.4.4 or later (`bun upgrade`). Older Bun cannot talk to Chromium on Windows, so `kinesis.cmd` and `kinesis.ts` refuse to start with it.
- PowerShell runs Bun itself, not a script, so the PowerShell execution policy does not apply. It needs `bun` on `PATH`, where the Bun installer puts it.
- `--no-env-file --config=NUL` is the Windows form of the `sh` launcher's flags: a `.env` or `bunfig.toml` in the current folder cannot change kinesis. `kinesis.cmd` adds them. `kinesis.ts` refuses to start without exactly these flags (one `--config`, the null device; no `--env-file` or preload) and prints the command to use. That check catches a mistyped command only: Bun runs a preload before kinesis starts, so the documented commands are the protection.
- Put each argument in single quotes in PowerShell. Windows PowerShell 5.1 reads an unquoted `01,02` as the numbers `1,2`.
- Windows PowerShell 5.1 drops double quotes and empty values from arguments, and joins a value that has a space and ends in `\` to the next argument. Set such a title in `storyboard.json` after `init`, and end no path with `\`. PowerShell 7.3 and later passes them unchanged.
- `kinesis.cmd` passes its arguments to Bun as cmd gave them. Quote for cmd: double quotes around spaces and `& | < > ^`, `\"` for a quote inside an argument, `%%` for `%` in a batch file. cmd cannot pass an argument that holds both `"` and one of `& | < > ^`; set such a title in `storyboard.json` after `init`.
- `brief` and the commands kinesis prints are PowerShell commands with the full path of the Bun that ran them: `& '<bun.exe>' --no-env-file --config=NUL '<skill>\scripts\kinesis.ts' …`, with every path in single quotes.
- Chapter ids, slugs and titles that would name a Windows device (`CON`, `PRN`, `AUX`, `NUL`, `COM0`-`COM9`, `LPT0`-`LPT9`, with any extension) are refused on Windows. On Linux and macOS kinesis warns, since the output may be copied to Windows.
- Publishing replaces the `.mp4` by rename. Close the video in any player before you rerun `final` or `render`; a locked file fails after short retries.
- The symlink safety tests need Windows Developer Mode. Without it they are skipped.
- Captions use Segoe UI Semibold, which ships with Windows.

## Music

A piano and pad score made for each video, ducked under the voice. Set these in `storyboard.json`:

| Field | Default | Effect |
|---|---|---|
| `music.enabled` | `true` | `false` turns music off |
| `music.volume` | `0.42` | music level before ducking |
| `music.seed` | slug hash | integer; picks key, piano sound, chords, pattern and tempo |
| `music.mood` | `calm` | mood for chapters without their own |
| chapter `mood` | `music.mood` | mood for that chapter; 2 s crossfade between chapters |
| `music.file` | none | your own track, looped or cut to fit; ignores seed and moods |

| Mood | Scale | Tempo (bpm) | Feel |
|---|---|---|---|
| `calm` | major | 56–66 | even arpeggio |
| `curious` | Lydian, suspended chords | 66–78 | sparse, unsettled |
| `tense` | natural minor | 72–86 | dense, low repeated bass |
| `resolve` | major, IV–I and V–I | 50–58 | slow, lands on the home chord |

```json
"music": { "volume": 0.35, "seed": 7 },
"chapters": [{ "id": "01-hook", "mood": "curious" }, { "id": "02-how", "mood": "calm" }, { "id": "03-cost", "mood": "tense" }]
```

## Quiz (opt-in)

A chapter may carry a `quiz`: questions that test the idea, not the wording. Without it nothing changes. With it, `lesson` writes one self-contained page, `<Title> - quiz.html`, beside the video: no player, no network, YouTube-style timestamps that open the video at the moment to rewatch.

![A predict card after Reveal: the frame before the cue, the answer, a self-grade checklist and a timestamp to rewatch](docs/images/lesson-quiz.jpg)

```json
{ "id": "02-combine", "narration": "Add the two waves {combine} and the peaks line up. {cancel} Shift one, and they cancel.",
  "quiz": [
    { "kind": "predict", "pause": "combine", "prompt": "What does the combined curve look like?", "answer": "Twice as tall, same shape.", "points": ["peaks add", "the shape stays"] },
    { "kind": "explain", "prompt": "Why does shifting one wave flatten the sum?", "points": ["a peak meets a trough", "equal and opposite heights add to zero"], "replay": "cancel" },
    { "kind": "apply", "prompt": "Two speakers play the same tone. Where in the room is it quiet?", "points": ["the paths differ by half a wavelength", "so a peak meets a trough"] },
    { "kind": "spot", "prompt": "Two waves cancel. What happened?", "options": [
      { "text": "Each point added to zero", "correct": true },
      { "text": "The waves destroyed each other", "why": "Both waves are still there; only their sum is flat.", "replay": "cancel" }] }
  ] }
```

| Kind | The learner | Fields |
|---|---|---|
| `predict` | sees the frame just before the `pause` cue and says what happens next | `pause`, `prompt`, `answer`; optional `points` |
| `explain` | answers a why question, then ticks the key points covered | `prompt`, `points`; optional `answer` |
| `apply` | reasons through a case the video did not show | `prompt`, `points`; optional `answer` |
| `spot` | picks among options whose wrong ones are common misconceptions | `prompt`, `options`: one `correct`, the others with `why` |

- `replay` (any card, any `spot` option) names a `{cue}`: the timestamp runs from that cue to the next one. Without it, the timestamp covers the chapter.
- `id` is optional and defaults to `<kind>-<n>`. Set it before you reorder or remove cards of one kind, or the learner's history moves to another card.
- Reviews are spaced per chapter and each review shows that chapter's next card. Progress stays in the browser.
- **Ask a question**, at the foot of each card, opens a box for a question about that card.
- **Copy for agent** copies answers, self-grades, picked misconceptions and questions, with chapter ids and cue names. Paste it to the agent that wrote the video.
- The page has a dark and a light theme. **System | Light | Dark** at the top picks one; System follows the OS.

`lesson` reads the work directory and the last render's timeline, so run it after `render`, or after `final --keep`:

```sh
sh <skill>/scripts/kinesis final <slug> --keep
sh <skill>/scripts/kinesis lesson <slug>
```

## Updating

- `npx skills`: `npx skills update`.
- GitHub CLI: `gh skill update kinesis`.
- Plugins (Claude Code, Codex, Grok Build, OMP): update the marketplace. Plugins update only when the version in `.claude-plugin/plugin.json` changes.
- Codex `$skill-installer`: it will not overwrite, so remove `~/.codex/skills/kinesis` first, then install again.
- Antigravity plugin: `agy plugin uninstall kinesis`, then install again.
- Gemini CLI: `gemini skills uninstall kinesis`, then install again.
- Manual: `git pull` in the clone.

The CLI installs a fresh package set in its cache by itself when `package.json` or `bun.lock` changes.

## Development

```text
skills/kinesis/            the skill; the only folder installers copy
  SKILL.md, references/
  scripts/kinesis          launcher (kinesis.cmd on Windows); scripts/kinesis.ts is the CLI
dev/                       probes and checks, not shipped (see dev/README.md)
docs/                      README images and demo, not shipped
.claude-plugin/            plugin and marketplace manifests
.antigravity-plugin/       Antigravity plugin manifest
```

Before you commit:

```sh
bun dev/check-skill.ts
cd skills/kinesis/scripts && bun install && bunx tsc --noEmit   # local node_modules for types only; the CLI uses its cache
```

Contributor rules are in [AGENTS.md](AGENTS.md). Changes are in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
