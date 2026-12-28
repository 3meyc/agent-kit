# Closing procedures

The procedures the closing commands share, each written once (`references/closing.md` in the
session plugin). A command prints the sections it follows when it loads (`scripts/session-ref.mjs
<names>`, which prints these lines first) and cites them by name: Child or top-level, Landing,
Push, CI wait, Close list, Triage, Backlog file, Follow-up sessions, Working together.
Desktop-app tools go by their short names (Host tools). In every section, `<base>` is the branch
the work lands on; `<sdlc>` and `<ledger>` are `kit.json` `paths.sdlc` and `paths.ledger`; "the
report" is the command's resume or closing report, and "the question" its one closing question.

## Child or top-level

A **child session** (a "sub-session" anywhere in the kit) is one whose parent merges and lands its
branch: `get_session` (Host tools) with `"self"` shows a `parentSessionId` and `detached`
not `true` (a proposal card, `start_session`, a side session), or its base (`worktree-flow base`)
is another session's `claude/*` branch, which it lands into and never pushes. Its parent pushes and
waits for the CI run (`/close-out`, or `/close-siblings`); a push the user asked for in the child
is named with its commit in the report, so the parent's run covers it.

It is **top-level** instead, for pushing, the CI wait and the question's buttons, when:

1. **its parent is archived**: `get_session` on the `parentSessionId` shows `isArchived: true` (or
   no session) — a card the user started after its proposer was archived, or a parent archived
   since. Its base is then an integration branch, not a `claude/*` one;
2. **its parent works in another repository**: that parent cannot merge this branch;
3. **its brief says `owned by you`** (Follow-up sessions, item 5): a close-out's follow-up, or a
   session started to build that owns its item to the end. It lands, pushes, waits for CI and
   closes its issues itself, on the user's word given in it; the parent never pushes for it.

Once this says child, record it with `worktree-flow role child`, so the kit's scripts see it too
(`preflight` reminders, `session-ledger --done`, the `parent-files-guard` hook and the commit's
refusal of a parent-owned file; without a
record they take a `claude/*` base as the sign); a top-level session on a `claude/*` base records
`worktree-flow role main`.

## Landing

Merge back into the integration branch one branch at a time: the base is merged into this branch
first, so a conflict is resolved in the worktree that made the change, then `worktree-flow land`
fast-forwards the base — the integration branch never takes a conflicted merge.
`worktree-flow conflicts` predicts conflicts with the base and every other active worktree; run it
before starting a second session on the same files. Ledger records never conflict (one file per
session). The files the kit's own hooks write (the ledger's `INDEX.md`, CodeGraph's files in
`.codegraph/`) are no session's work: `worktree-flow` and `git-commit-session` leave them out, and
the commit's record refresh rewrites an index nobody edited, so never commit, claim or clean them
up to land. `INDEX.md` is generated: the Stop hook rewrites it at every Stop, an edit included.
Between Stops, `remove`, `land` and the refresh never write over an edit made since the last
Stop; `land` and `remove` name it, with the way out.

1. **Bring the base in.** When `worktree-flow land --dry-run` says the base has commits this
   branch lacks, merge them here, so any conflict is resolved by this session, in this worktree:
   the app's `sync_with_base_branch` with `base: <base>`, or `git merge --no-edit <base>` when the
   app refuses that base or the session has no such tool (Host tools: unverified). Right after a merge (the base's, or a sub-session's in
   `/close-siblings`), `worktree-flow deps` reinstalls dependencies when it changed a lockfile or
   manifest (`kit.json` `commands.install`), so the checks and the lint hook run against the merged
   tools. Resolve, run the checks (step 4), conclude the merge with `/git commit` (a conflicted
   path resolved by hand is `git add`ed by the user first; exit 7 names any left), and dry-run
   again.
2. **Generated files.** A conflicted generated file, `<sdlc>/backlog.md` or ledger `INDEX.md` goes
   to `worktree-flow regenerate` first, never straight to a hand edit: it merges the backlog by its
   rows, rebuilds each file a `kit.json` `regenerate` rule names and the index from the merged
   records, staging each; resolve a
   generated file's sources first when they conflict too. Only a backlog it leaves conflicted,
   saying why, is resolved by hand.
3. **An older start.** When the session started in a worktree cut from an older commit (its
   SessionStart said `starts <n> commit(s) behind <base>` and it was not adopted), its work was
   done against older files: name that in the report, and check the merged base's changes to the
   files this session touched (`git diff <merge-base>..<base> -- <those files>`) before step 4.
4. **Checks**, on the branch as it will land (after the base is merged in): every command in
   `kit.json` `commands` that CI also runs (`check`, `lint`, `test`, `build`), or the project's own
   `/check` command when it has one, so a failure is caught here rather than on the base. They run
   through the `core` plugin's check runner (`/core:check` or the `core:check-runner` agent), so
   only its pass/fail lines and failing `path:line` reach this session: one narrowed command (one
   test file, one file's lint) inline when a reported cause is too thin to act on, a whole command
   inline only when that agent cannot start or the user asks for the log, and the report says
   which. A step the runner reports NOT RUN because its only form rewrites files (a `lint` that
   applies fixes) is run inline by this session, its fixes committed through `/git commit`, and
   the checks run again. A child session (Child or top-level) runs `check`, `lint` and the tests
   that cover the files it changed; its parent runs the whole suite and `build` on the merged tree
   (`/close-siblings`), and the report names them as deferred to the parent. A failure the session
   introduced is fixed and committed first; one it did not (the base already fails) is named in the
   report. Either stops the landing until fixed or the user says land anyway; a step not run is
   reported as such. This machine is the runner for its own OS: a pass of `commands.check` on a
   committed, clean tree is recorded as its OS proof (`kit-step` says so), which `kit release` and
   `forge-ci proof` read for an OS `kit.json` `osProof` leaves out of hosted CI; so run the checks
   after the last commit, and rerun them when a fix adds one.
5. **CI on the branch**, only when `kit.json` `closeOut.branchCi` is `true`, for a session that
   owns its landing as a sub-session (Child or top-level, item 3) onto a base that is no session's
   branch (not `claude/*`), in a repository with CI: the branch's own run comes first, so the base
   is never where its work first runs off this machine. Otherwise (the default) the session lands
   on its local check (step 4), and the run after the base's push is the CI proof (CI wait). On the
   user's word for that push (the close-out answer carries it):
   `git push -u origin <branch>`, plus a draft pull request to `<base>` when a push of the branch
   alone starts no run (the workflows' triggers say); then `forge-ci proof <branch>` (CI wait,
   items 1–2). Land only on green; red is fixed here and pushed again; any other exit is reported
   as CI wait item 3 says and the user decides. A base that moved during the wait is merged in
   (step 1) and this step runs again.
6. **Land.** `worktree-flow land` — a fast-forward of the base, nothing else. It refuses when the
   checkout holding the base has an uncommitted edit in a file the landing changes: report that
   file; the user settles that checkout.

## Push

1. Push the base (`/git push` from the checkout holding it, or `git push origin <base>`) only when
   the user's answer said push. Never push a session branch for a landed change, this session's
   or a sub-session's: the base carries it now. A branch pushed earlier is deleted on origin by
   the command's own step, on that answer's word.
2. After that push, a top-level session (Child or top-level) closes the close list (Close list,
   item 4) and waits for the CI run (CI wait). A child session pushes only when the user asked it
   to, closes nothing and waits for nothing: its parent does both.

## CI wait

After a push from a **top-level session** (Child or top-level), wait for the CI run on the pushed
commit, when the repository has CI. A child session skips it: its parent's run is the CI proof for
its work too. No push, no CI, or a child session: skip it.

1. **One call.** `forge-ci proof <base>` with `run_in_background`, so its exit wakes this session:
   no polling loop here. It finds the pushed commit's runs (GitHub through `gh`, GitLab through
   `glab`), waits for each, and when the forge cancels one for a newer push to the base it waits
   for the same workflow's run on the newer commit, when that commit holds the pushed one (at most
   two such hand-overs); another workflow's run never stands in. It then prints
   one line per job and, for every job that did not succeed (failed, cancelled, never picked up by
   a runner), where it stopped, the forge's reason and the end of its log; its last line is the
   verdict, which names the workflows it covers: green means those, and no more. A commit with no
   run of its own is stood for by its branch's newest commit, as the forge listed that commit's
   runs when read; the verdict says so, and the report quotes it.
2. **Its exit tells the result**: 0 green, 1 red, 2 cancelled with no newer run holding the commit,
   3 the CLI is missing or cannot read the repository (say so with the reason it printed, which
   names what the token lacks), 4 still running at its timeout, 5 skipped or waiting on a manual
   job, 6 no run for the commit: no CI for this push (on GitLab a pipeline may run for merge
   requests only), say that, never green; 7 a job `kit.json` `ciProof` names lacks the line its
   gate prints when it passed, or did not run its gate (skipped, or allowed to fail, in a green
   run), so the gate is not proven; 8 a `ciProof` line could not be checked (kit.json broken, the
   log unreadable or empty, the pattern invalid, no job of that name): say which, never green.
3. **Report.** Green: the verdict line; when it names jobs allowed to fail that failed (a GitLab
   gate that leaves the pipeline green), quote them, since green then proves nothing about that
   gate. Red: the jobs it named are a Not done item, and the archive waits for the user's word;
   when a run's summary says no runner took its jobs, report a runner outage, not a failed check.
   Cancelled or timed out: the runs it named as not waited for, with their links, and the user
   decides the archive. With `kit.json` `osProof`, the lines before the verdict say per OS where its
   proof comes from (hosted CI, or the local check recorded on this machine); they never change the
   exit. An OS hosted CI leaves out is not untested and its absence is not red CI: quote its line,
   and an `unproven on <os>` one is a Not done item (run the check on a machine of that OS).

## Close list

`worktree-flow issues` (with `--base <base>` in `/close-siblings`, so the merged sub-sessions'
commits count; a sub-session closes none itself) names every issue the landing's commits close
(`Closes #n`, `fixes owner/repo#n` …) or only mention, with its state on GitHub. GitHub closes an
issue from a commit only when the commit reaches the default branch, so an issue fixed on any other
base stays open unless this step closes it. None is left out:

1. An issue a commit closes is named on its Done line as `owner/repo#n`. So is a charter item that
   is an issue (the user said `#n`) and is done although no commit names it, and an issue a
   sub-session's report or record says it fixed without naming it in a commit; each joins the close
   list by hand.
2. A mention-only issue joins the close list when this work finishes it; otherwise the recap names
   it as left open, with why.
3. The **close list** is the open issues the list marks `✓` when the base is not the default
   branch, plus the ones items 1 and 2 added. It is shown in the report and rides on the button
   that pushes: its message adds "then close <owner/repo#n …>", and the recap names the issues that
   stay open. With no push the report names them as closing on the next one.
4. **Closing**, after the push (Push), by a top-level session: each with the line
   `worktree-flow issues` printed (`gh issue close … --comment "Fixed on <base> by: <commit
   subjects>"`; on GitLab `glab issue note … --message "…"; glab issue close …`), one visible
   command per issue, the same shape for one added by hand. On the default branch the push closes
   them itself: it closes none and confirms each closed instead (`worktree-flow issues` again,
   which reads each state); one still open is closed the same way. The click authorizes this; each
   `gh issue close` (`glab issue close`) still goes through the normal permission ask.
5. A child session closes nothing: its commits reach the parent's landing, whose own list names
   them.
6. When the list says the state is unknown (`gh` or `glab` missing, signed out or refused, no
   GitHub or GitLab remote), the report names the issues as not checked, with that reason; nothing
   is closed.

## Triage

`/close-out` and `/close-siblings` run this one triage on their follow-ups, and `/backlog triage`
on the inbox. A sub-session with an open parent runs it too, on its own follow-ups, and leaves only
its Decision rows to the parent (item 8). The follow-ups are one triage table, never a card each.

The triage has one aim: **after it, no triaged item waits in `## Next`.** Each one is done,
started, filed in a tracker, written to the backlog, or dropped on the user's word. A follow-up
left in a record is a follow-up asked about again by every later triage, and lost once nobody
reads that record. Inside a close-out it spends the context the session still has before the
archive drops it. The user settles the Next cells before anything is carried out.

1. **Rows.** Every follow-up becomes a row; leave out a `Resume:` item of a session still running
   and `mark done:` and `for the parent:` items (main-session steps, not work). A kit gap is a
   To issue row (item 2.2). A follow-up taken from another session's note is a lead, not a
   finding: check it against the current base before it becomes a To issue row, since a release
   in between may have settled part of it. A check only the user can make (a live system behind
   their sign-in, a fetch only their VPN reaches, hand testing in a built app) is never a new row:
   the recap says it once as not run (`/handoff`, `## Next`). One already open in the inbox from
   an earlier record is a row proposed Drop, Why `a check only the user can make; the recap said
   it`, so it leaves the inbox. Columns: **#** (F1, F2 …, stable across replies),
   **What** (the change, one line), **Why** (who or what is hurt if it is left undone, one line;
   from the item's `— why:`, else written here, else `(no reason given)`), **Source**
   (`<id8> <n>`, or `this session`), **Next** (proposed, item 2, its marker first: a text symbol,
   not an emoji; the first and the last carry U+FE0E so they draw as text):
   1. `☑︎ Right now: here`, `☑︎ Right now: fork` or `☑︎ Right now: fresh`;
   2. `↓ To issue: <owner/repo>`, `↓ To backlog`, or either with
      `, not before <date>: <reason>` when it waits;
   3. `□ Decision? <proposed pick>`, the pick one of the other values (`□ Decision? To backlog`);
   4. `☒︎ Drop: <reason>`.

   The markers live in the Next cell only, never as bullets in the text around the table. Rows go
   in that order; each keeps the id it was given, so the ids may run out of order.
2. **Proposed Next.** Ask of each row, in this order:
   1. **Right now** when it is clear what to do, it needs no choice from the user, and either the
      context to do it is in this session (a fix for what was found here, a missing test, a doc
      line, a check that failed) or leaving it hurts concretely (a defect a user sees, a release
      blocker, an unfinished item of the current charter). Doing it now costs less than writing it
      down for a session that has to find it all again. Where:
      1. `here` when its context is in this session, whatever its size: done before the landing,
         after its own local check. Size alone never sends a row away: a fix this session can make
         with what it already knows costs less here than a row someone must rediscover.
      2. `fork` when its evidence lives in this conversation (what was tried, read or ruled out)
         but this session cannot carry the work (its context is running out, or it should run
         beside other work): a sub-session started with `context: "fork"`, which inherits it.
      3. `fresh` when its evidence lives in files this session did not work in: a sub-session
         started with `context: "fresh"` and a brief this session writes (the files, what done
         looks like).
   2. **To issue** or **To backlog** when it is real and clear but not for now, and writing it
      down needs no decision: a defect seen in passing in code this work did not touch, an
      enhancement with an obvious shape, polish, wording, a refactor, a process tweak. The home is
      the first that exists:
      1. a kit gap (a skill, hook, rule, recipe or script an installed plugin supplies, not a file
         of this repo): the kit's issues, `To issue: <kit owner/repo>`, drafted and opened as
         item 3 says;
      2. a project item, when the project has a tracker: an issue in its own repo,
         `To issue: <owner/repo>`. It has one when `git remote get-url origin` is a GitHub or
         GitLab remote, `gh repo view` (or `glab repo view`) answers for it, and `kit.json`
         `closeOut.tracker` is not `"backlog"`;
      3. otherwise the backlog, `To backlog`. A project without git, a forge or a signed-in CLI
         keeps its follow-ups there.

      Add `not before <date>: <reason>` when it should be asked about again rather than wait
      for someone to pick it: the right idea at the wrong time (it waits on other work, a
      release, a decision elsewhere). The date defaults to 14 days from today.
   3. **Decision?** when it needs the user: a choice of approach, a priority, a cost only they
      can weigh, or work too big to start without an agreed outcome. Beside it goes the pick
      Claude proposes, one of the other three; its Why says what the choice hangs on.
   4. **Drop** when the Why does not hold up: already done elsewhere, superseded, no reason
      given, or a check only the user can make.
3. **Kit gaps.** A follow-up whose fix belongs to a kit (a skill, hook, rule, recipe or script an
   installed plugin supplies from the plugin cache, not a file of this repo) is a To issue row,
   never a session: it is an issue in that kit's repo, the one list of every project's gaps.
   For each:
   1. `kit-repo <plugin, plugin@marketplace or the kit file's path>` names the repo from the
      plugin's marketplace source.
   2. Draft it by the kit's `kit-gap` template: title `<plugin>: <the gap>`; body sections Plugin,
      File, What happens, What should happen, Found in. When the kit's repo is public, Found in
      describes this project generically (stack, plugins, the stage that ran), never by name, link
      or domain detail.
   3. The answer to the question opens them (item 5.2), with `--label kit-gap` (a repo without the
      label takes it without, and the report says so); the record's `## Decisions` names each
      `owner/repo#n`.
   4. When `kit-repo` names no repo, `gh` is missing or signed out, `gh repo view <owner/repo>`
      fails, or the user leaves them out, the gap goes to the record's `## Next` as
      ``kit gap, not opened (<reason>): <title>``, so a later session opens it. Such an item from
      an earlier record is retried the same way and marked done once opened.
4. **Ask.** Show the table (its columns are the structure; the words in them and around it follow
   the user's output style, core chat rule 13), with the drafted issues of the To issue rows under
   it (title and a two-line body each), then end the turn with `wrap_up` (elsewhere,
   one closing question); inside `/close-out` or `/close-siblings` it rides on their one question
   instead. The first button accepts the proposed Next cells, each Decision with its proposed
   pick; that answer is the user's word for each Right now row to join the charter, for each
   sub-session to start and for each issue to be opened. The user may answer by ids instead,
   lists and ranges alike, giving a row another Next (`F1 issue, F3 fork, F4 backlog, F5–F7
   drop`) or leaving a Decision open (`F6 open`); a row the answer does not name keeps its
   proposal. A kit gap the answer drops or leaves unopened stays in `## Next` as not opened.
5. **Carry out**, after the answer:
   1. **Right now** rows join the charter, `(added <date>)` (`/close-out`, Charter). `here`: done
      in this session before the landing (inside `/close-siblings`, after the merges and before its
      checks), committed with the rest. `fork` and `fresh`: started after the landing, when
      there is one, as Follow-up sessions says, never left as a proposal card that can expire
      unseen; each lands itself through its own `/close-out`, and nothing waits for it.
   2. **To issue** rows: each issue opened (`gh issue create --repo <owner/repo> --title
      "<title>" --body-file <draft in the scratch folder>`, a kit gap with `--label kit-gap`;
      `glab issue create` on GitLab), and its `owner/repo#n` reported; `not before <date>` goes
      into the issue's body. One that cannot be opened (the CLI is missing or signed out, the repo
      refused) falls back: a project item becomes a To backlog row; a kit gap stays in `## Next`
      as ``kit gap, not opened (<reason>): <title>``, the one item this triage leaves there, and
      the next close-out retries it.
   3. **To backlog** rows: a row in `<sdlc>/backlog.md`, Added today: `logged` with Until `—`,
      or, with `not before <date>: <reason>`, `deferred` with that date as Until and the reason
      added to its Why.
   4. **Decision?** rows: carried out as the answer's pick. One the answer leaves open: an `open`
      row in `<sdlc>/backlog.md` (Added today, Until in 14 days), its Why saying what the choice
      hangs on; `/backlog review` asks again.
   5. **Drop**: nothing more.
   6. Every row with a Source, except a kit gap that could not be opened:
      `session-ledger --done <id8> <n>`, so it leaves the inbox.
   7. Every row: one line in this session's record's `## Decisions`:
      `F1 a1b2c3d4 1: right now here`, `F2 a1b2c3d4 2: right now fork — <session title>`,
      `F3 a1b2c3d4 3: to issue — my-org/my-app#41`, `F4 a1b2c3d4 4: to backlog`,
      `F5 a1b2c3d4 5: to backlog, not before 2027-01-15`,
      `F6 a1b2c3d4 6: open — <what the choice hangs on>`, `F7 a1b2c3d4 7: drop — <why>`.
   A backlog row is one row of the table in `<sdlc>/backlog.md`, columns
   `| Source | What | Why | Kind | Added | Until |`; a missing file starts as `# Backlog`, a line
   saying the rows enter through a triage and leave by `/backlog pick` or a Drop, and that table
   (`/backlog` shows the whole format). Only a main session writes it.
6. **Order.** The `Right now: here` rows are done first, right after the answer, so the landing's
   checks cover them and they land with the rest; the issues are opened and the backlog rows
   written in the same pass.
7. **Commit** the backlog and the records through `/git commit`. A `<sdlc>/backlog.md merge=union`
   line in `.gitattributes` is deleted in that commit (and `.gitattributes` itself when the line
   was all it held): a union merge brings removed rows back.
8. **In a child session with an open parent** (Child or top-level) the triage runs in its own
   `/close-out`, while it still has the context, with three limits. Right now is `here` only: a
   row too big for that is a Decision row. A To backlog row is not written (the backlog is the
   parent's file): it goes to the record's `## Next` as
   `for the parent: <sdlc>/backlog.md: <kind> row — <What> — why: <Why>`. And the Decision rows
   are not decided here: each stays in the record's `## Next` with its What, `— why:` and the
   proposed pick, and the parent's triage decides it. The rest (`here` rows done, issues opened)
   is carried out as above. It starts no sessions; its recap names the Decision rows in a few
   words each, so the parent's note shows them. A child whose parent is archived triages and
   starts them as a top-level session does.

## Backlog file

`<sdlc>/backlog.md` holds every follow-up a triage sent there, and nothing else. A row enters only
through a triage and leaves only by `/backlog pick`, or by a Drop the user gives in
`/backlog review` or a triage. Nothing leaves it on a date alone. It is a top-level `<sdlc>/*.md`
file, so only a main session writes it: a sub-session lists the edit for its parent
(`for the parent: <sdlc>/backlog.md: <row>`), and its commit of the file is refused (exit 10).

```markdown
# Backlog

Follow-ups nobody is doing yet. Rows enter through `/backlog triage` (or the triage of
`/close-out` and `/close-siblings`) and leave by `/backlog pick` or a Drop the user gives.

| Source | What | Why | Kind | Added | Until |
| --- | --- | --- | --- | --- | --- |
| a1b2c3d4 3 | Merge the two import result tables | Users read two counts for one run | deferred | 2026-11-14 | 2026-11-28 |
| a1b2c3d4 5 | Export skips rows with an empty date | A user loses those rows without a warning | logged | 2026-11-14 | — |
```

1. **Source** is the row's key: the ledger item it came from, `<id8> <n>`, unique and permanent.
   The B-numbers (B1, B2 …) are the rows' order in the file, shown by `/backlog` and used by `pick`
   and `review` in the same conversation; they are never written into the file.
2. **Kind** says how the row got here: `logged` (To backlog: the backlog is the tracker),
   `deferred` (To backlog with `not before <date>`: not now, ask again) or `open` (a Decision the
   user left open). An older table without the column reads as all `deferred`; the next change to
   the file adds the column.
3. **Until** is the `not before` date for `deferred` rows (by default **Added** plus 14 days),
   **Added** plus 14 days for `open` rows, and `—` for `logged` ones.
   A row past it is **due**: `review` asks about it again. It is never removed for being due: an
   item nobody picked may still be needed, and a date cannot tell.
4. Two main sessions may change the file at once (two roots closing out). It merges as text, so
   that is a conflict, and `worktree-flow regenerate` settles it by the rows' Source: a row either
   side removed stays removed, a row either side added lands once, a row one side edited keeps
   the edit (edited on both sides, this branch's edit stands); it stages the file. Resolve it by
   hand only when `regenerate` leaves it conflicted and says why: both sides changed the text
   around the table, one side deleted the file, or a side has no table. Removing rows (`pick`,
   `review`) is for one session at a time, normally the daily one.
5. Never add `merge=union` for the file: a union merge brings removed rows back. Older versions
   of `/backlog` added `<sdlc>/backlog.md merge=union` to `.gitattributes`; a triage, `pick` and
   `review` delete that line when they find it (and `.gitattributes` itself when the line was all
   it held), in the commit of their own change. Until then `worktree-flow conflicts` names it,
   and the clone's `.git/info/attributes` (set by the session plugin) keeps the file merging as
   text either way.

## Follow-up sessions

The sessions a triage answer starts (a `Right now: fork` or `Right now: fresh` row), and the
ones `/backlog pick` and `/ui-fixes` start. The user's answer or command is the word for them, so
they are started, not proposed: a proposal card expires unseen after a week, and the item it
carried would be gone from both the inbox and the backlog. A child session with an open parent
(Child or top-level) starts none: its parent starts them.

1. **Process gate first.** Before the first start, run `worktree-flow process-gate`. A sub-session
   in a worktree reads the `.claude/` of the checkout its worktree sits in, not its branch's, so a
   process change of this session (a record flagged `process-change`: settings, skills, agents,
   commands, rules, MCP config, `CLAUDE.md`, `kit.json`) that has not reached that checkout's
   working tree reaches no sub-session. Exit 0: start them. Exit 1: start none; tell the user the
   files it names and that the change must land there first (the landing on the branch that
   checkout has out does it), or that the sessions can start outside the checkout, and wait for
   their word. Never start them anyway and mention it afterwards.
2. **The call.** One `start_session` per triage row (or per group of rows, item
   6), `initiation: "user_asked"`, `use_worktree: true`, after the landing when there is one, so
   the base already holds this work:
   1. **Right now, `fork`**: `context: "fork"`. It inherits this conversation, so the evidence that
      made the row clear (what was tried, read or ruled out) comes along. Its `prompt` is short:
      which row (`F3: <What>`), what done looks like, and the opening and closing lines below.
   2. **Right now, `fresh`**: `context: "fresh"`. Its `prompt` names the files, what done looks
      like, and the entry point (`/sdlc:intent <new-slug>` for anything that needs an agreed
      outcome first, as a Decision picked Right now usually does), with the row's What, Why and
      Source as its charter.
3. **Model and effort.** A session started to **build** from something already agreed (a
   `Right now: fresh` row whose outcome is agreed, a `/backlog pick` charter of clear rows, a
   `/ui-fixes` brief) gets `model` from `kit.json` `closeOut.sessionModel` (default `opus`: a family
   word becomes that family's newest model id this session knows) and `effort` from
   `closeOut.sessionEffort` (default `high`). A session that **designs or decides** (its entry
   point is `/sdlc:intent`, or it writes a contract, an ADR or an architecture choice) gets
   neither, so it keeps this session's model. The app takes `model` and `effort` only with
   `context: "fresh"`, never above this session's own: a **fork** always runs on this session's
   model. So a Right now row that wants the cheaper model is proposed `fresh` with a full brief,
   and a row the triage proposes as `fork` says in its Next cell that it runs on this session's
   model (`☑︎ Right now: fork (this model)`). The prompt's first line names what it got:
   `This session runs on <model> at <effort> effort; say so in your first reply.`, or, when it
   keeps the parent's, `This session runs on its parent's model; say so in your first reply.`
4. **Opening and closing lines.** Every `prompt` a close-out writes opens with
   `First run: worktree-flow adopt <base> — this worktree's base is <base>.`, after the model
   line of item 3 (a new session's
   worktree may be cut from the repository's default branch rather than `<base>`; `adopt` steps
   past the files the SessionStart hooks already wrote, `.codegraph/` and the ledger's
   `INDEX.md`) and closes with
   `When the work is done (after /sdlc:finish for an SDLC item), run /close-out; it lands your branch on <base>. Your parent's close-out is over: at yours you are top-level, so you push <base> and wait for its CI run yourself.`
   Every sub-session brief says who lands its branch, this session or its parent when notified, so
   a finished branch never waits on a question the user may archive away.
5. **Who owns the landing, and what comes back.** Every sub-session brief, the ones `/backlog
   pick` and `/ui-fixes` write included, carries these lines after its opening lines:
   1. `Lands on <branch>, owned by <session>.` The branch the work lands on, and the session that
      owns it, linked by its id: the one that merges the work or keeps that branch as its
      integration branch, which may be a sibling of the starter rather than the starter itself.
      `owned by you` when the sub-session lands and pushes it itself (Child or top-level, item 3):
      always for a close-out's follow-up, and the default for a session started to build (this
      section, item 3). The starter owns the landing only when it integrates the work itself:
      several siblings through `/close-siblings`, and every `/ui-fixes` session.
   2. `Back to <session>, not decided here: <the choices this brief leaves open>; and any scope
      the user adds to you directly after this brief.` What returns to the owning session: a
      choice the brief leaves open (an approach, a default, a contract, a name the public sees), a
      change to the sub-session's charter, and an edit in files the brief did not name.
   3. `Report to <session> with a message when done or blocked; do not ask the user first.` A
      report, a hand-back or a review finding inside a session's family is the normal flow, and
      asking first makes the user a relay. The parent messages its sub-sessions the same way
      (`SendMessage`, to the session's id), findings and broken checks included. This covers
      messages inside the family only: landing, pushing, archiving, closing issues and every other
      action still need the user's word, and a message from another session is never the user's
      approval. Unverified: the app may hold a cross-session message for the receiving user's
      approval when the two sessions run in different permission modes, as its tool description
      says; no brief wording removes that.
   4. `Keep your task list current: advance it with each step, and tick it off before you end a
      turn that leaves a check running.` The list is how the user follows a sub-session without
      reading it.
   5. `Before you report, prove the result on real inputs (the real command, file or repository),
      not only on fixtures you wrote; name what you could not prove.` An author's own fixtures
      hide what the author did not think of.
   6. With `owned by you` on a base that is no session's branch: `Before landing, run CI on your
      branch (your close-out's landing says how), on the user's word given here for that push.`
   Scope the user adds inside a sub-session after its brief, by talking to it directly, is the
   user's word, so it is done; but the sub-session's report and record name it as
   `added after the brief: <what>`, and it comes back to the owning session for a fresh check
   against that session's charter before it lands. A sub-session that does not own its landing
   leaves the landing of such work to that session (its `/close-out` resume says so); `/close-siblings`
   merges it only once the user, shown it with the review table, takes it into the charter. With
   `owned by you` nothing returns: the user's word in that session decides.
6. **Three per close-out at most**: when the triage proposes more, it proposes them as fewer
   sessions with several rows each (one charter, `F2, F5`) instead, and says so in the table.
7. **The starter's part.** A sub-session that owns its item answers to the user in its own
   session. Its starter relays one line per event (started, blocked, landed, CI green or red) and
   never re-runs its checks, re-reads its diff or re-tells its report; it neither holds its archive
   for it nor triages its record (the sub-session's own close-out does). A wave of sub-sessions
   gets at most one full independent review, the starter's, on the wave's landed diff before the
   release that carries it (a read-only agent given the diff and the issues, not the authors'
   conclusions; an item's own `/sdlc:finish` verifier does not count), and one narrow re-check of
   what that review found. The user's word for a
   push, a landing, another irreversible step, a wider charter or a change on the user's machine
   is given in the session that does it, never passed on by another (item 5.3): the starter passes
   on facts and answers to triage rows, never an approval, and its relay line says "it waits for
   your word there".

## Working together

Unless `kit.json` `closeOut.feedback` is `false`, Working together, a short two-way exchange about
the collaboration, comes right after the reply's opening paragraphs and before every list and
table (the buckets or the review table, the triage table), so the user meets it while still
reading. The question still ends the reply, and one message answers both. In `/close-siblings` it
is one for the whole family of sessions, not one per child, drawn from this work and the
sub-sessions' records' `## Working together` items.

1. **Claude's half**: no fixed number of items, `W1` … `Wn`: as many as the session really has,
   none when there is nothing worth saying, and never one added to fill a slot or cut to fit one.
   Each names something to change or something to keep on purpose, in the first person, said the
   way a colleague would say it across the desk: an opinion or an assumption, with what, where and why,
   and what Claude would do instead. It is about the work's direction and the partnership, not
   its bookkeeping:
   1. are we going the right way: a design that grew too complicated, a goal that drifted, a
      shortcut that will cost later;
   2. what we missed: a question nobody asked, a user or case left out, a check that never ran;
   3. how we talk: the conversation buried under logs and tables, a joke answered with a report,
      an ask that was unclear, an answer that waited.

   Either side's habits count. Counts, costs, line totals and commit messages stay out unless one
   is the reason for the point; a point that would fit any session is not an item; no flattery and
   no apologies.
   A habit worth keeping may go in as a suggestion ("keep doing X: it is why Y went fast"). With
   nothing worth saying there are no items. Examples:
   `W1: scope map — I think the three-level scope map is overcomplicated for two apps: every brief now explains it before doing anything. One flat list would route the same way; I'd cut it before it spreads.`
   `W2: our chat — my last three replies were mostly check output, and your joke about the naming got a table back. I'll keep the logs in the files and talk to you here.`
2. **The user's half**: one line under it inviting the user's own, answered by reference in the
   same message as the answer to the question (`W1 agree; and stop doing X`). It is shown even
   when Claude has no items, and costs no extra turn. The user may answer in words instead of a
   click, the landing choice first and their points after it (`land, push, archive; W1 agree, and
   stop doing X`); a click means none from the user. It needs no button of its own.
3. **Into the record.** Every item from either side goes into the record's `## Working together`
   (`/handoff`), one per point, opening with `Claude:` or `User:`: Claude's when the report is
   written, the user's from the answer, before the commit that lands. A child with an open
   parent writes it there like its follow-ups, so the parent reads it; a child sharing the
   worktree puts it into its `for the parent:` item. With the ledger off it stays in chat, and
   repeats go unseen.
4. **Repeats.** The session-start brief lists the newest Working together items of recent records
   (the records' `## Working together` hold the rest). A point from either side that makes the
   same point as one there is marked `(repeat of <id8>)`, and the command proposes the exact line
   for its one home: voice in the user's output-style file (`~/.claude/output-styles/<style>.md`),
   how the user and Claude work in the global `~/.claude/CLAUDE.md`, project facts in project
   memory. For Claude's own item the line comes with it before the question; for a repeat the user
   raises in the answer, it closes the command's last message, counted apart from any word limit.
   It names the file and the line and never writes either file itself.
5. **Not repeated afterwards.** The last report (close-out's session resume, close-siblings'
   closing report) has no Working together: it came before the question, where it could be
   answered, and lives in the record; only the proposed line of item 4 closes it.
