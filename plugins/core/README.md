# core

**English** · [Українська](README.uk.md)

The base plugin every other agent-kit plugin depends on: always-on chat and shell rules, the check
and sweep agents, edit and shell hooks, and the commands that put a project on the kit and keep it
there. Everything is read from the project's `kit.json`; nothing project-specific lives here.

```bash
claude plugin install core@agent-kit
```

## Always-on rules

A `SessionStart` hook prints [rules/always-on.md](rules/always-on.md), which Claude Code renders
into the session as context (no copy in the project). It holds:

1. **Chat output**: length, formatting, runnable command blocks, reporting what was not verified,
   when to draw a Mermaid diagram (how: the `diagrams` skill), each status marker in its one
   place, asking a fact the user knows at once instead of guessing it, a skill's report template
   setting the structure while the user's output style sets the voice, and work told as what
   changed and why rather than as the git log.
2. **Shell per OS**: detect the shell first, the kit's portable `count-lines` and
   `git-branch-context`, stopping only a process you started, by its PID (the `shell-guard` hook
   asks before a kill by pattern or a force push).
3. **Tooling limits**: what to do when a tool refuses. The generic limits (desktop-app base sync,
   interactive commands, auto-mode classifier, kit hooks, machine tools, CI), the per-shell
   pitfalls and how to hand commands to the user are in the `kit-limits` skill, loaded when needed.
   A project keeps its own limits in a rule of its own.
4. **Checks**: the main agent runs the project's checks through `/core:check` or the
   `check-runner` agent, so only a pass/fail line per step and each failure's `path:line` enter
   a long session's context, not the log it would re-read on every turn. On a failure it reads
   the named lines; one narrowed command may run inline, a whole suite only when the agent
   cannot start or the user asks for the log.

Each rule is one line; the detail sits in a skill the rule names (`diagrams`, `kit-limits`), so the
rules cost about 4,100 characters of every session's context.

## Hooks

Plugins can't be switched off hook by hook, so each hook reads `kit.json` `hooks.off` and exits
quietly when its id is listed.

A `kit.json` that does not parse is never passed over in silence. A hook cannot stop the session,
so every kit hook then runs on the defaults (no `hooks.off`, `parentFiles`, regenerate rules, ledger
or lint on edit), and three places say so in one line: the checks hook at session start, before
anything else and after a compaction too; `codegraph-prompt` on every prompt, with or without
CodeGraph; and `lint-edited-file` right after the edit that broke the file. A kit command that would
do the wrong thing on the defaults stops with the error named (`worktree-flow`, `git-commit-session`,
`session-ledger`'s commands, `kit commands`, `kit dev-server`, `kit release`, `kit smoke-dist`,
`kit-docs-parity`, `preflight`, `forge-ci proof`, `ledger-summarize --all`, `evolution init` and
`bump`, `scan-ledger-secrets` without paths); what a command file preloads (`kit commands`,
`kit dev-server`, `worktree-flow status`, `conflicts`, `issues` and `land --report`,
`session-ledger --files` and `--record`) prints that stop and exits 0, since a failing preload
drops the whole command. One that can still do its job goes on and says in one line that it ran on
the defaults (`evolution status` and `check`, `sdlc-kit`, `worktree-setup`, `kit tools`,
`git-branch-context` on stderr, `forge-ci`'s other subcommands).

| ID | Hook id | Event | Does | Does nothing when |
| --- | --- | --- | --- | --- |
| 1 | `rules` | SessionStart | Prints the always-on rules | listed in `hooks.off` |
| 2 | `update-check` | SessionStart | One short note when the kit plugin copy this session loads, or the user-scope copy, differs from its channel (the project's declared marketplace ref, else the registered one; for a plugin whose catalog entry names its own repository, that repository's ref), with the update commands at `--scope user` and, for a project-scope copy, `kit installs --clean`; remote SHAs cached for an hour, and a cached one that differs from an installed copy read again before it is believed, so a release is never shown as the previous one; all remote reads together stay inside 8 s so a slow network cannot outlast the hook (`kit doctor` and `kit update-check` read the remote every time). Under the same id, it names once a plugin a kit marketplace gained that this machine has installed at no scope, with the line that installs it at user scope; only marketplaces a kit plugin is already installed from count (`plugins-offered.json` in the data folder remembers what was named) | nothing lags, the remote is unreachable, or the session restarted after a compaction |
| 3 | `lint-edited-file` | PostToolUse Edit, Write, MultiEdit; Stop | Runs every `lintOnEdit` rule whose globs match the edited file, in order. A failure reaches the agent as context next to the edit, not as a blocking error, since it may be the state between two edits; it is noted, and cleared when the rule passes after a later edit. At the end of the turn each noted rule runs again on the final state, and one still failing stops the turn once (exit 2) so the agent fixes it; with `lintOnEditStop: "all"`, every rule of every file edited this turn runs again, not only the noted ones. A rule's `generated` names declarations a build writes for what the file imports (CSS-module typings): while one is missing, that rule's failure is a note and does not stop the turn, and the end of the turn runs it again, so after a build a real error still does (#97) | no `lintOnEdit`, or the file matches no rule; at Stop, nothing noted |
| 4 | `shell-deletions` | PreToolUse and PostToolUse Bash, PowerShell | Snapshots tracked files a script-running command deletes, for the session ledger; the only hook that does (the session plugin's former copy is gone). The PostToolUse entry is `async`, so no shell call waits on it | `ledger` is not `true`, the command runs no script, or `hooks.off` lists it or `ledger-shell-deletions`, the former copy's id |
| 5 | `codegraph-sync` | PreToolUse Bash, PowerShell, CodeGraph MCP tools | Syncs a linked worktree's own CodeGraph index before a query reads it | no `.codegraph/codegraph.db` in the worktree, or no `codegraph` CLI |
| 6 | `rtk-rewrite` | PreToolUse Bash, PowerShell | Hands the call to RTK's own hook (`rtk hook claude`) and passes its answer on: a command RTK has a filter for runs as `rtk <command>`, so its output reaches the agent compressed. RTK answers `allow` only for a command the user's own permission rules already allow, read from the settings files: a `claude -p --allowedTools` allowance is not seen, so in such a run a rewritten command is refused; switch the hook off there (`core:kit-limits`, row 8). When RTK leaves a piped command raw (`pnpm exec vitest run 2>&1 \| tail -20`) but would condense its first stage run bare, the call runs as written and the agent gets one line naming the bare form (#103); not for a git stage in a `.claude/worktrees/` checkout, where RTK leaves git alone | no `rtk` binary, or a settings file (user, project, local) still runs `rtk hook claude` itself |
| 7 | `codegraph-prompt` | UserPromptSubmit | Cuts the blocks the host wraps around a prompt (`<system-reminder>`, IDE selections, event notices) and stops when nothing of the user's own text is left; hands the rest to CodeGraph's own hook (`codegraph prompt-hook`), run in the session's working folder, and shapes its answer: the full block (verbatim source, call paths) passes only when the prompt names a symbol or file CodeGraph matched — a code-shaped name (`parseToken`, `load_store`) or one written as code (`` `plan` ``, `plan(`) as a whole word, or a file's base name with its extension as a path segment; any other answer becomes one line naming up to three matched symbols and pointing to `codegraph_explore`, or nothing when none matched. CodeGraph's "different git worktree" notice is dropped when the index belongs to the session's own worktree | no `.codegraph/` at or above the working folder, no `codegraph` CLI, or a settings file still runs `codegraph prompt-hook` itself |
| 8 | `tools-check` | SessionStart | One short note when rtk, CodeGraph, Fallow, ripgrep, gitleaks or mergiraf is missing or off the pin in [tools.json](tools.json) (for ripgrep and mergiraf, below the minimum), or the kit launcher `~/.local/bin/kit` is missing or out of date, offering `/core:kit-tools`; probed at most once a day (cached by pin in the plugin's data folder). A `kit` there that the launcher did not write is named once per version of that file | every tool is at its pin, or the session restarted after a compaction |
| 9 | `edit-guard` | PreToolUse Edit, Write, MultiEdit, NotebookEdit | Refuses an edit to a project file a kit plugin supplies (its `kit-owned.json` `files`, its skills and agents as project copies) and says where the change goes instead: the kit's own repo, tried through `kit dev`, or a kit-gap issue there. Refuses an edit to a file a `kit.json` `regenerate` rule matches and names the rule's command. Refuses an edit inside Claude Code's plugin cache or marketplace clones (`~/.claude/plugins/cache`, `…/marketplaces`), which the next update replaces, and names the plugin's repo. A `<file>#<key>` entry never refuses the whole file; the plugins a kit's own repo provides are skipped. About 65 ms per edit | the file is outside the checkout or matches neither list |
| 10 | `worktree-check` | SessionStart | First, before the rules: two lines when the session runs in a worktree under another checkout's `.claude/worktrees/` (the desktop app's default) whose `.claude/` differs from that checkout's. Sessions there read the outer checkout's settings, skills and hooks, so the first line names the difference, for plugins as "this branch enables x@m and disables y@m; this session runs the outer checkout's set", and the second the remedy: land the branch's `.claude/` on the outer checkout, or start the session outside it. The same comparison as `kit doctor` § 2 (`lib/worktree-settings.mjs`), from file reads only: no git, no network | the session is in no such worktree, or both `.claude/` match |
| 11 | `plugin-fit` | SessionStart (first in the checks hook, after a compaction too) | One ⚠︎ line per enabled plugin (user, project and local settings merged, a later file winning) whose `repo-fit.json` the session's checkout shows none of the signs of, naming the settings file that enables it and the fix to run on the user's yes: `kit plugin off <id>`, which writes `"<id>": false` into the repo's `.claude/settings.json` and says what it wrote; nothing writes that tracked file unasked (#122). It warns only: core cannot unload another plugin's skills. Five plugins a line each, then a count. A plugin with no `repo-fit.json` fits every repo ([changing](../../docs/changing.md#common-cases), case 7). It reads the checkout holding the session's folder, else that folder itself. File reads only | every enabled plugin fits |
| 12 | `shell-guard` | PreToolUse Bash, PowerShell | Answers `ask`, so the user decides in Claude Code's permission prompt, before a kill by pattern (`pkill`, `killall`, `taskkill /IM`, `Stop-Process -Name`) or a force push (`--force`, `-f`, `--force-with-lease`, a `+refspec`). Adds one context line, and lets the call run, when a one-liner writes a file of the working tree itself (a redirect, `tee`, `sed -i`, `perl -i`, `Set-Content`, a write in `node -e`), naming Edit and Write (#101); a file git ignores, `.git/` and anything outside the tree are left out | nothing of the kind in the call |
| 13 | `secret-scan` | PreToolUse Bash, PowerShell | Runs gitleaks before `git commit` (the staged changes; what the same command stages is left to the push scan) and `git push` (every commit of `HEAD` no remote has; another branch, `--all` or `--tags` is not read), and refuses the call when it finds a secret, naming each finding, never the secret; a scan that fails lets the call run with one line saying so (#99) | no `gitleaks` on PATH, or no commit or push in the call |
| 14 | `codegraph-offer` | SessionStart (checks hook) | One line offering a CodeGraph index (`codegraph init --local-only` in the main checkout, or `/core:kit-tools`) when the `codegraph` CLI is on PATH and neither the main checkout nor this one has `.codegraph/codegraph.db`; an offer to pass on, never an index run (#98) | an index exists, no CLI, or the session resumed or restarted after a compaction |
| 15 | `plugin-deps` | SessionStart (checks hook, after `plugin-fit`, after a compaction too) | One ⚠︎ line per enabled plugin Claude Code does not load because a declared dependency is off or enabled in no settings file (user, project and local settings merged), with the fix to run on the user's yes: `kit plugin on <dependency>`; a plugin that depends on one that fails is named too (#125). Claude Code reports this only in `claude plugin list` and `/plugin`, never in the session, and gives a hook no list of loaded plugins, so the hook predicts it from the same files; probed against `claude plugin list --json` (`dependency-unsatisfied`) with Claude Code 2.1.353 on macOS. Not covered: a dependency Claude Code cannot install or find (`kit doctor` names a missing install; one enabled without an install record still loaded from its marketplace's folder in the probe), managed policy from MDM, the Windows registry or a server (the `managed-settings.json` and `managed-settings.d/*.json` files are read and win; no kit command fixes an entry there), `--plugin-dir` on Windows (elsewhere the `claude` process's arguments are read with one `ps` table, only when the files predict a problem; `KIT_PLUGIN_DIRS` too), version ranges, and `core` itself, which must load to say anything. So the note says it is predicted from the settings files and to check `/plugin` first (F25). The fix names `--local` when the deciding entry is in `.claude/settings.local.json`. Three plugins a line each, then a count. File reads and one process table | every enabled plugin's dependencies are enabled |

Hooks 4, 5, 6, 12 and 13 share one PreToolUse process for shell calls (`hooks/shell-pre.mjs`), so a
shell call starts one `node`, not five; their answers merge, the strongest permission decision
winning as Claude Code ranks them (deny, then ask, then allow). Hook 9 refuses an edit on purpose
and hook 13 a commit or push that would send a secret; hook 12 asks, and no other hook blocks a tool
call. A failure of any hook is one stderr line. How a hook's `ask` behaves under
`bypassPermissions` or in a `-p` run is not stated in Claude Code's hooks reference _(unverified)_.
Hooks 3 to 7, 12 and 13 read `kit.json` from the checkout that holds the call's working folder, so a
linked worktree's own `kit.json` (its `hooks.off`, its `ledger`) applies in that worktree. Hooks
find that checkout from the file system, not by asking git, which saves a `git` start (about 10 ms)
on every tool call.

Hooks 6 and 7 replace the entries RTK's and CodeGraph's installers write into
`~/.claude/settings.json`, so every machine with the tool gets them from the plugin. Until you
delete your own entry the kit hook stands aside, so the tool never runs twice. RTK's own entry
matches `Bash` only, so PowerShell calls skip it; hook 6 matches both. Without the entry rtk
prints `No hook installed — run rtk init -g` on every command; `kit tools` silences it with
`[hooks] suppress_hook_warning = true` in rtk's config.toml (the file `rtk config` names), or add
that line yourself. Do not run `rtk init -g`: it writes the entry back, and then you delete it again. Whether CodeGraph answers a given prompt is
CodeGraph's choice: 1.6.2 to 1.6.7 send their full block for any prompt with a structural word ("how",
"where", "call", in many languages), so chat prompts got source dumps until hook 7 began to shape
them (#58).

## Commands

| ID | Command | Does |
| --- | --- | --- |
| 1 | `/core:check [<command> \| all]` | Runs `kit.json` `commands.*` in the Haiku agent `check-runner`, which reports only failures. Empty: `check`, `lint`, `test` |
| 2 | `/core:dev` | Starts the dev server on `devServer.port` through the matching `.claude/launch.json` entry, in the desktop app's Browser pane |
| 3 | `/core:kit-doctor` | Checks `kit.json` against the schema, the needed plugins, both marketplaces declared and registered at the declared ref, enabled plugins installed on this machine, a nested worktree whose outer checkout's `.claude/` differs, kit-owned copies, the installed versions of the project's plugins against the remote |
| 4 | `/core:kit-adopt` | Drafts `kit.json`, declares marketplaces and plugins in `.claude/settings.json` with allow rules for the kit commands the stages run on their own (`git-commit-session`, `session-ledger`, `git-branch-context`, `preflight`, `sdlc-kit`, and `git-push-session` and `git-branch-session`, which never force and refuse any argument they do not expect), so a build's batch commits and `/git push` or `/git branch` never stop on a permission prompt; lists local files the kit now supplies; dry run first, deletes nothing |
| 5 | `/core:kit-inventory [--out <dir>]` | Inventories agent tooling across your local repos and measures drift between copies |
| 6 | `/core:sweep <question>` | Answers a read-only question across many files in the Haiku agent `repo-sweep` and returns a verdict, not excerpts |
| 7 | `codegraph` skill | How to use the CodeGraph CLI (impact before changing a shared symbol; grep members read as `obj.prop`). Applies only where `.codegraph/` exists |
| 8 | `/core:change-review [uncommitted \| staged \| last \| branch \| <commit or range> \| <PR> \| <path>]` | Reviews one change for behavior: bug, risk, scale, missing test, speed, lean. Reads the callers and tests the diff touches; numbered findings in Must fix / Should fix / Nice to have, each with a concrete case, then `Verdict:` and `Not checked:`. Empty: the uncommitted changes (untracked files included), else the last commit; `branch` diffs from the newer fork point of the local base and `origin/<base>`. Changes no code |
| 9 | `/core:repo-audit [<folder> \| all]` | The same checks over a whole repo or folder, in a forked sub-agent: maps entry points and main flows first, goes deep where mistakes cost most, at most 20 ranked findings, and names what it did not read. Changes no code |
| 10 | `/core:kit-tools` | Installs rtk, CodeGraph, Fallow, ripgrep, gitleaks and mergiraf at the kit's pins after one multi-select question (all selected by default): rtk, ripgrep and gitleaks from their GitHub releases, sha256-checked, CodeGraph and Fallow with `npm install -g`, mergiraf with `cargo install`; keeps a ripgrep or mergiraf at or above its minimum; clears old copies and stale plugin copies, checks the shell runs each pinned copy, offers `codegraph init --local-only` for the repo and, asking first since it writes the global git config, mergiraf as git's merge driver, with lockfiles left on the text merge |
| 11 | `/core:kit-dotfiles` | Keeps your user-global layer (`~/.claude/settings.json`, `CLAUDE.md`, your skills, agents, commands, output styles, and any path you list in the folder's `dotfiles.json`) in a private folder you push as your own repo, and links it onto each machine: checks first, then seeds, applies or collects a change made on the machine, on your word ([using](../../docs/using.md) § 8) |
| 12 | `diagrams` skill | How to draw a Mermaid diagram in a chat answer (always-on rule 10): when one helps, one `classDef` colour group per kind of node with dark fills that read in both themes, short quoted labels, a numbered legend after it. A project's docs rules may set their own palette for files |
| 13 | `kit-limits` skill | The detail behind the always-on rules Chat output 7, Shell and Tooling limits: what to do when a tool refuses, the known limits with what to do instead, per-shell pitfalls, and how to hand the user commands and text to paste |

The docs say the bare names (`/check`, `/dev`, …) work too while no other command has them
_(unverified here)_. Agents:
`check-runner` (runs check commands, reports failures only), `repo-sweep` (multi-file
read-only sweeps that return a verdict) and `repo-auditor` (the read-only agent `/core:repo-audit`
forks into, with no edit or write tools).

`/core:change-review` and `/core:repo-audit` complement the host `code-review` skill that
`/sdlc:finish` uses: they judge behavior at the repo's expected load and say which load they
assumed. Both run when the user asks for them by name, or when the brief of the session that
started this one does: a session started by another session cannot type a slash command, so the
agent may load them, but never on its own initiative. A caller whose target session cannot load
them (core off there, or a cached core from before this change) does not paste the skill text into
the brief; it tells a `general-purpose` sub-agent to read the installed `SKILL.md` and
`checks.md` (under `~/.claude/plugins/cache/<marketplace>/core/<version>/skills/`) and follow them
for the given scope. A finding names its **Owner** when the project names parts another owner
holds, so a gap on their side becomes a written request, not a fix here. The review runs in the session, so a follow-up
such as "fix 2 and 5" has the code at hand; the audit reads far more files, so it runs in a
forked read-only sub-agent, `core:repo-auditor` (the session's model, not Haiku, with no edit or
write tools), and only its report comes back. Their names avoid `review` and `audit`, which `kit doctor` would otherwise claim in every
project that keeps its own `.claude/skills/review/` or `.claude/commands/audit.md`. What both
look for, and the checks a finding passes, live once in
[skills/change-review/checks.md](skills/change-review/checks.md), which each skill reads. Both are
adapted from the MIT-licensed [ponytail](https://github.com/DietrichGebert/ponytail) skills; see
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).

## Shell commands

On the Bash tool's PATH while the plugin is enabled:

| ID | Command | Does |
| --- | --- | --- |
| 1 | `count-lines <file>...` | Line counts, the same on every OS |
| 2 | `git-branch-context` | Branch, upstream, default base (`defaultBase`), the `kit.json` base branch, work-item prefix and commit subject form, and whether this is a linked worktree, as one JSON object; session's `/git` reads the same fields |
| 3 | `kit doctor \| adopt \| inventory \| drift \| update-check \| update \| installs \| commands \| dev \| dev-server \| plugin \| release \| proof \| tools \| dotfiles \| smoke-dist` | `kit plugin on\|off <plugin@marketplace> [--local]` writes that one `enabledPlugins` entry into the checkout's `.claude/settings.json` (`settings.local.json` with `--local`), keeps every other key, says what it wrote and what was set before, and names a later settings file that still overrides it; it refuses a settings file that does not parse; the session-start plugin notices offer it, to run on the user's yes (#122, #125); `kit smoke-dist [--no-build] [<folder>]` builds a browser extension and copies it into the one folder Chrome loads unpacked, `paths.smokeDist` in the main checkout, shared by every worktree; the copied manifest's description names the checkout and the build time (`--help` gives the reload steps; a project's `package.json` script calls it as `agent-kit smoke-dist`); `kit tools [--yes] [--check] [--only rtk,codegraph] [--index]` asks before each install, Y by default, and only prints the plan where there is no terminal; it also offers the kit launcher (`--only kit`), `~/.local/bin/kit`, which runs the user-scope core plugin's `kit` in your own terminal and never replaces a `kit` it did not write; `kit dotfiles <init \| apply \| collect \| check>` backs `/core:kit-dotfiles`; The commands behind the skills above; `kit dev [--run]` prints (or starts) the `claude --plugin-dir …` command that loads the project's enabled kit plugins from local kit checkouts ([using](../../docs/using.md) § 7); `kit dev-server` backs `/core:dev`; `kit update [--dry-run]` updates every kit plugin installed at user scope, from any marketplace: each marketplace, then each plugin with `--scope user`, one line per plugin with its old and new commit ([using](../../docs/using.md) § 3); `kit installs [--clean]` lists the project-scope copies of kit plugins that differ from the user copy or the channel, and clears them ([using](../../docs/using.md) § 3); `kit release [--yes]` cuts a kit repo's `stable` release ([changing](../../docs/changing.md), Releasing) |
| 4 | `kit-docs-parity [--ignore <glob>]... [path...]` | Checks that each `name.md` / `name.uk.md` pair keeps the same headings, tables, Mermaid blocks, command blocks and numbered items; a `name.uk.md` with no `name.md` fails. `kit.json` `docsParity.ignore` and each `--ignore` leave paths out (globs from the repo root; one matching a folder leaves out all under it), such as a folder of Ukrainian-only pages whose English pages come later; the summary line counts them |
| 5 | `test-summary [--junit <file>] [--coverage <file>]` | The last test run in a few lines, from the JUnit and coverage files it wrote: totals, each failure with its first message line and `file:line`, coverage totals (Cobertura, lcov or an Istanbul summary). For output RTK cannot condense: a Vitest run that names its own `--reporter` reaches `rtk vitest` unparsed and is cut at 2,000 characters, totals lost (#94); a plain run, browser mode included, is condensed from rtk 1.4.0 on. Run the tests with their output sent to a scratch file outside the repo, or one git ignores, then this. Exit 1 when a test failed, 2 without a JUnit file |
| 6 | `kit-step <<'KIT_STEP'` … `KIT_STEP` | Runs one check step, given verbatim on stdin through a quoted heredoc (or as arguments, joined), in `bash -c` when bash is on PATH, as the Bash tool runs it, else the platform's shell; through RTK's rewrite when `rtk` is on PATH, so the output stays condensed (`KIT_STEP_RTK=0` runs it as written). Passes its output through, exits with its exit code and ends with `kit-step: exit <code>, <seconds> s` on stderr, timed the same way on every OS. The `check-runner` agent wraps every step in it, since the Bash tool reports no elapsed time (#118). On Windows, which `bash` it finds first is unverified |
| 7 | `kit proof [<ref>] [--run [--all]]` | Which OSes the commit (default `HEAD`) is proven on, one line per OS in `kit.json` `osProof.want`: hosted CI, a passing local check recorded for its tree, or `unproven on <os>`. Exit codes: plain `kit proof` 0 when every wanted OS is proven, 1 while one is not; `--run` 0 when its check passed and 1 when it failed, an OS still waiting for its proof (another OS's CI starts on the push) named in the lines and a closing `not proven yet on <os>` line but not failing it; `--run --all` 1 also while a wanted OS is unproven; 2 on a usage or `kit.json` error. `kit release` still refuses an unproven OS. The machine a developer works on is the runner for its own OS: when `kit-step` runs the project's own check (`commands.check` or `release.check`), it passes and the tree was clean and unchanged around it, kit-step records the run in the git common dir (`agent-kit/os-proof/`, never tracked, shared by worktrees, matched by tree so a fast-forward keeps it) and says so before its closing line; `--run` runs the check here and records it the same way. `kit release` and the session plugin's `forge-ci proof` print the same lines |

Skills call `node "${CLAUDE_PLUGIN_ROOT}/src/kit-cli.mjs" …`, which needs no PATH.

## kit.json fields read

| ID | Field | Read by |
| --- | --- | --- |
| 1 | `commands.check`, `lint`, `test`, `build`, and the `checks` suites | `/core:check` (never `commit`, `land` or `commitAudit`); `/core:check <suite>` runs one suite |
| 2 | `devServer.port`, `commands.dev` | `/core:dev` |
| 3 | `hooks.off` | every hook (ids above) |
| 4 | `ledger` | `shell-deletions` (runs only when `true`); `kit doctor` (then expects `session`) |
| 5 | `baseBranch` | `git-branch-context` |
| 6 | `lintOnEdit`, `lintOnEditStop` | `lint-edited-file` |
| 7 | the whole file | `kit doctor` validates it against the schema shipped in `schema/` |
| 8 | `release`, `commands.check` | `kit release`, in a kit's own repo |
| 9 | `docsParity.ignore` | `kit-docs-parity` |
| 10 | `commands.build`, `paths.dist`, `paths.smokeDist` | `kit smoke-dist` |
| 11 | `osProof` (`want`, `ci`) | `kit proof`, `kit release` (step 5b), `kit doctor`, `kit-step` (records for any project); `forge-ci proof` in the session plugin |

`lintOnEdit` takes one rule, or a list of rules so different files get different checks. A rule
is a command and optional globs; `{file}` is replaced by the quoted repo-relative path, or the path
is appended. A glob without `/` matches the file name anywhere; `{a,b}` alternates, and each part
may hold wildcards (`{*.ts,*.svelte}`). Every rule that matches runs, and
one failing does not stop the next. A rule's `generated` lists `{ "import", "declaration" }` pairs:
`import` globs an imported file's name, `declaration` is where the build writes its typings
(`{file}` the imported path, `{base}` it without its last extension, `{ext}` that extension), so a
failure while one is missing is only a note. `lintOnEditStop` is `failed` (the default) or `all`.
`checks` names suites of commands for `/core:check <suite>`;
a suite name may not repeat a `commands` key or `all`, and `/core:check` with no name runs `check`,
`lint` and `test` as before.

```json
{
  "lintOnEdit": [
    { "command": "pnpm exec eslint --no-warn-ignored {file}", "match": ["src/**/*.ts", "src/**/*.svelte"] },
    { "command": "pnpm exec oxlint {file}", "match": ["*.tsx"], "generated": [{ "import": "*.module.css", "declaration": "{file}.d.ts" }] },
    { "command": "pnpm run i18n:check", "match": ["src/locales/*.json"] }
  ],
  "lintOnEditStop": "all",
  "checks": { "i18n": ["pnpm run i18n:check", "pnpm run i18n:parity"], "docs": ["pnpm run docs:check"] }
}
```

**`kit.json` commands are executable config.** `lintOnEdit` commands run through the shell after
every edit, with no prompt, and `commands.*` and `checks` run when `/core:check` or `/core:dev`
asks. Trust a `kit.json` the way you trust project hooks in `.claude/settings.json`: read it in a
branch or a clone you did not write before Claude edits files there. Claude Code's hook list does
not show these commands, since the kit runs them _(unverified for `/hooks`)_.

## Inventory repo list

`/core:kit-inventory` reads the repos from your own configuration, never from the kit:
`~/.config/agent-kit/inventory.json` (or under `$XDG_CONFIG_HOME`). `reference` is the copy drift
is measured against; `extraRoots` and `extraFiles` add folders and files to scan.

```json
{ "repos": { "app": "~/code/my-app", "api": "~/code/my-api" }, "reference": "app", "extraFiles": ["lefthook.yml"] }
```

## Retiring project copies

A project that had its own copies of these files keeps them until someone retires them: `kit
doctor` and `/core:kit-adopt` list each one. Kit-owned files are named in
[kit-owned.json](kit-owned.json), plus every agent and skill of the plugin. Another plugin or an
overlay can ship its own `kit-owned.json`. Its `formerNames` (`skills` and `agents`, each old
name to new) keep a project copy under a renamed skill's or agent's old name kit-owned. An entry
`<file>#<key.path>` claims one key of a JSON
file (`.mcp.json#mcpServers.<name>`), so the project keeps its own keys there. A plugin's rule or
skill text copied under another name counts too: a `CLAUDE.md`, `AGENTS.md`, `.claude/rules/`,
`.claude/commands/` or `.claude/skills/*/` Markdown file that holds at least half the lines of a
plugin's `rules/*.md`, `SKILL.md` or a Markdown file beside a `SKILL.md` (such as `checks.md`), and
five or more. Doctor also lists the tests of kit-owned scripts, so they
go with the script: a `*.test.*` or `*.spec.*` file beside a listed script with the same name, or
one that imports it, even after the script itself is gone. It reads ownership from the plugins
installed for the project and from those this session loaded with `--plugin-dir` (read from the
running `claude` command line, _unverified_ beyond macOS and Linux; `KIT_PLUGIN_DIRS` or `kit doctor
--plugin-dir <path>` name them by hand), and warns when an enabled or loaded plugin's
`dependencies` are neither enabled nor loaded.
