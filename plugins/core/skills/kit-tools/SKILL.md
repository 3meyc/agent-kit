---
name: kit-tools
description: Install and set up the machine tools the kit's hooks use — rtk, CodeGraph, Fallow, ripgrep — at the kit's pinned versions, clear old copies of them, and offer a CodeGraph index for the repo. Use when the session-start note says a tool is missing or off its pin, when a command fails because one is missing (`rg` not found), or when the user asks to install or update rtk, CodeGraph, Fallow or ripgrep.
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

   If CodeGraph will be installed or is already there and the repo has no `.codegraph/` folder,
   ask in the same question whether to index this repo (`codegraph init`), selected by default.

3. Run one command with their answer (`--index` only when they chose to index):

   ```bash
   kit tools --yes --only rtk,codegraph --index
   ```

   It downloads rtk's and ripgrep's release assets and checks their sha256, runs `npm install -g`
   for CodeGraph and Fallow (first clearing a Homebrew copy that sits where npm writes the bin,
   which would stop npm with `EEXIST`), keeps a ripgrep a package manager already keeps current, removes old `.old`/`.bak` copies and stale package-manager copies, clears stale
   project-scope plugin copies, and checks that the shell runs each pinned copy. With rtk on PATH
   and the `rtk-rewrite` hook on, it sets `[hooks] suppress_hook_warning = true` in rtk's
   config.toml (the file `rtk config` names), so rtk stops warning that no hook is installed once
   the settings entry is gone.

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
