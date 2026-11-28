# kinesis

An OMP skill that turns a concept into a narrated, captioned, 3Blue1Brown-style explainer video. The agent writes a storyboard and one HTML scene per chapter. kinesis voices the narration with Fish Audio, renders the scenes in headless Chromium, mixes in a music bed, checks motion and voice, and publishes a 1080p MP4 with chapters.

![Chapter 1: slow start, fast rest](docs/images/hook.jpg)
![Chapter 2: summaries are made once and kept](docs/images/remember.jpg)
![Chapter 3: the cache fills in one go](docs/images/cost.jpg)

## Prerequisites

- Linux, macOS, WSL, or Windows 10/11 (native, PowerShell).
- [Bun](https://bun.sh) 1.4.4 or later. On Windows: `powershell -c "irm bun.sh/install.ps1 | iex"`.
- `ffmpeg` and `ffprobe` on `PATH`, built with libass. On Windows: `winget install Gyan.FFmpeg` or `choco install ffmpeg`.
- `git`.
- A [Fish Audio](https://fish.audio/app/developers) API key with API balance. App credits do not pay for the API.

## Install (for agents)

Run these steps in order. Do not print the API key.

Linux, macOS, or WSL:

```sh
git clone git@github.com:mgpai22/kinesis.git ~/dev/kinesis
cd ~/dev/kinesis
bun install
bunx playwright install chromium-headless-shell
bun run install-skill            # copies skill/ to ~/.omp/agent/skills/kinesis/
mkdir -p ~/.config/kinesis
printf 'FISH_API_KEY=%s\n' "$FISH_API_KEY" > ~/.config/kinesis/env
chmod 600 ~/.config/kinesis/env
```

Windows (PowerShell):

```powershell
git clone git@github.com:mgpai22/kinesis.git "$HOME\dev\kinesis"
cd "$HOME\dev\kinesis"
bun install
bunx playwright install chromium-headless-shell
bun run install-skill            # copies skill\ to $HOME\.omp\agent\skills\kinesis\
New-Item -ItemType Directory -Force "$HOME\.config\kinesis" | Out-Null
Set-Content -NoNewline -Encoding ascii "$HOME\.config\kinesis\env" "FISH_API_KEY=$env:FISH_API_KEY"
icacls "$HOME\.config\kinesis\env" /inheritance:r /grant:r "$($env:USERNAME):F"
```

Keep `-Encoding ascii`: PowerShell 5 can otherwise write a byte-order mark. The `icacls` line is optional; it limits the file to your account.

CAUTION: `install-skill` replaces the files in `~/.omp/agent/skills/kinesis/` (`%USERPROFILE%\.omp\agent\skills\kinesis\` on Windows). It writes the clone path into the installed `SKILL.md`, so any clone location works. On Windows it writes the absolute path with forward slashes (`C:/Users/you/dev/kinesis`), because cmd and PowerShell do not expand `~` in program arguments. Run it again after you pull.

Check the install with `bun run typecheck` and `bun kinesis.ts help`. If Chromium is missing, run `bunx playwright install chromium-headless-shell` from the clone.

## Use

In OMP: `/kinesis how KV caching works`, or ask for an explainer video of a concept. Add `--plain` for system diagrams.

The skill runs this pipeline:

```text
init → storyboard.json → terms (term audit gate) → scaffold → scenes → tts → render + audit → final
```

- **Term audit:** a fresh subagent lists every new term. `tts` refuses to run under 150 spoken words per term or with more than 3 proper nouns.
- **Voice:** Fish `s2.1-pro`, voice `1892a009ee39412b9eb6f6c9fc3b735a`. `{cue}` marks the word an animation starts on. Each take is transcribed and voiced again once if it differs from the script.
- **Audit:** flags static stretches, jumps, missed cues, caption overlap, and scene errors.
- **Music:** a piano and pad score made for each video, ducked under the voice.

![Motion audit](docs/images/audit.jpg)

Output goes to `~/Videos/kinesis/<slug>/<Title>.mp4` (`%USERPROFILE%\Videos\kinesis\…` on Windows), or `--out DIR`, or `$KINESIS_OUT` (`$env:KINESIS_OUT` in PowerShell).

## Windows notes

- Bun must be 1.4.4 or later (`bun upgrade`). Older Bun cannot talk to Chromium on Windows; `render` and `frame` stop with an upgrade message.
- `brief` prints paths double-quoted with forward slashes, so its commands paste into PowerShell, cmd, or Git Bash.
- Publishing replaces the `.mp4` by rename. Close the video in any player before you rerun `final` or `render`; a locked file fails after short retries.
- The symlink safety tests need Windows Developer Mode. Without it they are skipped.
- Captions use Segoe UI Semibold, which ships with Windows.

## Music

Set these in `storyboard.json`:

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

## Docs

- [skill/SKILL.md](skill/SKILL.md): workflow, narration markup, and every command.
- [skill/references/teaching.md](skill/references/teaching.md): the 13 teaching rules and the term audit.
- [skill/references/scenes.md](skill/references/scenes.md): the scene runtime API.
- [skill/references/3blue.md](skill/references/3blue.md): the default math style.
