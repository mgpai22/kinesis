# Discover a code repository

Use this method only when the subject is a code repository. For any other subject, skip it and run the interview in [SKILL.md](../SKILL.md).

The goal is to find, on your own, what the project is, what matters most in it, and what makes it different, before you choose a topic.
Do not research only the list the person gives you. A list shows what they already know. The method should find things they did not mention.
Read the code as well as the docs. Every repository tested with this method had docs that disagreed with its code.

## Steps

Do the steps in order. Write down what each step finds, with `path:line`.

1. **Weight.** Find where the project spends its effort, in two columns per area.
   - **Code:** lines or bytes of source per area. Leave out vendored, generated and git-ignored copies. Also count bytes where one line holds a whole definition.
   - **Surface:** what a user or a model can reach: commands and subcommands, tools exposed to a model, config keys, docs pages per topic, and rule or policy files.
   - An area that ranks high in either column is a candidate. Features that live in workflow, such as a board, a skill system or a rule library, rank low on code and high on surface.
   - Where the git history is concentrated: `git log --name-only` over recent commits, counted per folder, run from inside the repository.
2. **Owner emphasis.** Read the instruction files (AGENTS.md, CLAUDE.md, MAP.md), the changelog, decision records, rule folders and any planning or spec folders. Note what the owner insists on, has decided, forbids or repeats. Read planning and spec folders early: they say what was promised.
3. **Self-measurement.** Look for benchmark folders, result files, budgets, and numbers next to "vs", "against" or "compared".
   - Note what the project measures itself on and against whom.
   - Keep any results it publishes against itself.
4. **Baseline subtraction.** In five lines, write what every tool in this category does. Then mark each feature as baseline or beyond baseline.
   - For each feature beyond baseline, name a real rival and what that rival does instead.
   - Check the rival's own docs when you can. Otherwise mark the comparison unverified.
5. **Built against the grain.** Look for custom machinery where a common off-the-shelf choice exists. Name the trick in one sentence.
6. **Docs against code.** For each candidate, open the code that implements it and mark the claim with one status:
   - **verified:** the code does what the docs say;
   - **docs-only:** the docs claim it and the code does not;
   - **code-only:** the code does it and the docs do not say so;
   - **contradicted:** the docs and the code disagree.

   Search for the exact strings the docs quote before you search for function names. Also check for anything promised in a spec that was never built.
7. **One trace.** Follow one real use from its entry point to its result, naming each module and key function with `path:line`.
8. **First use.** Find how a newcomer starts: install, first command, the quick start, the most-used verbs, and the most common error. These become the practical topics.

## Topics

Propose 6 to 10 topics, mixing four kinds:

| kind | answers | example |
|---|---|---|
| `start` | How do I start using it? | Install, first run, what you see |
| `howto` | How do I do a common job with it? | One task, step by step, with the real commands |
| `inside` | How does it work? | One system traced through the code |
| `why` | What makes it different, and is it better? | One distinction against a named rival, with evidence |

Every slate needs at least one `start`, one `howto` and one `inside` topic.
Each topic carries:
- the learner's question;
- one concrete example from the repository;
- the signal that surfaced it (weight, emphasis, measurement, baseline, against the grain, drift, trace or first use);
- the claims it rests on.

## Questions for the person

Write 3 to 5 questions, each tied to a concrete finding: a choice the code made, a gap between docs and code, a missing benchmark, or a rival comparison.
Generic questions such as "who is the audience?" belong in the interview, not here.

## Output

Write `dossier.json` as `discover-prompt.md` describes, then run:

```sh
sh <skill>/scripts/kinesis discover <subject> --check
```

The check opens every cited line and confirms the quote is there. It also confirms that every distinction names a rival and rests on code, that the slate has the required kinds, and that the dossier matches the repository's current commit.
Fix the dossier until the check passes. Never weaken a claim's status to make a cite pass.
