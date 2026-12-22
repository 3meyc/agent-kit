---
name: kit-tools
description: Install and set up the machine tools the kit's hooks use — rtk, CodeGraph, Fallow, ripgrep, gitleaks, mergiraf — at the kit's pinned versions, clear old copies of them, and offer a CodeGraph index for the repo and mergiraf as git's merge driver. Use when the session-start note says a tool is missing or off its pin, or offers a CodeGraph index, when a command fails because one is missing (`rg` not found), or when the user asks to install or update one of them.
---

1. See what is missing or off its pin (installs nothing):

   ```bash
   kit tools --check
   ```

   No output means every tool is at its pin: say so and stop.

2. Ask the user which to install, with one multi-select question listing each tool the check
   named, every one selected by default, each with its one-line purpose from the plan below.
   Installing is their call: never install without that answer.

   | Tool | What it does for the kit |
   | --- | --- |
   | rtk | Compresses shell output before it reaches the agent (core's `rtk-rewrite` hook) |
   | codegraph | Code graph for symbol and impact questions (core's codegraph hooks and skill) |
   | fallow | Dead-code, duplication and doc-freshness audits for JavaScript and TypeScript |
   | ripgrep | `rg`, the search rtk and the core rules' shell searches call; any version from its minimum up will do |
   | gitleaks | Secret scan before an agent's `git commit` and `git push` (core's `secret-scan` duty) |
   | mergiraf | Syntax-aware merges, so fewer landings stop on a conflict; needs `cargo` for the install, any copy from its minimum up will do (brew) |

   If CodeGraph will be installed or is already there and the repo has no `.codegraph/` folder,
   ask in the same question whether to index this repo (`codegraph init --local-only`), selected by
   default. If mergiraf will be installed or is already there, ask in the same question whether to
   make it git's merge driver (it writes the user's global git config and attributes file),
   selected by default.

3. Run one command with their answer (`--index` only when they chose to index, `--mergiraf` only
   when they chose the merge driver, `--no-mergiraf` when they declined it):

   ```bash
   kit tools --yes --only rtk,codegraph --index
   ```

   It downloads rtk's, ripgrep's and gitleaks' release assets and checks their sha256, runs `npm install -g`
   for CodeGraph and Fallow (first clearing a Homebrew copy that sits where npm writes the bin,
   which would stop npm with `EEXIST`) and `cargo install` for mergiraf, keeps a ripgrep or mergiraf a package manager already keeps current, removes old `.old`/`.bak` copies and stale package-manager copies, clears stale
   project-scope plugin copies, and checks that the shell runs each pinned copy. With rtk on PATH
   and the `rtk-rewrite` hook on, it sets `[hooks] suppress_hook_warning = true` in rtk's
   config.toml (the file `rtk config` names), so rtk stops warning that no hook is installed once
   the settings entry is gone. With `--mergiraf` it sets `merge.mergiraf.name` and
   `merge.mergiraf.driver` in the global git config and adds mergiraf's patterns to the global
   attributes file, `pnpm-lock.yaml` and `package-lock.json` after them on git's text merge; a
   setup already doing that is left alone.

4. Report each tool's last line (`ok`, `skip` or `FAIL`), quoting a `FAIL` with its fix. A tool
   placed in a folder that is not on PATH needs a new shell after the user adds it; say so. Where
   `~/.claude/settings.json` still runs `rtk hook claude` or `codegraph prompt-hook` itself, tell
   the user core runs both now and the entries can go (editing that file is the user's step).

It also offers the kit launcher, `~/.local/bin/kit` (`--only kit` for it alone), so the `kit`
commands a notice or a skill gives the user run in their own terminal too: each run it reads
Claude Code's install registry and runs the user-scope core plugin's `kit`, so updates never move
it. A `kit` there that the launcher did not write is left alone and named; say so.

(`kit` is on the Bash PATH while the plugin is enabled; outside a session the same command is
`node "${CLAUDE_PLUGIN_ROOT}/src/kit-cli.mjs" tools`, or `npx --yes npm@11 exec --yes -- github:3meyc/agent-kit#stable tools` in a
plain terminal, where it asks before each install itself.)
