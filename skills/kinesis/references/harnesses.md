# Running kinesis in each agent

SKILL.md uses plain words for three things your agent does with its own tools:

- **`<skill>`**: the absolute directory that holds the loaded SKILL.md. Claude Code and Grok Build expand `${CLAUDE_SKILL_DIR}` to it in the skill text; other agents show the path in the skill listing (table below).
- **A fresh-context subagent**: a child agent that starts with no memory of this conversation. The term audit and the intake steps (drafting questions, writing the depth profile) need one each. Chapter work uses one per chapter.
- **Send fixes back to the same subagent**: continue a chapter subagent so it keeps its chapter context.

If your agent shows no path, find the folder that holds this SKILL.md yourself: look in the project's agent folder (such as `.<agent>/skills/kinesis/` at the working directory's root), then the same folder under your home directory. Never ask the user for it.

No agent runs commands from the skill directory, so always write the full path: `sh <skill>/scripts/kinesis`. On native Windows, use `& bun --no-env-file --config=NUL '<skill>\scripts\kinesis.ts'` in PowerShell or `"<skill>\scripts\kinesis.cmd"` in cmd.

Windows quoting:

- PowerShell: put every argument in single quotes, for example `--only '01,02'`. Windows PowerShell 5.1 reads an unquoted `01,02` as `1,2`. It also drops double quotes and empty values from arguments, and joins a value that has a space and ends in `\` to the next argument: set such a title in `storyboard.json` after `init`, and end no path with `\`.
- cmd: put double quotes around an argument with spaces or `& | < > ^`, and write a `"` inside it as `\"`. In a batch file, write `%` as `%%`. cmd cannot pass an argument that holds both `"` and one of `& | < > ^`; set such a title in `storyboard.json` after `init`.
- The commands kinesis prints on Windows (recovery steps, `brief`) are PowerShell commands that run the current Bun by its full path.

| Agent | `<skill>` comes from | Fresh-context subagent | Parallel | Send fixes back |
|---|---|---|---|---|
| Claude Code | `${CLAUDE_SKILL_DIR}`, expanded in the skill text | Agent tool (formerly Task) | yes, background, up to 20 | message the same agent if your version can; else start a new one with the brief and the fix |
| Codex | the SKILL.md path in the skill list; resolve paths from its folder | `spawn_agent`, then `wait_agent` | yes | `send_input` to the same agent |
| Cursor | the skill root; paths are relative to it | Task tool | yes, `is_background` | start a new Task with the brief and the fix |
| Grok Build | `${SKILL_DIR}` or `${CLAUDE_SKILL_DIR}`, expanded in the skill text | `spawn_subagent` | yes | start a new subagent with the brief and the fix |
| OpenBot | the wrapped CLI's rule (Claude Code, Codex, Grok Build) | `start_task`, or the wrapped CLI's subagents | yes, up to 8 tasks | use the wrapped CLI's rule |
| OMP | the `[Skill directory: …]` line, or `skill://kinesis` | `task` tool, all chapters in one `tasks[]` batch | yes | `write` to `agent://<id>` |
| GitHub Copilot | the skill's base directory | `/fleet` | yes | ask `/fleet` to rerun that chapter with the fix |
| Gemini CLI (from docs; not tested) | the skill folder added on activation | an agent in `.gemini/agents/`, called as a tool or `@name` | not verified | start a new call with the brief and the fix |
| Antigravity (CLI `agy`, App, IDE) | the SKILL.md path in the skill list; resolve paths from its folder | `invoke_subagent`; it starts with no parent history | yes, background | send a message to the same subagent; an idle one wakes up |
| OpenCode | the base directory returned by the `skill` tool | an agent with `mode: subagent` | yes, always background | start a new subagent with the brief and the fix |

Gemini CLI subagents cannot start other subagents. Give a chapter subagent only its own chapter.

## Light model for intake

The intake prompts are short and need no reasoning about the video, so run them on the cheapest model your agent can give a subagent:

- If the subagent tool takes a model option, pick the smallest model, for example `model: "haiku"` on Claude Code's Agent tool.
- If your agent sets subagent models in config (an agent file, a profile, or a role), use or make one on a small model.
- If your agent cannot choose, use a default subagent. Do not answer the intake prompt in your own context.

The user always answers the questions themselves. A subagent only drafts the questions and summarises the answers.

## No subagents

If your agent cannot start subagents:

- **Intake**: ask the user to paste each `work/intake-prompt.md` into a new session on a small model and save the JSON reply to the path `intake` prints.
- **Term audit**: ask the user to paste `work/terms-prompt.md` into a new session and save the JSON reply to `work/terms.json`. Do not do the audit yourself; you wrote the script.
- **Chapters**: build them yourself, one after another, with the same per-chapter loop.

## Sources

- Agent Skills spec and client guide: <https://agentskills.io/specification>, <https://github.com/agentskills/agentskills>
- Claude Code: <https://code.claude.com/docs/en/skills>, <https://code.claude.com/docs/en/sub-agents>
- Codex: <https://learn.chatgpt.com/docs/build-skills>, <https://learn.chatgpt.com/docs/agent-configuration/subagents>, `codex-rs/ext/skills/src/catalog_prompt.rs` and `codex-rs/core/src/tools/handlers/multi_agents/` in <https://github.com/openai/codex>
- Cursor: <https://cursor.com/docs/skills>, <https://cursor.com/docs/subagents>
- Grok Build: <https://github.com/xai-org/grok-build> (user guide `08-skills.md`, `16-subagents.md`), <https://docs.x.ai/build/features/skills-plugins-marketplaces>
- OpenBot: <https://github.com/nightly-labs/openbot> (`docs/architecture/skills-and-plugins.md`, `docs/architecture/agents.md`)
- OMP: <https://github.com/can1357/oh-my-pi> (`docs/skills.md`, `docs/tools/task.md`)
- GitHub Copilot: <https://docs.github.com/en/copilot/concepts/agents/about-agent-skills>, <https://docs.github.com/en/copilot/concepts/agents/copilot-cli/fleet>
- Gemini CLI: <https://geminicli.com/docs/cli/skills/>, <https://geminicli.com/docs/core/subagents/>
- Antigravity: <https://antigravity.google/docs/skills/>, <https://antigravity.google/docs/customization-discovery/>, <https://antigravity.google/docs/subagents/>, <https://antigravity.google/docs/build-plugins/>
- OpenCode: <https://opencode.ai/docs/skills>, <https://opencode.ai/docs/agents>
