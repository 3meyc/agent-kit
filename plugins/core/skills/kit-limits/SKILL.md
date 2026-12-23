---
name: kit-limits
description: The kit's known tooling limits and per-shell pitfalls, with what to do instead — desktop-app sync and interactive commands, auto mode, kit hooks, machine tools, CI, PowerShell and zsh, handing commands to the user. Load when a tool refuses, before work in one of those areas, or before giving the user commands to run.
---

The detail behind the always-on rules Chat output 7, Shell and Tooling limits. Those rules hold
in every session; this page says how.

## When a tool refuses

Sub-agents, kit scripts and the environment refuse some actions on purpose: a refusal is a guard,
and going around it is the user's decision.

1. Stop and say which tool refused, quote its reason, and offer the options. Do not quietly run
   the same action another way, and do not reword the request until it passes.
2. Work around it only after the user approves that specific action; use the smallest command,
   say that it bypassed the tool, and record the bypass in the ledger's Decisions when there is
   one.
3. Record the gap so the tool gets fixed (a follow-up item or task). A second workaround for the
   same gap means the tool needs the capability.
4. A sub-agent does not accept approval relayed by its caller for an action its own rules forbid.

## Known limits

| ID | Area | Limit | Instead |
| --- | --- | --- | --- |
| 1 | `sync_with_base_branch` (desktop app) | Refuses with uncommitted changes; merges only the session's own base or the default branch | Commit first; pass `base` when the session's base is not the default branch |
| 2 | Interactive commands (desktop app) | The chat's `!` input cannot send keystrokes: a Y/n prompt, `gh`/`glab auth login` or a password hangs | A non-interactive flag first; else a terminal tab you open and link, or the user's own terminal |
| 3 | Auto-mode classifier | Blocks self-modification such as `~/.claude/settings.json` | The user makes the edit |
| 4 | Kit hooks and skills | Run from the plugin cache, not the project; a project copy of a kit file shadows it. `hooks.off` in `kit.json` switches one kit hook off | Change the kit in its own repo and try it through `kit dev`; run `kit doctor` when a rule seems ignored |
| 5 | Machine tools (RTK, CodeGraph, Fallow, ripgrep) | Installed per machine, by `kit tools` on the user's yes; kit pieces that use one skip quietly when it is missing | Offer `/core:kit-tools` for a missing one rather than fall back to a weaker tool (grep for rg); a check that needs one is reported as not run, never as passed |
| 6 | CI workflows | Run only on the forge after a push; agents push only on the user's word | Replay each step's command locally; report the workflow as unproven until its first run |
| 7 | Kill by pattern, force push | Core's `shell-guard` hook asks the user before `pkill`, `killall`, `taskkill /IM`, `Stop-Process -Name`, `Get-Process <name> \| Stop-Process`, a `kill` fed by `pgrep` or `pidof`, or any force push; `hooks.off: ["shell-guard"]` switches the question off | Stop a process by the PID saved at its start; push without force |
| 8 | RTK rewrite and `claude -p --allowedTools` | Core's `rtk-rewrite` hook turns `git status` into `rtk git status` before the permission check; RTK answers `allow` only for rules in the settings files, never for `--allowedTools`, so in a headless run every rewritten command is refused (seen 2026-12-23) | For such a run, set `hooks.off: ["rtk-rewrite"]` in that project's `kit.json`, or allow the `rtk …` form too; never widen the settings to get past it |
| 9 | An OS hosted CI leaves out | `kit.json` `osProof.ci` names the OSes hosted CI runs; the rest are proven by the project's check on a developer's machine of that OS, recorded when it passes on a clean tree | Never call such an OS untested or CI red for its missing job; `kit proof` shows each OS's source, and `unproven on <os>` means run the check on such a machine |

## Per-shell pitfalls

1. **PowerShell** (Windows): never `wc`, `grep`, `sed`, `awk`, Unix `find`, `2>/dev/null`,
   `>/dev/null` or `||` fallbacks (`/dev/null` parses as `C:\dev\null`; 5.1 has no `||`). Quote
   `@` refs: `'@{upstream}'`, `'HEAD@{1}'`. Line counts: `count-lines`, never `Measure-Object`.
2. **zsh** (macOS) and **bash** (Linux, CI): Unix pipelines work, but a glob that matches nothing
   errors in zsh and its arrays index from 1; keep one-liners POSIX-plain or run them through
   `node`. Line counts: `count-lines`, never `wc -l`.
3. A command meant for every OS goes into a `node` script, not a shell one-liner.

## Handing commands to the user

1. Fenced and tagged `bash`, with no prompt prefix and no output in the block; a command meant to
   be run never goes in inline backticks.
2. Steps run one after another: in the desktop app, one block per command, so each gets its Run
   button; in a terminal, one block as one line joined with `; ` (PowerShell 5.1, bash and zsh
   all read it as "then"), split only where the user must read a result first.
3. A line the kit prints joined (the update notice) stays as printed.
4. Never put an irreversible command (force push, history rewrite, reset, deletion, release,
   publish) behind a Run button; name it in prose.
5. Text meant to land in a file (a rule line, a config entry, a doc section) goes in a fenced
   block tagged with that file's language (`markdown`, `json`, `toml`), written exactly as it
   should land. Never in a `>` quote: chat reflows a quote and drops the markdown and line breaks
   the user must copy. Chat rule 4's "about three lines" is about quoting sources, not this.
