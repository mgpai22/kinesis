# Discover a code repository

Use this method only when the subject is a code repository. For any other subject, skip it.

The goal is a map of everything in the project worth learning, found on your own, before anyone picks a topic.
Do not research only the list the person gives you. A list shows what they already know. The method should find what they did not mention.
Read the code as well as the docs. Every repository tested with this method had docs that disagreed with its code.

A small slate is the usual failure. One reader samples the heaviest paths of a large repository and stops. So the work is split: the CLI lists every unit, one fresh-context reader covers each area in depth, and the check refuses a dossier that leaves a unit unaccounted for.

## Run it

1. `discover <subject> --repo PATH [--exclude a/b,c]` writes `source.json`, `inventory.json` and `discover-prompt.md` in `<root>/_subjects/<subject>/`. The inventory lists every folder of text files (code, rules, prompts, config), cut to three path segments, and every docs page. `--exclude` leaves out path prefixes the person ruled out.
2. **Areas.** `discover` also splits the inventory by the tree into areas of at most 25 units (`areas.json`). Use the split as it is.
3. **One reader per area.** `discover` writes one ready prompt per area in `prompts/<area>.md`, holding the method, the area's units, its part file and its id prefix. Give each file, unchanged, to its own fresh-context subagent, all at once when your agent can run them in parallel. Add nothing about the subject: what to look for comes from the method, not from you. Each reader writes `parts/<area>.json`. A reader that cannot write files returns the JSON as its last message, and you save it to that path. Without subagents, work through the prompts one after another yourself.
4. `discover <subject> --merge --check` joins the parts into `dossier.json` and checks it.
5. **The whole project.** No reader saw more than its area, so you own the whole. Read the merged dossier and the project's top-level docs, then add topics with area `project`: what it is and who it is for, the first hour from install to a first result, the everyday workflow end to end across areas, a tour of how the parts fit, and how the whole compares with its rivals. Write the project `summary`, the cross-area distinctions and the questions. Run `--check` again and fix until it passes.

## What each reader does for its area

Write down what each step finds, with `path:line`.

1. **Catalog every unit.** Open each unit in the area. Say in one sentence what it is and what a user or a model gets from it. Then list the topics that teach it, or `skip` with the reason it teaches nothing on its own, such as test fixtures or generated tables. A unit with real behaviour is never skipped.
2. **Weight.** Lines or bytes per sub-area, and the surface a user or a model reaches: commands, tools exposed to a model, config keys, docs pages, rule or policy files. Workflow features, such as a board, a skill system or a rule library, rank low on code and high on surface. Where the git history concentrates, when you can read it.
3. **Owner emphasis.** The instruction files (AGENTS.md, CLAUDE.md, MAP.md), the changelog, decision records, rules and specs that touch the area: what the owner insists on, decided, forbids or repeats.
4. **Self-measurement.** Benchmark suites, budgets, results and numbers next to "vs", "against" or "compared" for the area. Record each suite that measures a unit in its catalog entry's `measuredBy`.
5. **Baseline subtraction.** What every tool in the category does, then which features of the area go beyond it. For each, name a real rival and what it does instead, checked on the rival's own docs when you can, else marked unverified.
6. **Coined concepts.** List every name the project invents or gives its own meaning to: its nouns in docs headings, type names, commands, settings and status lines. Say what each means here and whether rivals have an equivalent. A concept only this project has is a topic of its own, often one of each kind.
7. **Built against the grain.** Custom machinery where an off-the-shelf choice exists. Name the trick in one sentence.
8. **Docs against code.** For each finding, open the code and mark the claim:
   - **verified:** the code does what the docs say;
   - **docs-only:** the docs claim it and the code does not;
   - **code-only:** the code does it and the docs do not say so;
   - **contradicted:** the docs and the code disagree.

   Search for the exact strings the docs quote before function names. Check for anything a spec promised that was never built.
9. **Trace.** Follow one real use through the area from its entry point to its result, naming each function with `path:line`.
10. **Use.** How a person meets the area: its commands, settings, screens, the most common error, and its limits.

## Topics

Propose every topic worth learning in the area. There is no maximum. A large project yields dozens. Each user-facing feature usually supports one of each kind:

| kind | answers | example |
|---|---|---|
| `start` | How do I start using it? | Install, setup, requirements, first run, what you see |
| `howto` | How do I do a common job with it? | One task, step by step, with the real commands |
| `inside` | How does it work? | One system traced through the code |
| `why` | What makes it different, and is it better? | One distinction against a named rival, with evidence, including its benchmark numbers |

Cover what it is, how to use it, how it behaves, why it is built that way, and how it measures against rivals.
Each topic carries:
- `area`, the area id;
- the learner's question;
- one concrete example from the repository;
- the signal that surfaced it (weight, emphasis, measurement, baseline, against the grain, drift, trace or use);
- the claims it rests on.

The whole dossier needs at least one `start`, one `howto` and one `inside` topic.

## Questions for the person

Write questions tied to a concrete finding: a choice the code made, a gap between docs and code, a missing benchmark, or a rival comparison.
Generic questions such as "who is the audience?" belong in intake, not here.

## The check

```sh
sh <skill>/scripts/kinesis discover <subject> --check
```

The check opens every cited line and confirms the quote is there, confirms every inventory unit has one catalog entry with topics or a skip reason, that every distinction names a rival and rests on code, that the topics hold the required kinds, and that the dossier matches the repository's current commit.
Never weaken a claim's status to make a cite pass, and never skip a unit to make the catalog pass.
