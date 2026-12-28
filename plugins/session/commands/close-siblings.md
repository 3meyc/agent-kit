---
description: Land the work of this session's side sessions — review each sub-session and its branch, merge the finished ones into this branch, run the checks on the merged tree, land this branch on its base, push on the user's word, archive the merged sub-sessions and delete their merged branches, locally and on origin; or, with `integrate`, while they still work, merge their tips in a throwaway tree and run the checks there
argument-hint: [base] [land | land and push] | integrate [<branch>…]
allowed-tools: Bash(worktree-flow:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs:*), Bash(preflight:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/preflight.mjs:*), Bash(session-ledger:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs:*), Bash(git status:*), Bash(git log:*), Bash(git reflog:*), Bash(git merge-base:*), Bash(git rev-parse:*), Bash(git branch -d:*), Bash(forge-ci:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/forge-ci.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ref.mjs:*)
---

Arguments: $ARGUMENTS

This worktree and every other one:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs status`

Predicted conflicts with the base and with the other active worktrees (committed work only):

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs conflicts`

Change no code except to resolve a merge. Never reset, rebase or stash. Push only when the
user's answer says push. The base is the argument, else the SDLC item's `base:`, else what
`worktree-flow base` recorded or guessed (`kit.json` `baseBranch` first among the branches
holding the most of this one; never a `backup/` branch). The session tools
below exist in the desktop app; elsewhere, ask the user which branches are the sub-sessions'.

With `integrate` as the argument, the sub-sessions are still working: run only § 7 and stop.
Nothing is merged into this branch, landed, pushed or archived.

## 1. Review the sub-sessions

1. `list_sessions` with `linked: true`, `include_archived: true`. The
   sub-sessions are the ones this session started and their descendants (follow `startedBy`);
   leave the sessions of this session's parent and siblings alone.
2. Per sub-session: `isRunning`, its branch, `git -C <cwd> status --porcelain`, and its last report
   (`list_events` when the note was cut). **Finished** means idle, nothing
   uncommitted, and a last report that names no running or pending work. Whether its branch
   already landed is read from git, never from its note or an archive notice (a session archived
   while it asked about landing may have landed seconds before): `git log <base>`,
   `git reflog <base>`, whether `refs/heads/<branch>` still exists, and
   `git merge-base --is-ancestor <branch> <base>`. One whose brief says `owned by you` lands,
   pushes and closes its issues itself: its row says from git whether it landed, and it is not
   reviewed, merged, re-checked, triaged (step 5) or archived (§ 5) here (Follow-up sessions,
   item 7).
3. Per branch: `git log --oneline HEAD..refs/heads/<branch>`, and which branches already contain
   HEAD or each other (`git merge-base --is-ancestor`). Merge only the outermost branch; the ones it
   contains come along.
4. Read every commit that changes a test, an e2e spec, an eval expectation or a rule. A loosened
   expectation needs the user's decision recorded in the commit or its evidence; without it the
   branch is not finished. Scope a sub-session's report or record names as `added after the
   brief` (Follow-up sessions, item 5) is checked here against this session's charter: shown in
   the review table, it joins the charter on the user's § 6 answer; until then the branch is not
   finished.
5. Per finished sub-session, its record's open `## Next` (found by its branch, when the project
   keeps a ledger): each item is a row of one triage table against this session's charter
   (What, Why, Source and the proposed Next: ☑︎ Right now, ↓ To issue or To backlog, □ Decision?
   with its pick, or ☒︎ Drop), exactly as Triage says. A sub-session already ran its own Right now
   and To issue rows at its close-out, so most of what reaches this step is Decision rows; an
   older record's items may take any Next. After the user's § 6 answer: a `Right now: here` row
   is done here, after the merges and before § 3's checks; a `fork` or `fresh` row is started as
   a session of its own after § 4's landing, by Follow-up sessions (process gate first: a process
   change the merged branches carry reaches a new worktree session only from the checkout it
   reads); To issue rows are opened as issues; To backlog rows and a Decision left open become
   backlog rows, written in § 2 step 4. A sub-session with an open parent starts no sessions of
   its own, so its Decision rows reach the user only through this step. Its `mark done: <id8> <n>` and
   `for the parent: <file>: <edit>` items are the main-session edits it left to this session
   (`/close-out`'s Main-session steps); § 2 step 4 carries them out.
   A sub-session that shared this session's worktree has no record (#47): its last report (read
   in full) ends with a `for the parent:` item holding its record's title, Intent, Decisions and
   Next, and its Next items are the rows here.
6. Show one table: session (linked), branch, tip, commits ahead, finished or why not, open
   follow-ups (count). Then the triage table from step 5. A sub-session's record's `## Working
   together` items are not triage rows: they feed the family's Working together (§ 6).

## 2. Merge into this branch

1. Require a clean tree here; commit this session's own files first through `/git commit`, on the
   user's word.
2. Fast-forward when the branch contains HEAD (`git merge --ff-only refs/heads/<branch>`), else
   `git merge --no-ff --no-edit refs/heads/<branch>`. Always the full `refs/heads/` ref.
3. A conflict is resolved here only when both sides' intent is clear; otherwise
   `git merge --abort`, report the files and leave that branch out. A conflicted generated file
   or `<sdlc>/backlog.md` goes to `worktree-flow regenerate` first (Landing, step 2). Each merge
   takes `worktree-flow deps` (Landing, step 1) before § 3's checks.
4. After the last merge, the main-session edits the sub-sessions left (§ 1 step 5), once, on the
   merged tree: `session-ledger --done <id8> <n>` for each `mark done:` item, the edit each
   `for the parent:` item names (a changelog line, a roadmap or `<sdlc>/*.md` tick, a release
   note), the backlog rows of § 1 step 5's logged, deferred and open items, then `session-ledger --done <child id8> <k>` for the item itself (add `--in-child` when
   this session is itself a sub-session). A changelog line comes
   from the merged branches' commit subjects when a child left none. A sub-session that shared
   this worktree gets its record written here from its report's `for the parent:` item:
   `<ledger>/<its first day>-<its id8>.md`, front matter `id:`, `date:`, `branch:`, `title:`, then
   its Intent, Decisions and Next (`/close-out`'s Main-session steps, item 4). Commit them
   through `/git commit` before § 3.
5. Then `worktree-flow issues --base <base>`, and from it the close list by Close list, shown
   after the review table.

## 3. Check

The sub-sessions ran `check`, `lint` and the tests their changes touched; the steps that need the
whole tree run here, once, after the merges and before § 4's push:

1. **Checks.** The commands in `kit.json` `commands` on the merged tree: `check`, `lint`, the
   whole `test` suite, and `build`; or the project's own `/check` command when it has one. They
   run through the `core` plugin's check runner, with its three exceptions only: one narrowed
   command inline when a reported cause is too thin; a whole command inline only when the agent
   cannot start or the user asks for the log; a step the runner reports NOT RUN because it
   rewrites files, run inline. The child reduction of Landing step 4 does not apply here: even
   when this session is itself a child, the whole suite and `build` run on the merged tree.
2. **Main-session preflight.** Each step `preflight status --scope main` lists with commits since
   its last run: `preflight run <id>` when it has a command, else what its description says
   (a docs-review skill, say) over the diff since `git merge-base HEAD <base>`, then
   `preflight done <id>`.
3. **Deferred extensions.** Each `sdlc-ext-preflight` and `sdlc-ext-docs` skill whose description
   says `Main session only.` (a sub-session's plan Review names them as deferred to the parent),
   against the same merge base. With no merged SDLC item, a skill that needs an item path gets
   the merged items' archive paths, else none.
4. **Project steps.** Each `session-ext-close-out` skill listed in this session, in name order,
   the same project steps `/close-out` runs (its Project steps), including those marked main
   session only.

Fixes these steps make are committed through `/git commit`, then step 1 runs again. A failure
stops § 4: report it with its output.

## 4. Land on the base

1. `worktree-flow land --dry-run`, then Landing steps 1, 5 and 6: bring the base in when it has
   commits this branch lacks (run § 3's checks again after it, and dry-run again), CI on this
   branch when that step applies, then `worktree-flow land`.
2. Push by Push, only when the user's answer said push; never the sub-session branches. Then, in
   a top-level session (Child or top-level), close the close list (Close list) and wait for the CI
   run (CI wait): the sub-sessions skipped that wait, so this run is the CI proof for their work
   too. A child session closes nothing and waits for nothing: its own parent does.

## 5. Archive

`archive_session` for each finished sub-session whose branch is now in the
base, the last-started first, with the reason `merged into <base> (<hash>)`. Never archive this
session, an unfinished sub-session, or a session outside this session's family. Then
`worktree-flow status`: a merged worktree no session owns goes with `worktree-flow remove <path>`,
only after the user agreed; it deletes the worktree's branch too.

Last, the merged sub-session branches that are left: list each local `refs/heads/<branch>` from
§ 1 that the base now contains (`git merge-base --is-ancestor <branch> <base>`), and on the user's
word delete them with `git branch -d <branch>`, never `-D`. Git refuses a branch still checked out
in a worktree (an archived session's, kept in the app's reuse pool): leave it and name it.

Then the same branches on `origin`, which nothing else deletes:

1. **List.** `worktree-flow stale-remote --base <base> <branch>…` with § 1's branches and every
   `claude/*` branch the sub-sessions pushed under another name (their reports name it; the
   listing without names covers every `claude/*` on origin). It fetches origin and marks a
   branch stale only when `origin/<base>` holds it, or when `gh` shows its PR (`glab` its MR on
   GitLab) merged into `<base>` at origin's tip (a squash merge). It keeps `main`, `dev`, the base and the other integration
   branches, a branch checked out in another worktree, and one with commits the base lacks, each
   with the reason. It deletes nothing.
2. **Ask.** § 6's question shows this list, run with `--landing` before § 4 (what HEAD holds counts,
   since the landing and its push bring it to `origin/<base>`), so one click covers the archive and
   the remote branches.
3. **Delete.** After § 4, run the listing again without `--landing`. Delete only branches the click
   covered and the second run still marks stale, in one visible command:
   `git push origin --delete <b1> <b2> …`, never a branch the listing kept. Without a
   push, only the ones already stale before the landing go.
4. **Report** each deleted branch, and each one kept with the listing's reason.

## 6. Ask once, then report

Before § 4, end the turn with `wrap_up` (or one closing question outside the app):
the recap is the review table's counts and the check result; the ask is the one decision left,
with the buttons "Land, push, archive" (push, then wait for the CI run, § 4 step 2) and "Land and
archive" (no push); a child session offers only the second. When Landing step 5 applies (§ 4),
each landing button's message opens with "push this branch (with a draft pull request to
`<base>` when its push alone starts no run), wait for its CI run, land only on green". When § 5's listing names stale
remote branches, the recap names them and each button's message ends with "delete the stale
remote branches <b1> <b2> …", so the same click covers them. The triage table (§ 1 step 5) rides
on the buttons the same way: each message says "with the proposed Next of each row", and the
user may answer by F-ids instead (Triage, Ask). The close list (§ 2 step 5) rides on the pushing
button (Close list, item 3). The user's click authorizes exactly what its message says; the
`git push --delete` and `gh issue close` (`glab issue close`) still go through the normal
permission ask.

In the reply that ends with this question, Working together comes right after the opening
paragraphs, before the review table and the triage table: one for the whole family (Working
together), drawn from this work and the sub-sessions' records' items, which § 1's review read. Every item
goes into this session's record's `## Working together`, committed through `/git commit` before
§ 4.

After it is carried out, report. Open with one to three short paragraphs: what you make of the
result and what you would keep an eye on. Then numbered lists (the structure; the voice is the
user's output style, core chat rules 13 and 14): merged (each sub-session and what its work changed, in plain
words, not its commits), the base it landed on, the main-session edits made for the sub-sessions (§ 2 step 4), check, preflight and extension
results (§ 3), pushed or not and the CI run's result, the issues closed and the ones left open
(with why, or "closing on the next push"), archived sessions (linked), the ones
left alone with the reason, the remote branches deleted and kept (with the reason), and the
sub-sessions' follow-ups by where they went (done here; started as a session, linked; opened as
an issue, `owner/repo#n`; written to the backlog as logged, deferred or open; dropped, with the
reason). Working together is not repeated here (Working together, item 5).

## 7. Integrate mid-flight (`integrate`)

Sibling branches that each pass alone can still break together (two suites sharing a test page, one
change built on a layer another changed). This tries them together while the sub-sessions can
still fix it, before any lands.

1. **Merge somewhere throwaway.** `worktree-flow integrate` merges the current tips of the
   worktree branches whose base is this branch (or the branches named after `integrate`) into a
   detached worktree in the temp folder, cut from this branch. It moves no branch and touches no
   session's worktree; a ledger `INDEX.md` conflict is rebuilt, any other conflict leaves that
   branch out, named with its files. It installs dependencies there and prints the folder.
2. **Check there.** Run the checks in that folder through the check runner (`core:check-runner`
   with that folder as its working folder): `check`, `lint`, `test`, and `build` when CI runs it.
3. **Clean up.** `worktree-flow integrate --clean <folder>`, whatever the result; never leave the
   folder for later.
4. **Tell the children.** For each failure, the sub-session whose change it is: the failing test or
   file and which other branch it met there, by `SendMessage` to that session without asking the
   user first (Follow-up sessions, item 5), with the check's `path:line — cause` lines. When a
   failure needs two branches together, message both and say which one should change, or ask the
   user. A branch left out on a conflict: tell its session to
   merge the other branch, or the user to pick an order.
5. **Report** as a numbered list: the branches merged and left out, each check's pass or fail, and
   who was told what. Nothing landed.

## Shared procedures

The procedures and the desktop-app tools cited above by name, shared with `/close-out`:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ref.mjs child landing push ci close-list triage sessions together tools`
