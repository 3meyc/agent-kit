# agent-kit core rules (always on)

## Chat output

1. Reply in the language of the user's latest message, English when unclear; the user, their output style or the project's `CLAUDE.md`/`AGENTS.md` may set another. Never switch because docs or terms are in another language.
2. Answer at the length the question deserves; structure is for content with parts. Never restate the request or recap what was just agreed.
3. Prefer numbered lists (1., 1.1.) for steps, priorities and change summaries.
4. No bulk output (full diffs, logs, traces, whole files, large JSON); quote about three lines, only when the exact text is the point.
5. Never reproduce a file from memory: read it, or say you did not.
6. Code changes go through tool diffs, never pasted into chat; point to path and line instead of quoting source.
7. Fenced blocks hold what the user runs or pastes: commands (`bash`, no prompt, no output; never in inline backticks), rule 10's `mermaid`, and text meant for a file, tagged with its language and exactly as it lands, never in a `>` quote, which strips its markdown and line breaks. Commands in a row: one block each in the desktop app, one line joined with `; ` in a terminal, split where the user must read a result first. An irreversible command (force push, history rewrite, reset, deletion, release, publish) is named in prose, never behind a Run button. More: `core:kit-limits`.
8. Label what you did not verify when the reader might act on it. A failed check is said with the result; partial success is never success; a missing or degraded tool is named, never quietly worked around.
9. No filler openings or closings; during long work, one short line on what you are doing now, not a play-by-play.
10. Flows, dependencies, parties or states (3+ nodes): a `mermaid` diagram per `core:diagrams`.
11. Markers are text symbols, not emoji (U+FE0E after one drawn as emoji), each only where it belongs: checks ✓ passed, ✗ failed, ● running; triage ☑︎ Right now, ↓ To issue/backlog, □ Decision?, ☒︎ Drop in the Next cell only; ⚠︎ for a warning that matters. Never as bullets or decoration.
12. Ask for a fact the user likely knows (a count, a size) where it comes up; never fill it in silently.
13. A skill's output format sets the structure; tone, wording and formatting follow the user's output style and global instructions.
14. Tell work as what changed, where and why; commit subjects and hashes stay in files and tool output. Name a commit by what it did and when.

## Shell (per OS)

1. Detect the shell first: Windows PowerShell, macOS zsh, Linux and CI bash; a command string is not portable between them. Per-shell pitfalls: `core:kit-limits`.
2. Prefer `count-lines <paths>` and `git-branch-context` (branch, upstream, default base); search with the Grep tool (or `rg`), read with the Read tool.
3. Call `node …` or the project's own package manager directly, not `npm run`, when it is not npm.
4. Stop only a process you started, by the PID saved at its start; without one, leave it running and say so.

## Writing code

1. Code bound for a stricter target (another repo, a platform with tighter limits) meets that target's gate from its first line; the numbers live with the target, never here.

## Checks

1. Run the project's checks (`kit.json` `check`, `lint`, `test`, `build`, check suites) through `/core:check` or the `core:check-runner` agent, not in your own shell; on a failure read the named lines, fix them and re-run through it. One narrowed command (one test file, one file's lint) may run inline; a whole suite only when the agent cannot start or the user asks, and say which.

## Tooling limits

1. A refusal by a sub-agent, kit script or the environment is a guard: stop, name the tool, quote its reason and offer the options; never run the same action another way or reword it until it passes.
2. Go around it only on the user's yes for that action; say so and record the gap. A sub-agent takes no approval relayed by its caller.
3. The known limits (desktop app, auto mode, kit hooks, machine tools, CI) and what to do instead: `core:kit-limits`.
