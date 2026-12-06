# Teach one idea at a time

Write for a curious viewer who hears the script once. Cut unfamiliar words before you record narration.

These rules adapt Part 1 of [Robert Lukoszko's explainer SPEC](https://gist.github.com/Lurrobert/c3928a46f892f8a1e2fc18058a7cfff1).
His analysis studies Grant Sanderson's 3Blue1Brown lessons, [neural networks](https://www.3blue1brown.com/lessons/neural-networks) and [gradient descent](https://www.3blue1brown.com/lessons/gradient-descent).
The numbers below are the SPEC's measurements, not targets for video length.

## The numbers

| Measure | 3Blue1Brown, chapter 1 | Lukoszko v1 | Lukoszko v2 |
|---|---|---|---|
| Spoken words | About 3,800 | 1,111 | 979 |
| New terms and names | About 25 | 50 | 6 |
| Words per new term | About 150 | 22 | 163 |
| Examples that carry the lesson | 1 | About 10 | 1 |

The first 3Blue1Brown lesson waits about 400 words before its first specialist term. The v1 script waits about 30.
The second lesson uses about 2,500 words and 13 new terms, or about 190 words per term.
It keeps the same example from the first lesson.

## The 13 rules

1. **Spend at least 150 spoken words per new term** for a newcomer. A script of about 900 words has room for at most six terms. The video's `depth.json` can lower this to as few as 40 words for a viewer who asked for real vocabulary; terms that viewer already knows do not count.
2. **Name only what you use at least three more times.** Otherwise use plain words. Say “a very sensitive magnet sensor” rather than “magnetometer.”
3. **Show the thing before you name it.** Let the viewer see the picture and understand its purpose first. Sanderson writes: “We call this additional number a bias.”
4. Use one concrete example throughout the video. Return to it in every chapter. A cold disk with a floating magnet can carry the whole lesson.
5. Open with something familiar. Keep the first minute free of specialist terms. Give the viewer a reason to care before you name mechanisms.
6. State a simple mental model and admit its limits. Sanderson asks the viewer to imagine “a thing that holds a number.”
7. Ask a question in each chapter, then answer it. Use a question the viewer could ask: “Why does the magnet stay there?”
8. Give large numbers a physical comparison. Compare a long tape with a fraction of Earth's circumference. Give abstract counts objects the viewer can picture.
9. Build intuition before a formula. Say the relationship in words first. Use at most one formula for each idea.
10. Say what is hard or what you omit. Do not pretend that a simplified picture explains every detail. Sanderson writes: “It's kind of reassuring that this looks complicated.”
11. Use at most three proper nouns in the whole video, unless the user asked for named products or APIs and `depth.json` allows more (up to fifteen). Avoid lists of companies, places, materials, and dates. Use one year per era.
12. Use callbacks and one final recap. Start each chapter with a reminder of the current question. End with the central idea, not another list.
13. Leave time for thought. Give each idea about 150 words. If a chapter contains two new ideas, split it or remove one.

The short quotations above are Grant Sanderson's words, as quoted in Lukoszko's analysis. The rules are a paraphrase.

## Checklist before narration

- [ ] The term audit passes the budget in `depth.json`.
- [ ] The video says at least one thing the subject's own introduction (its README, landing page or first chapter) does not, names one tradeoff, and rests each chapter on a claim checked at its source.
- [ ] Chapter one introduces one concrete example, and every later chapter returns to it.
- [ ] A picture introduces each new term before the narrator says its name.
- [ ] Every chapter answers one question the viewer can repeat in one sentence.

An audit failure requires a script rewrite. A slower voice does not reduce the number of unfamiliar ideas.

## Run the kinesis term audit

1. Finish the narration in `work/storyboard.json`.
2. Run `sh <skill>/scripts/kinesis terms <slug>`.
3. Read the printed path to `work/terms-prompt.md`.
4. Start a fresh-context subagent with that prompt file. [harnesses.md](harnesses.md) says how each agent does this.
5. Give the subagent only the prompt and the destination path `work/terms.json`.
6. Have it write strict JSON to that destination, without code fences or commentary.
7. Run `sh <skill>/scripts/kinesis terms <slug> --check`.
8. If the check fails, rewrite the script and repeat the audit with a fresh subagent.

The CLI prepares the prompt. It does not call an audit model itself.
Keep the auditor separate from the agent that wrote the explanation. Do not send earlier drafts or explanations of difficult words.

The prompt casts the auditor as the viewer described in `depth.json`, hearing the script once. It passes the viewer description and the known terms as quoted data, and only the known terms that the script says; prior knowledge excuses those terms and nothing else. Without a profile (a project made before intake) it is a curious non-expert with the newcomer budget.
It asks for every unfamiliar term or name in first-appearance order, plus a separate list of proper nouns.
Each entry records its first global spoken-word number, starting at one.
Word numbers continue across chapters. A term also records the chapter id at that position.
A multi-word term counts once. Repeat appearances do not create new terms.
Unfamiliar proper nouns count in the term budget and also appear in the proper-noun list.
The auditor proposes a plain-words replacement for every term.

The result follows this shape:

```json
{
  "narrationHash": "copy the exact hash from the prompt",
  "terms": [
    { "term": "critical temperature", "firstWord": 42, "chapter": "cold" }
  ],
  "properNouns": [],
  "replacements": [
    { "term": "critical temperature", "plain": "the point where it gets cold enough" }
  ]
}
```

The checker validates the JSON and computes its own totals. It never accepts a model's pass flag.
It counts spoken words with `src/words.ts`, so cue markup and Fish direction tags do not count.
The ratio is total spoken words divided by distinct new terms. The minimum is the profile's `wordsPerTerm` (40 to 150); a ratio equal to it passes. The proper-noun limit is the profile's `properNouns` (3 to 15).
A script with no new terms passes the term ratio check. Four proper nouns fail even when the ratio passes.

The prompt includes a SHA-1 hash of chapter ids and narration texts.
If either changes, the old audit fails as stale. Run the audit again before narration.
The check prints a compact table and writes `work/terms-report.json`.
The `tts` command requires a passing audit unless you explicitly use `--skip-audit`.
The audit cannot prove that the pictures teach the terms first. Review the checklist yourself before `tts`.
