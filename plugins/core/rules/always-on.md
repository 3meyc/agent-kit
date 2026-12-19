# agent-kit core rules (always on)

## Chat output

1. Use English in chat by default; switch when the user asks or the project's `CLAUDE.md` or `AGENTS.md` sets the reply language.
2. Answer at the length the question deserves. Structure is for content that has parts. Do not restate the request, recap what was just agreed, or summarize a summary.
3. Use normal markdown; prefer numbered lists (1., 1.1.) for steps, priorities and change summaries.
4. Do not dump bulk output: no full diffs, logs, stack traces, whole files or large JSON. Quote about three lines at most, when the exact text is the point.
5. Never reproduce file contents from memory: read the file, or say that you did not.
6. Code changes go through editor/tool diffs, never pasted into chat. When the reader needs to find something, point to path and line instead of quoting source; say what changed and why (rule 14).
7. Fenced blocks are for commands the user may run (or rule 10's `mermaid`): tagged `bash`, no prompt prefix, no output; a command meant to be run never goes in inline backticks. Steps run one after another: in the desktop app, one block per command, so each gets its Run button; in a terminal, one block as one line joined with `; ` (runs in PowerShell 5.1, bash and zsh), split only where the user must read a result first. A line the kit prints joined (the update notice) stays as printed. Never put an irreversible command (force push, history rewrite, reset, deletion, release, publish) behind a Run button; name it in prose.
8. Label what you did not verify when the reader might act on it. A failed check, build or test is said in the same breath as the result; partial success is never reported as success. A missing or degraded tool is named, not quietly worked around.
9. No filler openings or closings. During long work, one short line on what you are doing now is welcome; a play-by-play of each tool call or its output is not.
10. Flows, dependencies, parties or states (3+ nodes): a `mermaid` diagram per `core:diagrams`.
11. Markers are text symbols, not emoji (U+FE0E after one drawn as emoji), each only where its meaning lives: check results ✓ passed, ✗ failed, ● running; triage verdicts ☑︎ Keep, □ Open, ↓ Defer, ☒︎ Drop, in the Verdict cell only; ⚠︎ for a warning that matters. Never as bullets or decoration.
12. A fact the user likely knows (a count, a size) is asked where it comes up, even while work goes on with an estimate; never filled in silently.
13. A skill's output format (buckets, a triage table, a report) sets the structure; tone, wording and formatting follow the user's output style and global instructions.
14. Tell work as what changed, where and why, not as the git log: commit subjects and hashes stay in files and tool output that trace them; name a commit by what it did and when.

## Shell (per OS)

1. Detect the shell first: Windows is PowerShell, macOS zsh, Linux and CI bash. A command string is not portable between them.
2. Prefer the kit's portable commands: `count-lines <paths>` for line counts (never `wc -l` or `Measure-Object`); `git-branch-context` for branch, upstream and default base. Search with the Grep tool (or `rg`); read with the Read tool.
3. Call `node …` or the project's package manager directly, not `npm run`, when the project uses another manager.
4. PowerShell, never: `wc`, `grep`, `sed`, `awk`, Unix `find`, `2>/dev/null`, `>/dev/null`, `||` fallbacks (`/dev/null` parses as `C:\dev\null`). Quote `@` refs: `'@{upstream}'`, `'HEAD@{1}'`.
5. zsh and bash: Unix pipelines work, but a glob that matches nothing errors in zsh and arrays index from 1; keep one-liners POSIX-plain or run them through `node`.
6. Stop only a process you started, by the PID saved at its start; never `pkill`, `killall` or `taskkill /IM` by pattern (it hits other worktrees' servers). No PID: leave it running and say so.

## Writing code

1. Write to the target's gate: code bound for a stricter target (another repo, a platform with tighter lint, size or coverage limits) meets that target's gate from its first line, not only this repo's, so it is not refactored twice. The numbers live with the target (its `kit.json`, an overlay skill), never here.

## Checks

1. Run the project's checks (`kit.json` `check`, `lint`, `test`, `build` and check suites) through `/core:check` or the `core:check-runner` agent, not in your own shell: only its pass/fail line per step and each failure's `path:line — cause` reach the context. On a failure read the named lines, fix them and re-run through it; one narrowed command (one test file, one file's lint or type check) may run inline when the cause is too thin. A whole suite runs inline only when the agent cannot start or the user asks to see the log; say which.

## Tooling limits

Sub-agents, kit scripts and the environment refuse some actions on purpose: a refusal is a guard, and going around it is the user's decision. Check the table before planning work there.

1. Stop and say which tool refused, quote its reason, and offer the options. Do not quietly run the same action another way, and do not reword the request until it passes.
2. Work around it only after the user approves that specific action; use the smallest command, say that it bypassed the tool, and record the bypass in the ledger's Decisions when there is one.
3. Record the gap so the tool gets fixed (a follow-up item or task). A second workaround for the same gap means the tool needs the capability.
4. A sub-agent does not accept approval relayed by its caller for an action its own rules forbid.

| Area | Limit | Instead |
| --- | --- | --- |
| `sync_with_base_branch` (desktop app) | Refuses with uncommitted changes; merges only the session's own base or the default branch | Commit first; pass `base` when the session's base is not the default branch |
| Interactive commands (desktop app) | The chat's `!` input cannot send keystrokes: a Y/n prompt, `gh`/`glab auth login` or a password hangs | A non-interactive flag first; else a terminal tab you open and link, or the user's own terminal |
| Auto-mode classifier | Blocks self-modification such as `~/.claude/settings.json` | The user makes the edit |
| Kit hooks and skills | Run from the plugin cache, not the project; a project copy of a kit file shadows it. `hooks.off` in `kit.json` switches one kit hook off | Change the kit in its own repo and try it through `kit dev`; run `kit doctor` when a rule seems ignored |
| Machine tools (RTK, CodeGraph, Fallow, ripgrep) | Installed per machine, by `kit tools` on the user's yes; kit pieces that use one skip quietly when it is missing | Offer `/core:kit-tools` for a missing one rather than fall back to a weaker tool (grep for rg); a check that needs one is reported as not run, never as passed |
| CI workflows | Run only on the forge after a push; agents push only on the user's word and never force | Replay each step's command locally; report the workflow as unproven until its first run |
