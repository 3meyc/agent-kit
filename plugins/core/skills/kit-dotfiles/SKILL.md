---
name: kit-dotfiles
description: Keep the user's global Claude Code layer — ~/.claude/settings.json, the global CLAUDE.md, their own skills, agents, commands and output styles, and any path they list — in a private dotfiles folder they push as their own git repo, and link it onto each machine. Use when the user asks to sync or carry their Claude Code setup between machines, set up a new machine from their dotfiles, or back up their user settings and skills.
---

1. See where things stand (changes nothing):

   ```bash
   kit dotfiles check
   ```

   The folder is `KIT_DOTFILES`, else `~/.claude-dotfiles`; pass `--dir <folder>` when the user
   keeps it elsewhere. "does not exist" means this is the first machine (step 2) or the repo is not
   cloned yet (step 3). Each path in the folder sits at its root under its base name
   (`~/.config/agent-kit/naming-guard.txt` is `naming-guard.txt`); the kit's `dotfiles.json` says
   where each comes from, and the folder's own `dotfiles.json` where each of the user's (step 5).

2. **First machine: seed the folder.** Show the plan, then run it once the user agrees:

   ```bash
   kit dotfiles init --dry-run
   ```

   ```bash
   kit dotfiles init
   ```

   It copies each portable path that exists, leaves the desktop app's `skills/synced/` and OS junk
   out and writes them into the folder's `.gitignore`, skips a folder that holds nothing else, then
   scans the folder. A `FAIL` line (a token or a secret value) must be fixed before anything is
   pushed: tell the user the file and line, never the value. A `warn` for a machine path means
   another machine will not have that path. Creating the private repo and pushing it is the
   user's step; give them the command line `init` printed, and do not run `gh repo create` or
   `git push` unless they ask. `gh` creates the repo under its active account: ask the user to
   check `gh auth status` and name the owner when they have several accounts. Then apply on this
   machine too (step 3, without the clone): until then its paths are copies, and an edit here
   does not reach the folder.

3. **Each machine: apply.** On another machine, after the user clones their repo into the folder
   (the first machine has it already), show the plan and apply on their word:

   ```bash
   kit dotfiles apply --dry-run
   ```

   ```bash
   kit dotfiles apply
   ```

   A real file it replaces is kept as `<name>.backup-<time>` when it differs from the folder's;
   name those so the user can merge anything machine-specific back. The app's `skills/synced/`
   stays in place. Where a link cannot be made (files on Windows without Developer Mode) it
   copies, and apply must run again after each pull. Claude Code writes a linked `settings.json`
   through the link (tested with `claude plugin marketplace add` on 2.1.322, macOS).

4. **A change made on a machine where a path is a copy** stays there until it is collected.
   `check` names the newer side of each path that differs; when it is this machine's, show the
   plan, collect on the user's word, and have them review `git diff` in the folder before they
   commit and push:

   ```bash
   kit dotfiles collect --dry-run
   ```

   ```bash
   kit dotfiles collect
   ```

5. **A path of the user's own** (a tool's config outside `~/.claude`) goes into the folder's
   `dotfiles.json`, which `init` writes empty and which travels with the repo: add
   `{ "path": "~/…", "what": "…" }` to its `portable` list on the user's word, naming the path,
   then run step 2's `init` to copy it in and step 3's `apply` to link it. Every command refuses
   the whole list when a path is not under `~/` with forward slashes, overlaps a path already
   carried or a never-sync one, or takes a base name the folder already uses; relay the refusal
   as printed, and fix the entry, never the guard.

6. Run `kit dotfiles check` again and report each line that is not `ok`. Changes to
   `~/.claude/settings.json` reach a running session only after a restart.

(`kit` is on the Bash PATH while the plugin is enabled; outside a session the same command is
`node "${CLAUDE_PLUGIN_ROOT}/src/kit-cli.mjs" dotfiles …`, or `agent-kit dotfiles …` from a project
that has agent-kit as a dev dependency.)
