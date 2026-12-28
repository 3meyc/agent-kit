# session plugin

**English** · [Українська](README.uk.md)

The session side of the kit: a ledger record per Claude Code session, hand-off and close-out
commands, commits that take only one session's files in a shared working tree, and the worktree
flow from set-up to landing. Depends on `core`.

```bash
claude plugin install session@agent-kit
```

## What it does

| ID | Part | What it does |
| --- | --- | --- |
| 1 | Session ledger | At every Stop, writes one Markdown record per session (intent, decisions, next, files touched) into the ledger folder and rebuilds its `INDEX.md`. At session start, puts a short brief of recent records and owed work into context, leaving out owed items that an auto-close rule settled ([using § 6](../../docs/using.md#6-keep-the-ledgers-next-list-short)) |
| 2 | Commit script | `git-commit-session` commits only this session's paths with `git commit --only`, stops when another session claims a path (not a side session sharing this session's worktree, nor the session whose worktree this one shares, nor this conversation's own record from before a fork or continuation on the same branch; a claim lapses once the claiming session's work or branch is merged), adds a `Session-Id` trailer, runs the project's commit audit on the committed paths, and counts the project's skipped optional steps (`preflight`) |
| 3 | Worktree flow | `worktree-flow` shows every worktree's base and verdict, predicts conflicts, lands a branch on its base by fast-forward only, merges into a branch no worktree has checked out (`merge <from> into <branch>`, refused on any predicted conflict), removes merged worktrees, and lists the branches on origin that the base already holds (`stale-remote`, read-only). `process-gate` says whether this branch's process files are on the checkout new worktree sessions read, before any is started. A SessionStart hook prepares each new linked worktree |
| 4 | Commands | `/handoff` writes the record mid-task; `/close-out` sorts the work, lands it and writes the session resume; `/close-siblings` lands the side sessions' work and deletes their merged branches, locally and on origin, on the user's word, and `/close-siblings integrate`, while they still work, merges their current tips in a throwaway tree, runs the checks there and tells each sub-session what broke; `/backlog` triages follow-ups into one Next column (☑︎ Right now, ↓ To issue or To backlog, □ Decision?, ☒︎ Drop, each row with its What and Why), picks rows of `<sdlc>/backlog.md` into a new session's charter and reviews rows that came due; `/git` runs git chores in the `git-ops` agent, `/git commit --review` reviews the diff before committing, and `/git merge <from> into <branch>` merges into a branch checked out nowhere; `/ui-fixes <scope>` starts a child session for UI fixes and enhancements of one area from one brief, filled from the project's scope map (`paths.uiScopes`); `/session:cleanup [<repo> …]` (typed by the user only) removes the worktrees no live session needs and deletes the local branches already in the integration branch, keeping anything uncommitted, unmerged or in use, and never pushes |
| 5 | Evolution pages | `process-evolution.md` and `features-evolution.md` in `paths.evolution`: one Mermaid flowchart each of how the way of working and the features grew, with a Sources table. `evolution` starts, lists what is missing, bumps and checks them. They are brought up to date once per release, from the changelog's `## Unreleased` lines and the process commits since the last release tag, through the `evolution` skill; core's `kit release` dry run names a page the release has not updated |

Commands are namespaced by Claude Code as `/session:handoff`, `/session:close-out`,
`/session:close-siblings`, `/session:backlog`, `/session:git`, `/session:ui-fixes` and `/session:cleanup`; the agent is `session:git-ops`. The short form
(`/handoff`) works while no other command has the same name.

A project adds its own close-out steps (a status check of its clones, rows in its own log) as a
skill named `session-ext-close-out` or `session-ext-close-out-<name>`: `/close-out` and
`/close-siblings` load every such skill listed in the session, in name order, before landing.

What the closing commands share is written once, in [references/closing.md](references/closing.md):
who counts as a child session, landing, the push, the CI wait, the issue close list, the triage,
the backlog file's format, starting follow-up sessions and Working together. Each command prints
the sections it follows when it loads (`scripts/session-ref.mjs <names>`) and cites them by name.
The desktop-app tools the commands call are listed once, in
[references/host-tools.md](references/host-tools.md), with their full names and the date each was
last confirmed; the commands use only the short names (`list_sessions`, `start_session`, `wrap_up`
…), so a renamed tool is fixed on that page. `sync_with_base_branch` is marked unverified there:
it could not be found, so landing falls back to `git merge --no-edit <base>`.

## Sub-sessions and the main session

A session that fans work out to sub-sessions lands them with `/close-siblings`. Steps that need the
whole merged tree, or that edit files every sub-session shares, run there once instead of in each
sub-session, where they repeat on overlapping diffs and conflict at the merge.

| ID | Step | In a sub-session | In the main session |
| --- | --- | --- | --- |
| 1 | `preflight` step with `"scope": "main"` (a docs review) | No reminder; named in the close-out resume as deferred to the parent | `/close-siblings` in its Check, after the merges, before the push; `/close-out` in a session with no parent |
| 2 | Extension skill whose description says `Main session only.` (`sdlc-ext-preflight`, `sdlc-ext-docs`, `session-ext-close-out`) | Skipped; recorded as `deferred to the parent: <skill>` | `/close-siblings` in its Check, against the merge base of its branch and its base |
| 3 | Whole `test` suite and `build` | `check`, `lint` and the tests that cover the changed files | `/close-siblings` in its Check, on the merged tree |
| 4 | Another session's ledger item done | Its own record's `## Next` says `mark done: <id8> <n> — <why>`; `session-ledger --done` refuses | `/close-siblings` runs, after its merges, `session-ledger --done` |
| 5 | `kit.json` `parentFiles` and top-level `<paths.sdlc>/*.md` (changelog lines, roadmap and backlog ticks, release notes) | Its record's `## Next` says `for the parent: <file>: <edit>`; the `parent-files-guard` hook refuses the edit, and a commit of one is refused (exit 10). The user's word lets a path through: `worktree-flow allow <glob>` for this branch, or `--allow-parent-file <path>` for one commit, which then prints `parent-files:` | `/close-siblings` writes them after its merges |
| 6 | A conflict in a generated file, in `<paths.sdlc>/backlog.md` or in the ledger's `INDEX.md` | `worktree-flow regenerate` merges the backlog by its rows, rebuilds the files a `kit.json` `regenerate` rule names, and rebuilds the index from the merged records | The same, when merging the sub-sessions |
| 6a | Files the kit's own hooks write: the ledger's `INDEX.md` when it is what the generator writes now (ignoring only the `uncommitted` flag git computes) or, stale since, the very text it last wrote, untouched (a hash in the worktree's git folder; `session-ledger --index --check` says which), and CodeGraph's own untracked files in `.codegraph/` (named one by one; anything else there, and an edited or staged index, is work, which `land` names) | Never the session's work: `worktree-flow` does not count them as uncommitted, so they block no landing, and the commit's `--refresh` rewrites an untouched index after a record changes. `INDEX.md` is generated: the Stop hook rewrites it at every Stop, an edit included; between Stops, `remove`, `land` and the refresh never write over an edit made since the last Stop, they name it; and `remove` first checks what git would refuse (a locked worktree, a checked-out submodule or nested repository, a file in `.codegraph/` CodeGraph does not write) and clears nothing then; otherwise it clears them, prints `cleared: …`, and runs `git worktree remove` without `--force`; `git-commit-session --worktree` or a folder leaves them out unless named exactly, and prints `left out (kit-written): …`; the ledger never claims them; `conflicts` does not predict a conflict on the index, which `regenerate` rebuilds | The same |
| 7 | A follow-up found along the way | No session card mid-task; at its close-out it does the Right now rows that fit and opens the To issue rows' issues, and only the Decision rows go to its record's `## Next` with their What and `— why:` | `/close-siblings` decides them in its review, against the main session's charter (Triage): Right now, To issue, To backlog (`<paths.sdlc>/backlog.md`), or Drop |
| 8 | Landing its branch | Its brief says who lands it (the sub-session at its `/close-out`, the default for a build session, which then runs CI on its branch first, pushes and closes its issues itself; or the parent when notified, when it integrates several siblings) with a line `Lands on <branch>, owned by <session>`, and which decisions go back to that session. Its brief also asks it to keep its task list current and to prove its result on real inputs before it reports. It reports to that session with a message when done or blocked, without asking the user first, and the parent messages its sub-sessions the same way; every other action still needs the user's word. Scope the user adds to it directly after the brief is named in its report as `added after the brief` and is not landed by it: the owning session checks it first | Whether a branch landed is read from git (`git log <base>`, `git reflog <base>`, the branch's existence, `git merge-base --is-ancestor`), never from a session's note or an archive notice |
| 9 | Starting a sub-session into a worktree | Starts none while its parent is open | `worktree-flow process-gate` first. A worktree session reads the `.claude/` of the checkout its worktree sits in, not its branch's, so a process change (settings, skills, agents, commands, rules, MCP config, `CLAUDE.md`, `kit.json`) not yet in that checkout's working tree reaches no sub-session. Exit 1 names the files; none starts until the change lands there or the user says otherwise |

Whether this is a sub-session is the desktop app's answer (Child or top-level, in the shared
[closing procedures](references/closing.md)). The scripts
cannot ask the app, so they read git: `worktree-flow role child` records it, and a recorded base on
another session's `claude/*` branch means child too; `worktree-flow role` shows which. With
neither, a script treats the session as the main one and behaves as before.

## Follow-ups: charter, triage, backlog

A session that starts sub-sessions works from a fixed **charter**, the items it set out to do.
Follow-ups found along the way never start sessions mid-task: they wait in the ledger's
`## Next`, each with its What and Why, until the close-out's triage gives each its Next.
The triage spends the context the session still has, and leaves nothing behind in `## Next`.

```mermaid
flowchart TD
  R["Root session<br/>charter: T1, T2, T3"] --> C1["Child T1"] & C2["Child T2"] & C3["Child T3"]
  C1 & C2 & C3 -- "Decision rows in ## Next,<br/>each with — why:" --> CS["/close-siblings<br/>merge, triage, land"]
  CS --> T["Triage table<br/>What · Why · Source · Next"]
  I["/close-out or /backlog triage<br/>open ## Next items"] --> T
  T -- "Right now" --> H(["Done here, or a started<br/>fork or fresh sub-session"])
  T -- "To issue, To backlog" --> L(["Issue opened, or a<br/>backlog row"])
  T -- "Decision?" --> V(["Carried out as the pick;<br/>left open: backlog row"])
  T -- "Drop" --> D(["Marked done"])
  L --> B["backlog.md"]
  V --> B
  B --> P["/backlog pick B3 B7<br/>rows become a charter"]
  B --> E["/backlog review<br/>due rows asked again"]
  P --> R2["New root session"]
  classDef session fill:#8da2d626,stroke:#8da2d6,stroke-width:2px
  classDef command fill:#7cc7bd26,stroke:#7cc7bd,stroke-width:2px
  classDef record fill:#adb5bd26,stroke:#adb5bd,stroke-width:2px
  class R,C1,C2,C3,R2 session
  class CS,I,P,E command
  class T,H,L,V,D,B record
```

- <small>navy — sessions</small>
- <small>teal — commands</small>
- <small>gray — the triage table, its outcomes and the backlog</small>

Each row gets one **Next**, its marker in that cell only:

1. **☑︎ Right now** when it is clear and needs no choice from the user, and the context is in
   this session or leaving it hurts (a defect a user sees, a release blocker, an unfinished
   charter item): small ones are done before the landing; bigger ones start as sub-sessions after
   it, forked when the evidence lives in the conversation, fresh with a brief when it lives in
   files, never as a proposal card that expires unseen. Accepting the row adds it to the charter.
2. **↓ To issue** or **To backlog** when it is real and clear but not for now: an issue in the
   kit's repo (a kit gap) or in the project's own tracker (a GitHub or GitLab remote with a
   signed-in CLI, unless `kit.json` `closeOut.tracker` is `"backlog"`), else a backlog row. With
   `not before <date>: <reason>` a backlog row is asked about again on that date (an issue
   carries the date in its body); without, it is a `logged` row that never comes due.
3. **□ Decision?** when it needs the user: a choice of approach, a priority, a cost only they
   can weigh. The proposed pick stands beside it and the Why says what it hangs on; one the user
   leaves open becomes a backlog row.
4. **☒︎ Drop** an item whose Why does not hold up, with the reason.
5. A check only the user can make (a live system behind their sign-in, a fetch only their VPN
   reaches, hand testing in a built app) is never a `## Next` item, a `/handoff` item or a triage
   row: the recap or report says it once as not run, and it is theirs from there. One already open
   in an older record is proposed Drop, so it leaves the inbox.
6. The user answers the table by ids, giving a row another Next or leaving a Decision open
   (`F1 issue, F3 fork, F4 backlog, F5 drop, F6 open`); unnamed rows keep the proposal.
7. A sub-session runs its Right now and To issue rows at its own close-out, while it has the
   context, and leaves only its Decision rows to its parent.
8. A `deferred` backlog row is due on its `not before` date (14 days after it was added unless
   the triage named one), an `open` row 14 days after it was added. `/backlog review` asks about
   due rows again; nothing leaves the backlog on a date alone.
9. `<paths.sdlc>/backlog.md` is written by main sessions only; one session at a time picks and
   reviews rows, normally a daily one. It merges as text: two sessions that change it at once
   conflict, and `worktree-flow regenerate` settles the conflict by the rows' Source, so a row
   either side removed stays removed and a row either side added lands once. Rows compare
   without their padding, and a table either side kept padded the way Prettier pads one comes
   out padded again, so a formatter check passes on the merge commit (#78). The clone's
   `.git/info/attributes` sets `merge=text` for it (written by the `worktree-setup` hook and by
   `worktree-flow conflicts`), since a branch cut while `.gitattributes` still said
   `merge=union` would otherwise bring picked rows back (#56); `conflicts` names such a line
   until `/backlog` deletes it.

## Known limits

Kept on purpose, each with its reason (#93, #121):

1. **The parent-files guard reads paths, not intent.** A sub-session that edits the main
   checkout's guarded file by its absolute path passes it. That edit sits in another checkout, so
   it never lands with the sub-session's branch, and `worktree-flow land` refuses while the
   checkout holding the base has an uncommitted edit in a file the landing changes.
2. **A stood-for CI proof covers what it names.** When the pushed commit has no run of its own,
   `forge-ci proof` reads the runs of its branch's newest commit and exits 0 when they are green,
   even when that commit lists fewer workflows: path and branch filters make the expected set
   unknowable from the forge. The verdict names the workflows it covers; green means those only.
3. **An interrupted `worktree-flow integrate`** (Ctrl-C mid-merge) may leave its throwaway tree
   half made: `worktree-flow integrate --clean <path>` removes it once it carries its mark, else
   delete the folder and run `git worktree prune`. No empty hooks folder is left: hooks are looked
   up in a folder nobody makes.
4. **One ledger index stamp per git folder** (each worktree has its own). Two ledgers in one
   checkout share it, so an untouched but stale index of the other reads as edited: a landing
   stops and names it, with the way out, rather than writing over an edit.
5. **`ciProof` evidence.** A runner's set-up lines can match a loose pattern, which an anchored
   whole-line pattern settles; colour stripping in step output and the GitLab log read have no
   live evidence yet (unverified).
6. **The ledger's `INDEX.md` stays tracked** where a project tracks it: sessions leave it out of
   their commits, a merge that conflicts on it stages it rebuilt from the merged records
   (`worktree-flow regenerate`), and `kit release` leaves an unstaged rewrite of it out of its
   clean-tree check. No merge driver: it would need an install in every clone, and the rebuild
   already settles the conflict. Not untracked either: an older branch that still commits it would
   meet an untracked base in a modify/delete conflict that the rebuild does not settle.

## Hook ids

Claude Code cannot switch off one hook of a plugin, so every hook here reads `kit.json`
`hooks.off` and exits 0 without doing anything when its id is listed. The ledger hooks also stay
quiet unless `kit.json` sets `"ledger": true`.

| ID | Hook id | Event | Needs `"ledger": true` | What it does |
| --- | --- | --- | --- | --- |
| 1 | `ledger-stop` | Stop | yes | Writes the session's record and `INDEX.md`; none for a side session sharing another session's worktree, whose parent writes it from its report (#47) |
| 2 | `ledger-brief` | SessionStart | yes | Prints the brief of recent records into the session's context, then the record rules (also with an empty ledger); a side session sharing another session's worktree is told to hand its record's text to its parent instead |
| 3 | `ledger-shell-deletions` | (none here: core's `shell-deletions`) | yes | Former copy of core's `shell-deletions` hook, which snapshots tracked files a script deletes so the record credits the deletion. Both ran and logged every snapshot twice, so only core's remains; listing this id still switches it off |
| 4 | `ledger-summarize` | (spawned by `ledger-stop`) | yes | Fills a record nobody wrote with a cheap model through `claude -p`. Spends tokens; list it to turn it off, or set `LEDGER_NO_SUMMARY=1` |
| 5 | `worktree-setup` | SessionStart | no | In a new linked worktree: installs dependencies (`commands.install`, else pnpm or npm from the lockfile), builds a CodeGraph index when the main checkout has one, trusts RTK filters already trusted elsewhere. Each step is skipped when its tool is not installed. A worktree the app cut from an older commit (no commits of its own, `baseBranch` moved past it) gets a line naming the `worktree-flow adopt <base>` that moves it to the current files. In every checkout of a project with a `kit.json`, the main one too, it quietly adds `<paths.sdlc>/backlog.md merge=text` to the clone's `.git/info/attributes` |
| 6 | `parent-files-guard` | PreToolUse (Edit, Write, MultiEdit, NotebookEdit) | no | In a sub-session, refuses an edit to a path only the main session edits (`parentFiles`, a top-level `<paths.sdlc>/*.md`), naming the branch the parent lands it on; `worktree-flow allow <glob>` records the user's word that lets one through for this branch (`--clear` forgets them), and `worktree-flow role main` tells a top-level session on a `claude/…` base that it is no child. It stops accidents, not intent: a session can run `worktree-flow allow` itself, and a shell write gets past it, where `git-commit-session` refuses the commit instead (#90) |

```json
{ "hooks": { "off": ["ledger-summarize", "worktree-setup"] } }
```

## kit.json fields it reads

| ID | Field | Default | Used by |
| --- | --- | --- | --- |
| 1 | `ledger` | `false` | Every ledger hook; `session-ledger` writes no record without it |
| 2 | `paths.ledger` | `.claude/ledger` | Where records, `INDEX.md` and `archive/` live |
| 3 | `paths.sdlc` | `docs/sdlc` | `worktree-flow` reads an item's `base:` from `<item>/intent.md`; `git-commit-session --worktree` accepts renames inside it as the session's |
| 4 | `paths.recipes` | `docs/recipes` | `/close-out` and `/handoff` name areas by recipe |
| 5 | `baseBranch` | `dev` | `worktree-flow` prefers it when guessing a base; `/git branch` cuts from it |
| 6 | `itemPrefix` | none | `/git branch <ITEM-ID>` and commit footers |
| 7 | `commands.commitAudit` | none | Run after each commit that holds code; its output is shown, never its exit code. `{files}` in it becomes the committed paths, quoted; they are also in `KIT_COMMIT_PATHS`, one per line, so the audit can report only findings in them |
| 8 | `commands.check`, `lint`, `test`, `build` | none | The checks `/close-out` and `/close-siblings` run before landing |
| 9 | `devServer.port` | none | The closing line of the worktree set-up |
| 10 | `commands.commitMessage` | none | Checks a new commit message before `git-commit-session` commits; `{file}` becomes the quoted path of a file with the message (appended without it); a non-zero exit refuses the commit (exit 9) |
| 11 | `hooks.off` | `[]` | The hook ids above |
| 12 | `commands.install` | lockfile guess | The worktree set-up's install step, run through the shell when a known lockfile is newer than the last install |
| 13 | `preflight` | none | Optional steps to run now and then before committing; each commit they touch counts a skip, shown once it reaches `remindAfter` |
| 14 | `paths.evolution` | `docs/evolution` | Where `evolution` and `kit release` find the evolution pages; none there means the project keeps none |
| 15 | `commitSubject` | Conventional Commits | The subject form `/git commit` writes, a template such as `<slug>: <subject>` (`<type>`, `<scope>`, `<slug>`, `<ITEM-ID>`, `<subject>`); `git-branch-context` passes it to `git-ops` |
| 16 | `commands.evolutionRender` | none | Renders a page's printable version after `evolution bump`; `{page}` becomes the quoted page path (appended without it) |
| 17 | `paths.uiScopes` | `docs/ui-scopes.md` | `/ui-fixes`: the app's areas with their code letters, harness routes, folders and docs (§ Harness, Scopes, Names, Brief additions) |
| 18 | `ledgerAutoClose.questionDays` | `7` | Days after a record was last active before its `Open question at Stop` item counts as closed: hidden from the brief, listed apart by `--owed`, marked by `--sweep` |
| 19 | `parentFiles` | `[]` | Globs of shared files only the main session edits; in a sub-session the `parent-files-guard` hook refuses an edit of one and `git-commit-session` a commit of one (exit 10), unless the user let it through |
| 20 | `regenerate` | none | `[{ "match": [globs], "command": "…" }]`: generated files `worktree-flow regenerate` rebuilds after a merge conflict |
| 20a | `ciProof` | none | `{ "<job>": "<regex>" }`: the line each CI job prints when its gate PASSED (a matrix key names every leg). `forge-ci proof` reads each named green job's log and prints the matched line. Every job a key names must show its line: a green job without one, or a named job skipped or allowed to fail in a green run (its gate did not run), is exit 7; a broken `kit.json`, an entry that is not a pattern, an invalid pattern, a log it cannot read or that is empty, or a name no job has is exit 8, never a pass. Write the whole passing line, anchored: `^Quality gate passed$`; never `Quality gate (passed\|failed)`, which a failed gate matches too, and never an unanchored fragment, since a tool such as npm echoes the command that prints it (`> ./gate.sh && echo "Quality gate passed"`); a pattern that matches an empty line is refused. On GitHub the runner's echo of the step (`##[group]Run …` to `##[endgroup]`, as gh 2.105 printed it) and other `##[…]` lines never count; a gate that reports only through a workflow command (`::notice::`) or inside a group its script names `Run …` cannot be proven. On GitLab, whose trace echoes script lines as `$ <command>`, anchor the same way; the GitLab log read is unverified against a live instance. A `kit.json` that does not parse stops `proof` with "could not read kit.json" (exit 8), with or without a `ciProof` |
| 21 | `closeOut.feedback` | `true` | `/close-out` and `/close-siblings` show Working together right after the opening paragraphs, before the lists and the triage table (Claude's `W1` … `Wn`, as many as the session really has or none, first-person points on where the work is heading, what was missed and how the conversation went, and a line inviting yours, answered with the landing choice); every point goes into the record's `## Working together`, the brief shows the newest, and a repeat gets a proposed line for its one home file; `false` leaves it out |
| 23 | `closeOut.sessionModel` | `"opus"` | The model a follow-up session that builds from an agreed spec or plan starts on (a triage's `Right now: fresh` row, `/backlog pick`, `/ui-fixes`): a model id, or a family word that becomes that family's newest id. A session that designs or decides (it opens with `/sdlc:intent`) and a forked one keep the parent's model; the new session's first reply names the model it got |
| 24 | `closeOut.sessionEffort` | `"high"` | The reasoning effort such a build session starts at: `low`, `medium`, `high`, `xhigh` or `max` |
| 25 | `closeOut.branchCi` | `false` | `true`: a session that owns its landing pushes its branch and lands only on green CI there (Landing, step 5), for a project whose CI runs on session-branch pushes. `false`: it lands on its local check, and the run after the base's push is the CI proof |
| 22 | `cleanup.keep`, `cleanup.repos` | `[]`, `[]` | `/session:cleanup`: local branch names or globs it never deletes (besides `main`, `master`, `dev` and `baseBranch`), and other repositories it checks with this one when run without arguments, relative to the repo root |

`preflight` names a project's optional steps, never a tool the kit knows: each has a
`description`, an optional `command`, optional `match` globs (left out: any commit outside the
ledger), `remindAfter` (default 1) and `scope` (`any`, the default, or `main`: run once in the main
session, never reminded in a sub-session). The counts live in the repository's common git folder,
shared by its worktrees, so a sub-session's commits count towards the parent's run.
`preflight run <id>` runs the command and clears the count on success; `preflight done <id>` clears
a step that ran another way, such as a skill.

```json
{
  "commands": { "commitAudit": "npx some-audit --base HEAD~1 --only {files}" },
  "preflight": {
    "docs-review": { "description": "Docs review: the project's docs-review skill", "match": ["docs/**", "*.md"], "remindAfter": 3, "scope": "main" },
    "audit": { "description": "Dead-code and dependency audit", "command": "pnpm run audit" }
  },
  "parentFiles": ["CHANGELOG.md", "docs/roadmap.md"],
  "regenerate": [{ "match": ["src/i18n/types.ts"], "command": "pnpm run i18n:types" }]
}
```

The checkout comes from the hook payload's `cwd` (or the shell's working directory), so a worktree
session works on the worktree's own `kit.json`, ledger and files.

## Commands on the Bash PATH

The plugin's `bin/` is on the Bash tool's PATH in a session. Agents and commands call these;
a project may allow them in `.claude/settings.json` (`Bash(session-ledger --files:*)` and so on).

| ID | Command | What it does |
| --- | --- | --- |
| 1 | `session-ledger` | `--files`, `--record`, `--refresh`, `--conflicts`, `--owed`, `--done`, `--sweep`, `--archive`, `--index`, `--backfill`; `--help` lists them |
| 2 | `git-commit-session` | Commit by path; `--help` lists flags and exit codes |
| 3 | `worktree-flow` | `status`, `resolve`, `base`, `role`, `allow`, `adopt`, `deps`, `conflicts`, `land`, `regenerate`, `integrate`, `remove`, `stale-remote`, `issues`, `process-gate`; `--help` lists them. `process-gate` exits 1, naming the files, when the process files this branch changed since its merge base with the checkout new worktree sessions read (the one this worktree sits in, else the main checkout) differ from that checkout's working tree; `.claude/settings.json` is named by the plugins it turns on and off. `adopt <base>` moves a fresh worktree onto `<base>`, then, when a lockfile or package manifest differs between the two commits or `node_modules` is missing, runs `kit.json` `commands.install` (spawned without a shell; a command with shell syntax, or none set, gets a hint instead). A failed install is reported; the move stands. `deps [<from>]` applies the same rule after merging the base in, from `ORIG_HEAD`. `land` installs nothing, but when what it landed changed a lockfile or manifest it names the checkout that holds the base and its install command (`commands.install`), since that checkout keeps the dependencies of the old commit; installing in a checkout other sessions use is the user's call (#126). When nothing it landed touched one, it still names that checkout when its install was already behind its own lockfile, read from the package manager's own record of the install: npm's `node_modules/.package-lock.json`, pnpm's `node_modules/.pnpm/lock.yaml`, yarn 1's `node_modules/.yarn-integrity`. A yarn 2+ lockfile is not read, so a checkout on it is never named. `conflicts` first sets `merge=text` for the backlog in the clone's `.git/info/attributes` and names a `merge=union` line for it left in `.gitattributes`; `regenerate` merges a conflicted backlog by its rows and rebuilds a conflicted ledger `INDEX.md` from the merged records (`session-ledger --index`). `integrate [<branch>…] [--onto <ref>]` merges sub-session branches (by default every worktree branch whose base is this one) into a throwaway detached worktree in the temp folder, leaving out and naming one that conflicts, installs dependencies there and prints the folder for the checks; it moves no branch, and `integrate --clean <folder>` deletes only a tree it made |
| 4 | `worktree-setup` | The set-up the `worktree-setup` hook runs |
| 5 | `git-branch-context` | Core's command (this plugin depends on core), not this plugin's: one JSON shape for every reader, of which `/git` reads `baseBranch`, `itemPrefix`, `commitSubject` and `linkedWorktree` |
| 6 | `ledger-export` | Renders a record as a hand-off file outside the repo (`/handoff --export`) |
| 7 | `scan-ledger-secrets` | Pre-commit backstop: fails on secret-shaped text in staged records (without paths: the staged files in the ledger folder), and on a staged record it cannot read whole (over 64 MiB), named as too large to scan, or a named path not in the index |
| 8 | `preflight` | `status [--scope main]`, `run <id>`, `done <id>` for the `kit.json` `preflight` steps |
| 9 | `evolution` | `status [--since-release [<tag>] \| --base <ref>]`, `init`, `bump <page>`, `check` for the evolution pages; `--help` lists them |
| 10 | `kit-repo` | `<plugin\|plugin@marketplace\|path> [--json]`: the GitHub repo a kit gap is opened in, from the plugin's marketplace source, for `/close-out` and `/handoff` |
| 11 | `forge-ci` | `proof <ref>`, `runs <ref>`, `wait <id>`, `failed <id>`, `newest <base> --contains <ref>`: the CI runs of a pushed commit on origin's forge, GitHub Actions through `gh` or GitLab pipelines through `glab`. `proof`, the CI wait in `/close-out` and `/close-siblings`, does the rest in one call: it waits for the commit's runs, follows a run cancelled for a newer push to the one that took over, prints one line per job and names every job that did not succeed (failed, cancelled, never picked up by a runner, allowed to fail) with the forge's reason and the end of its log, and tells the result by its exit code. With `kit.json` `osProof`, `proof` then prints one line per wanted OS saying where its proof comes from: hosted CI, a passing local check recorded for the commit's tree on this machine (core's `kit-step` records it; the machine a developer works on is the runner for its own OS), or `unproven on <os>`; those lines never change the exit or the verdict, so an OS hosted CI leaves out never reads as red CI; `--help` lists them |
| 12 | `git-push-session [<branch>]` | Pushes the current branch, or the named local branch whether checked out or not, to its upstream, or to `origin` setting the upstream, with one explicit refspec and never forced. It refuses any argument but one local branch name (a flag, a `+` refspec, `src:dst`) before git runs, so `/git` can pre-approve it where a `git push` rule would also pass `--force`. Also refuses a detached HEAD with no branch named, a mirror remote and an upstream of another name; `--help` lists the exit codes |
| 13 | `git-branch-session create <name> <start> \| rename <name>` | Creates a branch at `<start>` (a local branch or `origin/<branch>`) without switching to it, or renames the current one. Refuses a flag, an invalid name, a name taken here or on `origin` and a missing start point before git runs, so `/git` can pre-approve it where a `git branch` rule would also pass `-D` or `--force`; never deletes, forces or switches. The branch is left with no upstream of another name, so the first `git-push-session` sets its own |

Outside a session (a shell, a git hook), plugin commands are not on PATH. For the secret scan in a
git hook, add this repo as a dev dependency (`github:3meyc/agent-kit#<ref>`) and call
`agent-kit ledger-scan-secrets` (for example from lefthook's `pre-commit`); anything else runs
directly as `node <plugin>/scripts/<name>.mjs`.
