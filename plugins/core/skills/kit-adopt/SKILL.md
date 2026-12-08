---
name: kit-adopt
description: Put the current project on agent-kit — a starter kit.json, the kit marketplaces and plugins in .claude/settings.json, and a list of local files the kit now supplies. Dry run first; writes only after the user agrees, and deletes nothing.
argument-hint: "[--plugins core,session,sdlc] [--overlay name=owner/repo#ref --overlay-plugin plugin@name]"
disable-model-invocation: true
---

Arguments: $ARGUMENTS

1. Dry run from the repo root, passing the arguments through:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/src/kit-cli.mjs" adopt $ARGUMENTS
   ```

2. Show the user what it would write (the starter `kit.json`, the settings keys and allow rules it adds; the allow rules let `/sdlc:build` commit each batch without a permission prompt, since the user approved the plan and reviews at `/sdlc:finish`) and the kit-owned local files it lists. Point out guesses they should check: `project`, `baseBranch`, the commands taken from `package.json`, `ledger: false`. The guess for `baseBranch` takes `dev` (or `develop`, `development`) when the repo has one. When it falls back to `main`, say that the kit's model integrates on `dev` and releases from `main` (docs/using.md § 2, item 7), and offer to create `dev` from `main`. Create it only on the user's yes; changing the forge's default branch stays the user's step.
3. Ask before writing. On their yes, run the same command with `--write` added.
4. After writing: run `node "${CLAUDE_PLUGIN_ROOT}/src/kit-cli.mjs" doctor --offline` and report what is still open. The listed kit-owned files stay in place: retiring each one (and any project hook entry that runs a kit-owned script) is a separate change the user decides on, after checking that the kit version covers what the local copy did.

The project only declares the marketplaces and enables the plugins; it installs nothing. Each user installs the kit plugins once at user scope (`claude plugin install <plugin>@agent-kit --scope user`, docs/using.md § 1): a project-scope install shadows the user copy in every worktree of the repo and is skipped by later updates. When `doctor` reports project-scope copies, point to `kit installs`.

An overlay kit needs both marketplaces declared (`--overlay name=owner/repo#ref` adds the overlay next to the base) and its plugins named with `--overlay-plugin plugin@name`.
