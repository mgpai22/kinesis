# Plan a series from a dossier

A dossier can hold hundreds of topics. Nobody makes hundreds of videos. This step turns the topics into the fewest videos that still teach what is worth learning, and accounts for every topic.

A topic is a unit of coverage. A video is what gets made. One video covers many topics, usually as its chapters.

## Run it

1. `series <subject>` needs the user's audience, recorded with `series <subject> --audience <user|power-user|contributor> --said="<their words>"`, and a dossier whose check still passes. It writes `series-prompt.md` in `<root>/_subjects/<subject>/` for the digest only. Give it to a fresh-context subagent, or follow it yourself. It writes `series.json`.
2. `series <subject> --check` confirms that every topic is in the digest or left out with a reason, and that the digest fits 5 to 12 minutes and 4 to 10 chapters. Fix until it passes. It then prints the choices: (1) the digest, (2) the full series, or (3) videos picked from it. Show them to the user unchanged. Most people want the digest.
3. Only when the user picks (2) or (3), run `series <subject> --full`, give the new prompt to a fresh-context subagent, and check again. `series` remembers that scope in `series-request.json`: a bare `series` or `series --check` keeps it, and only `series <subject> --digest` narrows it back to the digest. The check then also confirms that every topic is placed once in the series, that each video fits its length, and that each video comes after the videos it depends on. `init <slug> --subject <subject> --video digest` starts the digest; `--video <id>` starts one series video, with the ids the check prints.

## The digest: one video, only what matters

The digest answers the audience's own question, "What do I need to know?", so nobody has to watch the whole series. Plan it from the whole dossier, before any series exists.

1. **Name the viewer from the audience.** The prompt names the audience the user chose; write who that viewer is in `viewer`. What is noise depends on it:
   - `user`: uses the subject as shipped. Contributor material and internals are noise.
   - `power-user`: configures, extends and automates it. Contributor material is noise; internals that change what they can configure are not.
   - `contributor`: changes the subject itself. Layout, build, tests, measurement and release are the point, never noise; usage the code makes obvious is.
2. **Keep a topic when the viewer meets it.** Keep it if, in their first weeks, the viewer will do it, see it on screen, ask for it, or be surprised by it. That includes what the subject does on its own that the viewer must expect, such as asking, refusing, waiting or repeating a request back. Also keep every distinction that changes how they work. At most 3 topics a minute fit, so a 10-minute digest keeps about 30: pick, do not cram.
3. **Leave out the noise, with a reason.** Every other topic goes in one `leftOut` group:
   - `contributor`: how the project is built, tested, measured or released.
   - `internals`: how something works inside, when knowing it changes nothing the viewer does.
   - `niche`: an edge case or a minority setup.
   - `duplicate`: the same thing as a kept topic.
4. **Show it the way people use it.** When the subject is driven by asking an agent, or by an app, show that. Do not show the command line equivalent the viewer never types, except setup steps they must run themselves.
5. **Spend time where it is new or hard.** A simple concept gets one sentence inside another chapter, never a chapter of its own. A distinction gets a chapter, or a strong beat inside one. Give a measured result in one line with its number and its source.
6. **Order it as a first run.** What it is and what it needs, then setup, then first work in a project, the daily loop, what is different, leaving it running, and what to do when something breaks. Use only the stages the subject has.
7. **Fit 5 to 12 minutes in 4 to 10 chapters.** Cut leftOut topics until it fits, never a distinction. A distinction may go in `distinctionsLeft` only when the viewer will never meet it, and you must say why. The viewer meets a distinction when they see its effect, not only when they run it: a tool the subject uses on the viewer's behalf is met every time it works for them.
8. **Results are for every audience; methods are not.** How the subject was measured is contributor material. What the measurement found, how it compares with the alternatives the viewer knows, is a one-line beat in the digest, with the number and its source.

## How to group the full series

Only a prompt from `series <subject> --full` asks for the full series. The series is for the same audience as the digest. A video made mostly of topics the digest left out as noise for that audience does not belong in it: put those topics in reference, and the check fails while such a video remains. A series video never takes the id `digest`, and its merges apply only to series videos.

1. **One learner question per video.** Group topics by what the viewer is trying to do or understand, not by folder or by the reader that found them. The start, how-to, inside and why topics about one feature usually become one video: what it is, how to use it, how it works, why it is built that way and how it compares.
2. **Merge near-duplicates.** Topics that rest on mostly the same claims, or ask the same question from two sides (a docs page and the code behind it), become one chapter. Record the merge.
3. **Fold thin topics.** A topic with one claim and nothing of its own to show becomes a line inside a related chapter, not a chapter.
4. **Cap the length.** Give each idea about 150 spoken words, as [teaching.md](teaching.md) says. A video of 8 to 12 minutes holds 5 to 8 chapters. When a group is bigger, split it into two videos along its seam, such as using it and how it works.
5. **Order as a curriculum.** A video that needs a concept another video explains depends on that video, and comes after it. Later videos then name a concept rather than teach it again, which keeps them short.
6. **Tiers.**
   - `core`: the few videos a newcomer needs, in order: what it is, getting started, the everyday workflow, and the features that make it different. Aim for 3 to 6.
   - `deep`: one video per major system or distinctive feature.
   - `reference`: topics worth keeping in the dossier but not worth a video of their own. Say why.
7. **Fewest videos.** After grouping, look for two videos that share a viewer and a question and merge them. Fewer, fuller videos beat many short ones, within the length cap.

Every topic ends in exactly one place in the digest: a digest chapter, or a leftOut group. With the full series, every topic also ends in exactly one place in the series: a chapter of a video, merged into another topic, or left in reference with a reason.
