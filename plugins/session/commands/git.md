---
description: Git chore in a Sonnet sub-agent — status, commit [--review], amend, commit and push, push, pull, branch <ITEM-ID>, merge <from> into <branch>, close the ledger — committed by this session's own file list
context: fork
agent: session:git-ops
argument-hint: status | commit [--review] | amend [reword] | commit and push | push | pull | branch APP-123 [type] [title] | merge dev into feat/x | close the ledger
allowed-tools: Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git-push-session:*), Bash(git-branch-session:*), Bash(git pull --ff-only), Bash(git fetch origin), Bash(git rev-parse:*), Bash(git rev-list:*), Bash(git-commit-session:*), Bash(session-ledger:*), Bash(git-branch-context:*), Bash(preflight:*), Bash(worktree-flow merge:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/preflight.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/git-branch-context.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/git-push-session.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/git-branch-session.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs merge:*)
---

Operation: $ARGUMENTS

Files this session edited and still dirty (the only paths you may commit, plus any the operation names):

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs --files`

This session's record (the eight characters after the date are the id for `--session`; written now when the session has none yet; empty when the project keeps no ledger or the session has nothing to record — then use the session id itself, or omit `--session`):

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs --record`

Branch context (`baseBranch` and `itemPrefix` come from the project's `kit.json`):

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/git-branch-context.mjs`

Working tree now:

!`git status --short`

Optional pre-commit steps (`kit.json` `preflight`) and the commits made since each last ran:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/preflight.mjs status`

Commit with `git-commit-session --session <id> -- <paths>`, fed by a quoted heredoc, so the multi-line message needs no file and no shell expansion (PowerShell: `--message-file`). In a linked worktree session: `--worktree --session <id>`, no paths; during a merge (`MERGE_HEAD`) the same call concludes it, with no stdin, git's merge message and the attribution as `--trailer`, and exit 7 names a path still unresolved; a body given for the merge (why a conflict went one way) goes in with `--body-file <scratch file>`, under git's merge subject. An amend adds `--amend` and keeps HEAD's message (no stdin); the script refuses (exit 5) unless HEAD is this session's own unpushed, non-merge commit. Exit 8 names a path staged as deleted (`git rm --cached`) whose file is still on disk: delete it from disk, then commit again. Close the ledger with `--close-ledger --push` and no paths, from this working directory: the script reaches the main checkout itself.

Attribution trailer: the `Co-Authored-By` line in the operation above, as the last line of the body. Only when the operation carries none, use your own.

Why by path: other sessions usually share this working tree, and its index. Take the paths from
`session-ledger --files <session-id>` (the id is the last directory of your scratchpad path; a bare
`--files` uses the calling session's own id) and commit them with
`git-commit-session --session <session-id> -- <paths>`, never `git add` plus a bare `git commit`:
it commits with `--only`, so a neighbour's staged files stay out of the commit and stay staged, and
it stops when another session also claims one of the paths. The `git-ops` agent has the full rule.
The list covers edits made through Edit/Write and through shell commands alike; compare it with
`git status` only when a script wrote something it did not name. "Close the ledger" means: commit
the main checkout's dirty records in the ledger folder (`kit.json` `paths.ledger`) as
`chore(ledger): close session records` and push, through `git-commit-session --close-ledger --push`,
which reaches the main checkout from any worktree session. It is only for records of sessions that
never committed (a questions-only session, one that stopped before its commit); a committing
session's record already rides in its commit.

The message follows the house style in the `git-ops` agent: the subject form `kit.json`
`commitSubject` sets, else Conventional Commits. After a commit
with code in it, the project's `kit.json` `commands.commitAudit` runs, when it is set, and the
script prints its output under a `commit-audit:` line; relay a `commit-audit:` block that names
findings to the user. `{files}` in that command becomes the committed paths (also in
`KIT_COMMIT_PATHS`), so the audit can report only what this commit touched.

Each commit also counts a skip for every `kit.json` `preflight` step it touches (optional steps such
as a docs review or an audit), and the script prints a `preflight:` line for a step that is due;
relay those lines. `preflight run <id>` runs a step's command and clears its count; `preflight done
<id>` clears a step that ran another way. Never run a step unasked: say which are due. A step
scoped to the main session (`[main session]` in the status above) prints no line in a sub-session:
its parent runs it on the merged tree (`/close-siblings`, Check).

In a sub-session, a commit that holds a parent-owned path (a `kit.json` `parentFiles` one, or a
top-level `<paths.sdlc>/*.md` file such as the backlog) is refused with exit 10 and commits
nothing, unless `--allow-parent-file <path>` names it on the user's word or `worktree-flow allow`
recorded it; a path let through prints a `parent-files:` line; relay either. Those files (a changelog, roadmaps, backlog rows) are the parent's to write: the
session undoes the edit and lists it in its record's `## Next` (`/close-out`, Main-session
steps).

`merge <from> into <branch>` merges into a local branch no worktree has checked out, through
`worktree-flow merge <from> into <branch> --trailer "<Co-Authored-By line>"`: it predicts conflicts
and refuses on any, builds the merge commit without a checkout, and moves the branch only from the
tip it read. Its `Session-Id` trailer is what lists the merge in this session's record. A branch
checked out somewhere is merged there instead, by that worktree's session.

`commit --review` (also `commit and push --review`) adds a review pass before the commit: the agent
reads the whole diff of the paths, reports findings, and commits only when none of them blocks. Route an amend only after the user asked for it, and say so in the operation
text; the script refuses one that would rewrite another session's commit or pushed history.

Pre-approved git writes are `git-push-session`, `git-branch-session`, and `git pull --ff-only` and
`git fetch origin` exactly as written (a `+` refspec after either would overwrite a local branch). A wildcard rule on `git push` or `git branch` would also pass `--force`, a `+`
refspec or `git branch -D` (a `*` in a permission rule matches any text), so both go through
commands that refuse any argument of their own they do not expect before git runs. That guards
only their own arguments: whether these rules reach this forked agent at all, and whether the
matcher stops a second command chained after one, are unverified (docs/spikes.md S12). `git-push-session [<branch>]` pushes the
current branch, or the one local branch it names, to its upstream (setting one on `origin` when
there is none) and never forces. `git-branch-session create <name> <start>` makes a branch at
`<start>` without switching to it, and `git-branch-session rename <name>` renames the current one;
neither deletes, forces or overwrites a branch, and neither leaves an upstream of another name.

Run the operation and return the three-part report: Result, Staged, Left alone.
