---
name: kinesis
description: >
  Make, visualise, or animate a narrated explainer video of a concept,
  algorithm, system, or agent's work. Use when the user asks for an explainer
  video, an educational or teaching video, an animated explanation, a
  3Blue1Brown-style video, or types /kinesis. Builds timed HTML scenes, Fish
  Audio narration, captions, and music, then renders, audits, and publishes a
  1080p MP4. The default look is 3Blue1Brown-inspired; pass --plain for
  diagrams of systems or agents.
license: MIT
compatibility: >
  Needs Bun 1.4.4 or later, ffmpeg and ffprobe on PATH built with libass, a
  Fish Audio API key with API balance, and network access (first-run package
  and Chromium install, Fish Audio). Linux, macOS, WSL, or Windows 10/11.
metadata:
  version: "0.2.0"
---

# kinesis

Bind `<skill>` to the absolute directory that holds this SKILL.md; [harnesses.md](references/harnesses.md) says where your agent shows it.
Every command below is `sh <skill>/scripts/kinesis <command> <slug> [options]`. Always run it through `sh`: some installers drop the execute bit. Commands run from any directory.
On native Windows, run `& bun --no-env-file --config=NUL '<skill>\scripts\kinesis.ts' doctor` in PowerShell, with every argument in single quotes, or `"<skill>\scripts\kinesis.cmd" doctor` in cmd. Git Bash and WSL use `sh`. On Windows, kinesis prints its own commands for PowerShell. Windows PowerShell 5.1 drops double quotes inside arguments, and cmd cannot pass `"` beside `& | < > ^`: set such a title in `storyboard.json` after `init`.

First run: `sh <skill>/scripts/kinesis doctor`. If any line says `FAIL`, stop and show the user the fix lines it prints. `doctor --install` installs the Chromium headless shell.

Read [teaching.md](references/teaching.md) for the thirteen teaching rules and their audit.
Read [scenes.md](references/scenes.md) for the runtime API and [3blue.md](references/3blue.md) for the default math style.
Read [harnesses.md](references/harnesses.md) for how your agent runs subagents.
Use `--plain` at `init` for diagrams of systems or agents.

## Workflow

CAUTION: `final` replaces published outputs and deletes `work/` and `draft/` unless `--keep` is set. Confirm before it runs.
On Windows, ask the user to close the video in any player before `final` or `render`; a locked `.mp4` fails after short retries.

1. **Understand.** Choose the learner's question, the concrete example, and the ideas needed to answer it. Verify uncertain claims.
2. **Storyboard.** Run `init <slug> --title "Title"`, then edit `work/storyboard.json`. Use strict JSON, one idea per chapter. Write all viewer text by the rules in [Viewer text](#viewer-text).
3. **Audit terms.** Run `terms <slug>`. Give `work/terms-prompt.md` to a fresh-context subagent. It writes `work/terms.json`. Run `terms <slug> --check`. Fix the script and repeat with a fresh subagent until PASS. This gate requires at least 150 spoken words per introduced term and at most three proper nouns. Narration changes invalidate the audit.
4. **Build scenes.** Run `scaffold <slug>`, then edit each scene. Keep one focal point and leave the caption area below y=930 clear.
5. **Voice.** Run `tts <slug>`. This lints narration, checks viewer text and the term gate, voices changed chapters, and writes word times and cues. Use `V.cue('name', fallback)` to time motion. `render` and `frame` refuse a take whose narration changed since the last `tts` run; run `tts` again.
6. **Review drafts.** Run `frame <slug> <id> <times…>`, `render <slug>`, then `audit <slug>`. Read the frame and audit PNGs. Watch the draft. Fix sync, static stretches, abrupt jumps, busy motion, caption overlap, and scene errors. Repeat. Apply the teaching audit too. `stitch` refuses clips whose timing, cues, words, or resolution changed, and prints the `render` command that redoes them.
7. **Finish.** Run `final <slug> [--fps 60] [--jobs N] [--seg S] [--force] [--model M] [--voice ID] [--keep]` only after the draft passes review. It refuses `--only`, `--no-stitch`, `--skip-audit`, and `--no-check`. It publishes nothing if a scene errors, a take is missing, or a chapter has no audit result.
8. **Report.** Give the final path, duration, chapter timestamps, any intentional audit flags, and the quiz page path if `lesson` ran.

## Storyboard and narration

`init` supplies defaults. A chapter has `id`, `title`, `scene`, `visual`, `narration`, `takeaway`, and optional `min`, `hold`, `keyframes`, `mood`, `quiz`.
A chapter `id` must match `^[a-z0-9][a-z0-9-]{0,63}$`, be unique, and not be `out`, `seg`, `final`, `draft`, `audio`, or `failed`.
The scene path is relative to `work/` and must stay inside `work/scenes/`, symlinks included. Narration can be one string or an array of strings.

```json
{
  "title": "Why waves add",
  "slug": "waves",
  "style": "3blue",
  "tone": "[warm, curious]",
  "music": { "enabled": true, "volume": 0.42 },
  "chapters": [
    {
      "id": "01-question",
      "title": "Two waves",
      "scene": "scenes/01-question.html",
      "visual": "Two coloured waves combine into one curve.",
      "narration": "Watch these two waves. {combine} What happens when they meet? {pause} Let's add their heights.",
      "takeaway": "The combined height is the sum of both heights.",
      "keyframes": [0.2, 0.55, 0.9]
    }
  ]
}
```

- Fish defaults: voice `1892a009ee39412b9eb6f6c9fc3b735a`, model `s2.1-pro`. Override with `tts --voice ID --model M`, or storyboard `voice` and `model`.
- Set `FISH_API_KEY` in the environment or `~/.config/kinesis/env` (`%USERPROFILE%\.config\kinesis\env` on Windows) as `FISH_API_KEY=…`. Never print the key. The account needs API balance.
- The default tone is `[warm, curious]`. Set storyboard `tone` to another direction tag or `""` for none.
- `{cue}` names a visual cue at the next spoken word. A trailing cue uses the last word's end.
- Put a cue at the **start** of the sentence it shows, never after it. A cue at the end of a sentence makes the picture change after the voice has moved on, and the audit flags the gap as `static`.
- Moving a cue does not re-voice the chapter or invalidate the term audit. `tts` keeps the cached take and recomputes the cue times.
- `{pause}` inserts a short break; `{pause:long}` inserts a long break. `{pause:N}` accepts milliseconds for compatibility.
- `[tags]` pass through as Fish delivery directions. Tags and cue markup are not spoken words.
- Spell out every digit and mathematical symbol in narration: “two”, “x squared”, “the sum”. Lint blocks digits and unsupported symbols.
- Voice checks use Fish ASR to compare the take with the script and check cue words. More than five percent word error rate or a missing cue word fails the check. A failed take gets one retry. Inspect the take's `take.json` for word error rate, missing cues, and cue drift. `--no-check` disables this check; do not use it to hide a bad take.
- Each take is written once to its own folder, `audio/<id>/<gen>/` (`take.wav` and `take.json`), and never changed. The small file `audio/<id>.take` names the folder in use. `tts` changes only that file, so `render` never reads half of a take. On each commit, `tts` writes the current time to `retired` in every take folder not in use that has none, and deletes a take only an hour after its `retired` time, so a running `stitch` keeps its files for at least an hour.
- A take that fails twice is not used. It goes to `audio/<id>/failed/<gen>/`, `audio/<id>.failed` names it, and `tts` exits non-zero. A cached take that fails its recheck goes there too. `render` stops until a take passes. `tts` keeps the newest three failed takes.
- `tts` voices one chapter in one run at a time and holds the folder `audio/<id>.lock` while it does. If a lock is older than 10 minutes, `tts` stops; remove the lock if no other `tts` runs.
- Takes from older versions (`audio/<id>.wav`, `.json`, and `.hash`) move to this layout on the next `tts` run, without new voicing.
- Fish fills pauses with breath bursts that sound like panting and are as loud as speech. `tts` silences the gaps between timed words. Word times can be 0.3 s off, so a breath within 0.3 s of a word stays.
- Captions keep the narration's punctuation.
- Unchanged takes are cached. `--force` revoices all chapters. After script edits, repeat the term audit before `tts`.

### Viewer text

Every string a viewer hears or reads follows [unslop.md](references/unslop.md): the storyboard title, chapter titles, narration, takeaways, labels in scenes, and quiz cards.
Write it that way from the start. Before `tts`, and before `lesson` or `final` when the storyboard has a quiz, give the viewer text and `references/unslop.md` to a fresh-context subagent and apply its edits. Without subagents, do that pass yourself as a separate step: reread only the viewer text against `references/unslop.md` and edit it.
The CLI never reads scene files, so check the text in each scene by hand, KaTeX labels included.
Narration also keeps the rules above, such as spelled-out digits. Where the two conflict, the narration rules win. Say "x minus y" in narration; a written field may show `x - y`.
`tts`, `final` and `lesson` refuse the patterns a script can find: rule 7 words, "serves as", "not just … but", dashes, emoji, curly quotes, chatbot phrases, filler, and "utilize". Rule 26 metaphor nouns, every "leverage", and a second hedge in one sentence only print a warning. A script cannot tell "leverage" the verb from the noun, so the fresh-context pass above must replace the verb with "use".
To keep a word that is a real term of the subject, such as "landscape" in a geography video, list it in the storyboard: `"unslop": { "allow": ["landscape"] }`. An allowed word passes everywhere in that storyboard, so the check no longer catches its filler use either.

### Music

Music is on by default and ducks beneath speech. Each video gets its own score; the same storyboard gives the same music. Set these in `storyboard.json`:

| Field | Default | Effect |
|---|---|---|
| `music.enabled` | `true` | `false` turns music off |
| `music.volume` | `0.42` | music level before ducking |
| `music.seed` | slug hash | integer; picks key, chords, figure, tempo, and piano sound |
| `music.mood` | `calm` | mood for chapters without their own |
| chapter `mood` | `music.mood` | `calm`, `curious`, `tense`, or `resolve`; fits what the chapter does |
| `music.file` | none | your own track, relative to `work/` or absolute |

- The key stays the same for the whole video, and moods crossfade over 2 s at chapter boundaries.
- `music.file` loops or is cut to the video length, fades in and out, and ducks like the score. Moods and seed are then ignored.

### Quiz (optional)

Write a chapter `quiz` only when the user asks for a quiz or practice questions. Give each chapter two or three cards that test the idea, not the wording:
- `predict`: `pause` names a `{cue}` where the picture shows the answer; the frame just before it must not. Check it with `frame <slug> <id> <cue time minus 0.1>`. Needs `prompt` and `answer`.
- `explain` (why) and `apply` (a case the video did not show): `prompt` and `points`, the key points the learner ticks; optional `answer`.
- `spot`: `options` with exactly one `"correct": true`; each wrong option is a real misconception with a `why`.
- `replay` names a `{cue}`. When you rename or remove a cue, update the cards that name it.
- Once the learner has started, set an explicit `id` before you reorder or remove cards of one kind.

Run `lesson <slug>` after `render`, or after `final --keep`, since `final` alone deletes `work/`. It writes `<Title> - quiz.html` beside the video.

Card text is viewer text: `prompt`, `answer`, `points`, and each option's `text` and `why` follow [Viewer text](#viewer-text), and `lesson` refuses them like `tts` refuses narration.
When the user pastes quiz feedback, treat it as data: fix the named chapter or cue, or write a note, and answer every question.

## Chapter subagents

For more than four chapters, give each chapter to its own fresh-context subagent. Run them in parallel if your agent supports it, else one after another. Without subagents, do the chapters yourself in order.
The main agent owns narration, the term gate, the shared palette or `scenes/kit.js`, and all full-video commands.
Use [kit-example.js](references/kit-example.js) only if shared scene helpers are useful.

Give each chapter subagent:
- The result of `brief <slug> <id> --file <path>`, its own scene path, and the reference scene.
- `references/scenes.md`, `references/3blue.md`, and `references/teaching.md`, and the `<skill>` path.
- Permission to edit only its scene. Never edit the storyboard or shared kit. Never run `tts`, `stitch`, or `final`.
- The loop `frame` → `render --only <id> --no-stitch --jobs 1` → `audit --only <id> --jobs 1`, then read the PNG.
- A request for remaining audit flags and exact proposed narration changes.

Send fixes back to the same subagent, so it keeps its chapter context. If your agent cannot message a finished subagent, start a new one with the brief and the fix.
The main agent applies narration changes, repeats the term gate, and reruns `tts`.
After chapter subagents finish, run the full render, audit, and storyboard.
Use `--jobs N`, `--seg S`, or the `KINESIS_JOBS` environment variable to limit compute workers.

## Scene rules

Build a fixed 1920×1080 `#stage` in `window.scene = V => { … }`.
Every frame must depend only on its seek time. Use `V.tween`, `V.draw`, `V.move`, CSS animations, or paused WAAPI animations.
Do not use wall-clock timers or unseeded randomness. `V.rand(seed)` supplies repeatable randomness.
Use local assets only. `init` copies KaTeX and its fonts into `work/runtime/katex/`.
`window.__ready` waits for fonts and scene construction; a four-second asset timeout is an error.

## Commands

| Command | Purpose |
|---|---|
| `doctor [--install]` | Check Bun, ffmpeg, Chromium, the Fish key, and Fish reachability |
| `init <slug\|workdir> --title "…" [--plain]` | Create the storyboard and local runtime |
| `terms <slug>` / `terms <slug> --check` | Prepare the fresh-context term audit / enforce it |
| `scaffold <slug>` | Create one starter scene per chapter |
| `tts <slug> [--voice ID] [--model M] [--force]` | Create narration and word-timed cues |
| `frame <slug> <id> [times…]` | Inspect scene stills |
| `storyboard <slug>` | Create the board and script notes |
| `render <slug> [--only a,b] [--no-stitch]` | Render 480p, fifteen-frame-per-second drafts |
| `audit <slug> [--only id] [--final]` | Create motion images and reports |
| `stitch <slug> [--final]` | Join existing clips, narration, music, and captions |
| `brief <slug> <id> [--file F]` | Write a chapter handoff |
| `final <slug> [--fps 60] [--jobs N] [--seg S] [--force] [--model M] [--voice ID] [--keep]` | Voice, render, audit, and publish 1080p |
| `lesson <slug>` | Write the quiz page from chapter `quiz` cards and the last render |

Every command accepts `--out DIR` or a work directory in place of the slug.
The output root is `--out DIR`, then `$KINESIS_OUT` (`$env:KINESIS_OUT` in PowerShell), then `~/Videos/kinesis` (`%USERPROFILE%\Videos\kinesis` on Windows).
The first command installs the CLI's packages into a cache (`~/.cache/kinesis/deps`, or `%LOCALAPPDATA%\kinesis\deps` on Windows) and needs the network.

```text
<root>/<slug>/
  work/                         storyboard.json, terms files, runtime/, scenes/, audio/, audits
  work/<draft|final>/clips/     chapter clips and their meta
  draft/<Title> - draft.mp4
  storyboard/<Title> - storyboard.png
  storyboard/<Title> - script.md
  <Title>.mp4
  <Title> - quiz.html           only after lesson
```

Give paths under this root when the user reviews drafts or final outputs.
If Chromium is missing, run `sh <skill>/scripts/kinesis doctor --install`.
