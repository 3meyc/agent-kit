---
description: Close out a worktree session — resume of done / follow-up / not-done work, triage of the follow-ups in three lanes (do now, log, decide), then land on the base branch, start the sessions the triage kept, push on the user's word, and end with a where-what-why session resume before the archive. Runs after /sdlc:finish
argument-hint: [slug] [land | land and push | land, push and archive] [with diagram]
allowed-tools: Bash(worktree-flow:*), Bash(session-ledger:*), Bash(preflight:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/preflight.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs:*), Bash(git status:*), Bash(git log:*), Bash(git rev-parse:*), Bash(forge-ci:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/forge-ci.mjs:*), Bash(kit-repo:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/kit-repo.mjs:*), Bash(gh repo view:*), Bash(glab repo view:*), Bash(git remote get-url:*)
---

Arguments: $ARGUMENTS

This worktree and every other one:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs status`

Predicted conflicts with the base and with the other active worktrees (committed work only):

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs conflicts`

What landing would do now:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs land --dry-run --report`

Issues the landing's commits close or mention:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs issues`

Files this session edited and still dirty, and its record:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs --files`

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs --record`

Where things are comes from the project's `kit.json`: `baseBranch` (default `dev`), the SDLC
items in `paths.sdlc` (default `docs/sdlc`), the ledger in `paths.ledger` (default
`.claude/ledger`, and only when `"ledger": true`), recipes in `paths.recipes`, and the checks in
`commands` (`check`, `test`, `build`). Below, `<sdlc>` and `<ledger>` stand for those paths.

The formats below (the buckets, the triage table, the session resume) set the structure only:
tone, wording and formatting follow the user's output style and global instructions (core chat
rule 13), and work is told as what changed and why, not as commit subjects (rule 14).

## 1. Resume

Build it from evidence, not memory: the SDLC item when there is one (`<sdlc>/archive/*-<slug>/`
after `/sdlc:finish`, else `<sdlc>/<slug>/` — unchecked plan steps, the Review's finding
dispositions, any `PENDING` gate), this session's record (`## Next`), the open `## Next` of every
child it started (below), and what the user asked for in this conversation. Sort every item into
exactly one bucket and show the three as numbered lists, empty ones as "None":

1. **Done** — asked for, built, verified. One line each, with the check that proved it.
2. **Follow-ups** — every open `## Next` item of this session and its children, and the real,
   self-contained work found along the way (deferred review findings, enhancements, inherited
   defects, kit gaps), summarized as the rows F1…Fn of one triage table (below), each sorted into
   a lane: do it now, log it, or decide it.
3. **Not done** — asked for but missed, failed, or with a gate still open, each with why and its
   entry point (`/sdlc:build <slug>` …). Anything here blocks landing unless the user overrides.

**Checks only the user can make** (a live system behind their sign-in, a fetch only their VPN
reaches, hand testing in a built app) are in no bucket and no triage row: one line after the
three lists names them, `Not run, yours to check: <check>; <check>`, and nothing writes them to
`## Next` (`/handoff`). An SDLC gate still `PENDING` on such a check is the item's, under Not
done, as before.

**Children's follow-ups.** A child with an open parent leaves its follow-ups to that parent (§ 3),
so the parent reads them. In the desktop app, `mcp__ccd_session_mgmt__list_sessions` with
`linked: true`, `include_archived: true` lists the sessions this one started, and the record of
each that landed is `grep -l "^branch: <its branch>$" <ledger>/*.md` (on the base now). Every open
item in that record's `## Next` (apart from `mark done:` and `for the parent:` items, which are
Main-session steps below) is a row of the triage table, with its `<id8> <n>` as Source. None is
dropped unnamed: the app's note quotes only the start of a child's report, so the record, not the
note, is the source. A child that shared this session's worktree has no record until this session
writes it from the child's `for the parent:` item (Main-session steps, item 4); read that item in
the child's full last report (`mcp__ccd_session_mgmt__list_events` when the note was cut).

**Charter.** A session that starts sub-sessions works from a charter: the numbered list of items
it set out to do, in the user's own ids (T1, W2 …), written in its first reply and in its record's
`## Intent` as `Charter: T1 …, T2 …`. The charter is fixed. An item joins it only on the user's
word, marked `(added <date>)`; a follow-up never joins it by being found. The § 5 answer that
accepts a Do now row (Triage, below) is that word for the row. A session with no charter
in its record treats what the user asked for in this conversation as one. A session started by
`/backlog pick` has its charter in its first prompt. Before it starts a sub-session into a
worktree, for a charter item mid-task as at § 3, it runs `worktree-flow process-gate` and starts
none while that exits 1 (§ 3, Process gate first).

**Triage.** The Follow-ups, this session's own and its children's, are one triage table, never a
card each: built, asked and carried out exactly as `/backlog` § triage says, in three lanes. It
aims to spend the context this session still has before the archive drops it, and to leave
nothing behind:

1. **Do now**: clear, needs no choice, and the context is here. Small: done here before the
   landing (it then counts as Done). Bigger: a sub-session started after the landing (§ 3),
   forked when the evidence lives in this conversation, fresh with a brief when it lives in files.
2. **Log**: real and clear, not for now, and writing it down needs no decision. Opened here as an
   issue in the kit's repo (a kit gap, below) or the project's own tracker, else written as a
   `logged` backlog row; the resume names each `owner/repo#n`.
3. **Decide**: needs the user. Keep starts a § 3 session; Defer and an Open left open become
   backlog rows that `/backlog review` asks about again; Drop is only marked done.

The user settles the lanes and verdicts (§ 5) before anything is carried out. Afterwards no
triaged item is left in `## Next` of this session or its children's records, except a kit gap
that could not be opened. A child with an open parent runs the lanes itself and leaves only its
Decide rows to the parent (§ 3).

**Kit gaps.** A follow-up whose fix belongs to a kit (a skill, hook, rule, recipe or script an
installed plugin supplies from the plugin cache, not a file of this repo) is a Log row, never a
§ 3 session: it is an issue in that kit's repo, the one list of every project's gaps.
For each:

1. `kit-repo <plugin, plugin@marketplace or the kit file's path>` names the repo from the
   plugin's marketplace source.
2. Draft it by the kit's `kit-gap` template: title `<plugin>: <the gap>`; body sections Plugin,
   File, What happens, What should happen, Found in. When the kit's repo is public, Found in
   describes this project generically (stack, plugins, the stage that ran), never by name, link
   or domain detail.
3. Show the drafts under the triage table; the § 5 question opens them. On that word,
   `gh issue create --repo <owner/repo> --label kit-gap --title "<title>" --body-file <draft in the scratch folder>`
   (a repo without the label takes it without, and the resume says so), and the record's
   `## Decisions` names each `owner/repo#n`.
4. When `kit-repo` names no repo, `gh` is missing or signed out, `gh repo view <owner/repo>`
   fails, or the user leaves them out, the gap goes to the record's `## Next` as
   ``kit gap, not opened (<reason>): <title>``, so a later session opens it. Such an item from an
   earlier record is retried here the same way and marked done once opened.

**Working together.** Unless `kit.json` `closeOut.feedback` is `false`, the resume ends with
Working together, a short two-way exchange about the collaboration, the last thing before the
§ 5 question, so the user answers it there:

1. **Claude's half**: at most two items, `W1` and `W2`, in the first person, said the way a
   colleague would say it across the desk: an opinion or an assumption, with what, where and why,
   and what Claude would do instead. It is about the work's direction and the partnership, not
   its bookkeeping:
   1. are we going the right way: a design that grew too complicated, a goal that drifted, a
      shortcut that will cost later;
   2. what we missed: a question nobody asked, a user or case left out, a check that never ran;
   3. how we talk: the conversation buried under logs and tables, a joke answered with a report,
      an ask that was unclear, an answer that waited.

   Either side's habits count. Counts, costs, line totals and commit messages stay out unless one
   is the reason for the point; nothing that would fit any session; no flattery and no apologies.
   A habit worth keeping may go in as a suggestion ("keep doing X: it is why Y went fast"). With
   nothing worth saying there are no items. Examples:
   `W1: scope map — I think the three-level scope map is overcomplicated for two apps: every brief now explains it before doing anything. One flat list would route the same way; I'd cut it before it spreads.`
   `W2: our chat — my last three replies were mostly check output, and your joke about the naming got a table back. I'll keep the logs in the files and talk to you here.`
2. **The user's half**: one line under it inviting the user's own, answered by reference in the
   same message as the § 5 answer (`W1 agree; and stop doing X`). It is shown even when Claude
   has no items, and costs no extra turn.
3. **Into the record.** Every item from either side goes into the record's `## Working together`
   (`/handoff`), one per point, opening with `Claude:` or `User:`: Claude's when the resume is
   written, the user's from the § 5 answer, before § 2 step 1's commit. A child with an open
   parent writes it there like its follow-ups (§ 3), so the parent reads it; a child sharing the
   worktree puts it into its `for the parent:` item. With the ledger off it stays in chat, and
   repeats go unseen.
4. **Repeats.** The session-start brief lists the newest Working together items of recent records
   (the records' `## Working together` hold the rest). A point from either side that makes the same point as
   one there is marked `(repeat of <id8>)`, and close-out proposes the exact line for its one
   home: voice in the user's output-style file (`~/.claude/output-styles/<style>.md`), how the
   user and Claude work in the global `~/.claude/CLAUDE.md`, project facts in project memory.
   For Claude's own item the line comes with it before § 5; for a repeat the user raises in the
   § 5 answer, in § 6. It names the file and the line and never writes either file itself.

**Issues.** The issues list above (`worktree-flow issues`) names every issue the landing's commits
close (`Closes #n`, `fixes owner/repo#n` …) or only mention, with its state on GitHub. GitHub closes
an issue from a commit only when the commit reaches the default branch, so an issue fixed on any
other base stays open unless this step closes it. None is left out:

1. An issue a commit closes is named on its Done line as `owner/repo#n`. So is a charter item that
   is an issue (the user said `#n`) and is done although no commit names it; it joins the close
   list by hand.
2. A mention-only issue joins the close list when this work finishes it; otherwise the recap names
   it as left open, with why.
3. The **close list** is the open issues the list marks `✓` when the base is not the default
   branch, plus the ones steps 1 and 2 added. They close after the push (§ 2 step 5), on the § 5
   answer; with no push the resume names them as closing on the next one. On the default branch
   the push closes them itself: § 2 step 5 confirms each.
4. A child session (§ 2 step 6) closes nothing: its commits reach the parent's landing, whose own
   list names them (`/close-siblings` § 2 step 5).
5. When the list says the state is unknown (`gh` or `glab` missing, signed out or refused, no
   GitHub or GitLab remote), the resume names the issues as not checked, with that reason;
   nothing is closed.

**Project steps.** Each `session-ext-close-out` skill listed in this session (the project's own, or
an overlay plugin's) runs here, in name order, before anything lands: load it and do what it says.
What it finds goes into the three buckets like everything else; a step it marks as required and
that failed is Not done. With no such skill, there are no project steps. A skill whose description
says `Main session only.` is skipped in a child session (§ 2 step 6) and named in Done as
"deferred to the parent".

**Main-session steps.** Some steps run once, in the main session, on the merged tree, rather than
in every sub-session (the sdlc workflow's Project bindings, Sub-session):

1. **In a child session** they are skipped, each named in Done as "deferred to the parent": the
   `kit.json` `preflight` steps with `"scope": "main"`, the whole `test` suite and `build` (§ 2
   step 3), and edits to another session's ledger record, to `kit.json` `parentFiles` (a
   changelog, roadmaps, release notes) and to top-level `<sdlc>/*.md` files. The child's record's
   `## Next` lists each edit it owes instead, as `mark done: <id8> <n> — <what finished it>` or
   `for the parent: <file>: <the edit>`; `session-ledger --done` refuses another record in a child
   (`--in-child` only for its own sub-sessions' records), a commit of a top-level `<sdlc>/*.md`
   file is refused (exit 10), and a commit of another parent-owned file prints a `parent-files:`
   line, so such an edit is undone before the commit, or in the next one, and listed.
2. **In a session with no parent** they run here, before landing: each step
   `preflight status --scope main` shows with commits since its last run (`preflight run <id>`
   when it has a command, else what its description says, then `preflight done <id>`), against
   `git merge-base HEAD <base>`. Their fixes are committed through `/git commit` like any other.
   `/sdlc:finish` in such a session already ran the extensions marked main session only.
3. **Children's items** (Children's follow-ups, above): a `mark done:` item is carried out with
   `session-ledger --done <id8> <n>`, a `for the parent:` item is written here, then each is
   marked done in the child's record.
4. **A child sharing this session's worktree has no record** (#47): the desktop app lets only the
   worktree's owner edit its `.claude/`, so the Stop hook writes none for it (its brief and
   `session-ledger --record` say so). It ends its final report with a `for the parent:` item
   holding its record's `title:`, Intent, Decisions and Next instead. In the child, that item is
   the record step of § 2 step 1 and of `/handoff`. Here, the parent writes it as the child's
   record, `<ledger>/<child's first day>-<child id8>.md` with `id:`, `date:`, `branch:` and
   `title:` in the front matter and the three sections, and commits it with its own work through
   `/git commit`; its Next items are triage rows like any child's.

## 2. Land, when Not done is empty or the user says land anyway

Merge back into the integration branch one branch at a time: the base is merged into the worktree
branch first, so a conflict is resolved in the worktree that made the change, then
`worktree-flow land` fast-forwards the base — the integration branch never takes a conflicted
merge. `worktree-flow conflicts` predicts conflicts with the base and every other active worktree
before that; run it before starting a second session on the same files. Ledger records never
conflict (one file per session). The brief also reads every other worktree's unmerged records, so
a file a neighbour touched there is flagged here too.

1. The triage's `do now: here` rows (§ 1, Triage) are done first, right after the § 5 answer, so
   step 3's checks cover them and they land with the rest; the issues of its Log rows are opened
   and its backlog rows written in the same pass (`/backlog` § triage item 4).
   Then the uncommitted session files: commit them through `/git commit`, with the ledger record
   written (format: `/handoff`) — an uncommitted record is lost when the worktree goes. A child
   sharing its parent's worktree has no record to write: its record's text is the `for the
   parent:` item of its final report (§ 1 Main-session steps, item 4).
   Commit only on the user's word: the close-out question below (§ 5) carries it, so one answer
   commits and lands, never a commit question followed by a landing question.
2. The landing preview above says the base has commits this branch lacks: bring them in here, so any
   conflict is resolved by this session, in this worktree — the app's `sync_with_base_branch` with
   `base: <base>`, or `git merge --no-edit <base>` when the app refuses that base. Right after the
   merge, `worktree-flow deps` reinstalls dependencies when the base changed a lockfile or manifest
   (`kit.json` `commands.install`), so the checks and the lint hook run against the base's tools.
   Resolve, run the project's checks, conclude the merge with `/git commit` (a conflicted path resolved by hand is
   `git add`ed by the user first; exit 7 names any left), and dry-run again. A conflicted
   generated file or `<sdlc>/backlog.md` goes to `worktree-flow regenerate` first, never straight
   to a hand edit: it merges the backlog by its rows and rebuilds each file a `kit.json`
   `regenerate` rule names, staging each; resolve a generated file's sources first when they
   conflict too. Only a backlog it leaves conflicted, saying why, is resolved by hand. When the session
   started in a worktree cut from an older commit (its SessionStart said `starts <n> commit(s)
   behind <base>` and it was not adopted), its work was done against older files: name that in
   the resume, and check the merged base's changes to the files this session touched
   (`git diff <merge-base>..<base> -- <those files>`) before step 3.
3. Run the project's checks on the branch as it will land (after the base is merged in): every
   command in `kit.json` `commands` that CI also runs (`check`, `lint`, `test`, `build`), or the
   project's own `/check` command when it has one, so a failure is caught here rather than on the
   base. They run through the `core` plugin's check runner (`/core:check` or the
   `core:check-runner` agent), so only its pass/fail lines and failing `path:line` reach this
   session: one narrowed command (one test file, one file's lint) inline when a reported cause is
   too thin to act on, a whole command inline only when that agent cannot start or the user asks
   for the log, and the resume says which. A step the runner reports NOT RUN because its only
   form rewrites files (a `lint` that applies fixes) is run inline by this session, its fixes
   committed through `/git commit`, and the checks run again. A child session (step 6) runs `check`, `lint` and the tests that cover the files it
   changed; its parent runs the whole suite and `build` on the merged tree (`/close-siblings`
   § 3), and the resume names them as deferred to the parent. A failure the session introduced
   is fixed and committed first; one it did not (the base already fails) is named in the resume.
   Either stops the landing until fixed or the user says land anyway; a step not run is reported
   as such.
4. `worktree-flow land` — a fast-forward of the base, nothing else. It refuses when the checkout
   holding the base has an uncommitted edit in a file the landing changes: report that file; the
   user settles that checkout.
5. Push the base (`/git push` from the checkout holding it, or `git push origin <base>`) only when
   the user's answer said push. Never push the session branch for a landed change: the base
   carries it now. When it was pushed earlier, § 4 deletes it on origin, on that answer's word.
   After that push, a top-level session closes the close list (§ 1, Issues): each with the
   line `worktree-flow issues` printed (`gh issue close … --comment "Fixed on <base> by: <commit
   subjects>"`; on GitLab `glab issue note … --message "…"; glab issue close …`), one visible
   command per issue, the same shape for one added by hand. On the default branch it closes none
   and confirms each closed instead (`worktree-flow issues` again, which reads each state); one
   still open is closed the same way.
6. After a push from a **top-level session**, wait for the CI run on the pushed commit, when the
   repository has CI. A **child session** skips this step: `mcp__ccd_session_mgmt__get_session`
   with `"self"` shows a `parentSessionId` and `detached` not `true` (a proposal card,
   `start_session`, a side session), or its base (`worktree-flow base`) is another session's
   `claude/*` branch, which it lands into and never pushes. Its parent pushes and waits for the run
   (`/close-out`, or `/close-siblings` § 4); a push the user asked for in the child is named with
   its commit in the resume, so the parent's run covers it. **A parent that is archived no longer
   pushes**: `get_session` on the `parentSessionId` shows `isArchived: true` (or no session) — a
   card the user started after its proposer was archived, or a parent archived since. Such a
   session is top-level for this step and for § 5's buttons, and its base is an integration
   branch, not a `claude/*` one. So is a session whose parent works in another repository: that
   parent cannot merge this branch. So is a session a parent's close-out started (§ 3), whose
   brief says so: that close-out is over, so the parent will never push for it, whether or not the
   user archived it. This test is the one every "child session" or "sub-session"
   in the kit means; once it says child, record it with `worktree-flow role child`, so the kit's
   scripts see it too (`preflight` reminders, `session-ledger --done`, the commit's
   `parent-files:` line; without a record they take a `claude/*` base as the sign). `forge-ci` does
   the forge's side, GitHub runs through `gh` and GitLab pipelines through `glab` alike. Find the
   run with `forge-ci runs <base>` (it looks once more when none shows yet), then one
   `forge-ci wait <id>` with `run_in_background`, so its exit wakes this session: no polling loop
   here. Its exit tells the result: 0 green, 1 red, 2 cancelled, 3 the CLI is missing or cannot
   read the repository (say so with the reason it printed, which names what the token lacks), 4
   still running at its timeout, 5 skipped or waiting on a manual job. Green: one line in the
   resume. Red: `forge-ci failed <id>` names each failed job, where it failed and the end of its
   log; that run is a Not done item, and the archive waits for the user's word. **Cancelled is
   not red** when the forge cancels a run in progress for a newer push to the same branch:
   `forge-ci newest <base> --contains <pushed commit>` names the newest run on the base and
   whether it holds the pushed commit; when it does, wait for that one the same way. Follow at
   most two such hand-overs; after that, name the jobs that passed before each cancel and the
   newest run's link as not waited for, and let the user decide the archive. `runs` finding no
   run means no CI for this push (on GitLab, a pipeline may run for merge requests only): say
   that, never green. No push, no CI, or a child session: skip this step.
7. Archive this session (`mcp__ccd_session_mgmt__archive_session`, `session_id: "self"`) only when
   the user's answer said archive, and only once `worktree-flow status` shows this worktree clean
   and merged — the app takes the worktree back (detached into its reuse pool, which it reuses or
   reaps), and nothing is lost because the base holds every commit. After a push from a top-level
   session, the archive also waits for step 6's run to finish green. **Children hold it too**:
   `mcp__ccd_session_mgmt__list_sessions` with `linked: true` lists the sessions this one started,
   and a child the user started that has not landed, working or waiting on the user, or one that
   landed on the base after this session's push (`git log origin/<base>..<base>` lists commits),
   is owed this session's push and CI wait.
   Name it in the resume and let the user decide; a click on "Land, push, archive" covers this
   session's own push, not the children's. A session § 3 started after this landing does not hold
   the archive: it was cut from the landed base and owes this session nothing; once this session
   is archived it finds its parent archived and pushes itself (step 6). Neither does a proposal
   card an older close-out left that the user has not started. It ends this
   conversation, so it is the last call: the session resume (§ 6) is the message right before it.

Outside the desktop app there are no session tools: skip the parts that need them, land, and say
what is left for the user to do (push, remove the worktree).

## 3. Follow-up sessions

The § 5 answer is the user's word for these sessions, so they are started, not proposed: a
proposal card expires unseen after a week, and the item it carried would be gone from both the
inbox and the backlog. One `mcp__ccd_session__start_session` per triage row (§ 1, Triage) whose
lane the answer left as `do now: fork` or `do now: fresh`, or whose verdict it left as Keep,
`initiation: "user_asked"`, `use_worktree: true`, after the landing when there is one, so the base
already holds this work.

**Process gate first.** Before the first start, run `worktree-flow process-gate`. A sub-session in
a worktree reads the `.claude/` of the checkout its worktree sits in, not its branch's, so a
process change of this session (a record flagged `process-change`: settings, skills, agents,
commands, rules, MCP config, `CLAUDE.md`, `kit.json`) that has not reached that checkout's working
tree reaches no sub-session. Exit 0: start them. Exit 1: start none; tell the user the files it
names and that the change must land there first (the landing on the branch that checkout has out
does it), or that the sessions can start outside the checkout, and wait for their word. Never
start them anyway and mention it afterwards.

The sessions:

1. **Do now, `fork`**: `context: "fork"`. It inherits this conversation, so the evidence that made
   the row clear (what was tried, read or ruled out) comes along. Its `prompt` is short: which row
   (`F3: <What>`), what done looks like, and the opening and closing lines below.
2. **Do now, `fresh`**, and **Keep**: `context: "fresh"`. Its `prompt` names the files, what done
   looks like, and the entry point (`/sdlc:intent <new-slug>` for anything that needs an agreed
   outcome first, which a Keep usually does), with the row's What, Why and Source as its charter.

Every `prompt` opens with `First run: worktree-flow adopt <base> — this worktree's base is <base>.`
(a new session's worktree may be cut from the repository's default branch rather than `<base>`;
`adopt` steps past the files the SessionStart hooks already wrote, `.codegraph/` and the ledger's
`INDEX.md`) and closes with
`When the work is done (after /sdlc:finish for an SDLC item), run /close-out; it lands your branch on <base>. Your parent's close-out is over: at yours you are top-level, so you push <base> and wait for its CI run yourself.`
Every sub-session brief says who lands its branch, this one or its parent when notified, so a
finished branch never waits on a question the user may archive away. Three sessions per close-out
at most: when the triage proposes more, it proposes them as fewer sessions with several rows each
(one charter, `F2, F5`) instead, and says so in the table.

A **child with an open parent** (§ 2 step 6) starts no sessions. It runs the lanes on its own
follow-ups (`/backlog` § triage item 6): its Do now rows that fit here are done here, its Log rows
are opened as issues (a `log: backlog` row becomes a `for the parent:` item), and only its Decide
rows go to its record's `## Next` with their What and `— why:` (`/handoff`). Its § 5 recap names
those in a few words each, so the parent's note shows them; the parent decides them (§ 1, Triage).
Its Working together items go to the record's `## Working together` the same way (§ 1, Working
together).
A child whose parent is archived triages and starts them here, as a top-level session does.

## 4. Other worktrees

`worktree-flow status` is the clean-up list: `✓` marks a clean worktree whose commits are all in
its base. A session still in the app goes by archiving it: the app detaches its worktree into its
reuse pool and reuses or reaps it itself, and `status` shows those as pool, not `✓`; an orphaned
worktree goes by `worktree-flow remove <path>`, which refuses anything unmerged or dirty. A
session that stopped before its last commit leaves its record dirty, and `status` names it, since
it goes with the worktree.

From `status`, list the worktrees marked `✓` (merged, clean). Offer to clear them in one line:
a session still in the app is archived through `archive_session` (find it with
`mcp__ccd_session_mgmt__list_sessions` by branch), only after the user agreed — a pinned one is
refused until unpinned, and the app then keeps the worktree detached in its reuse pool rather than
deleting it; a worktree no session owns any more goes with `worktree-flow remove <path>`, which
refuses anything unmerged or dirty. Never remove one marked `·`.

**This session's branch on origin.** When this branch was pushed, nothing else deletes it there.
Before § 5, `worktree-flow stale-remote --landing <this branch>` says whether it will be stale
once landed and pushed, or why it is kept (unmerged commits, checked out in another worktree, a
protected name). When it will be stale, § 5's push button also deletes it. After § 2 step 5's push,
run the listing again without `--landing`; only when it still says stale,
`git push origin --delete <this branch>`, one visible command, never forced. A button without a
push deletes nothing here; a branch the listing kept stays, its reason in the resume.

## 5. Ask once

End with `mcp__ccd_turn__wrap_up` (in the desktop app; elsewhere, one closing question): the
recap is the three bucket counts and the land state; the ask is the one decision left. With Not
done empty the first button is "Land, push, archive" (message: land on `<base>`, push `<base>`,
wait for its CI run, then archive this session) and the second "Land only". In a child session
(§ 2 step 6) the first is "Land and archive" (message: land on `<base>`, then archive this
session; the parent pushes and waits for the CI run); with Not done items, the first button
continues the work and the second lands anyway. The triage table (§ 1) is shown before the
question and rides on every landing button: its message says "with the proposed lanes and
verdicts", which covers doing the `here` rows, opening the drafted issues of the Log rows (kit
gaps and the project's own), writing the backlog rows and starting the § 3 sessions. The user
answers by F-ids instead, lists and ranges alike (`F1 log, F3 fork, F4 keep, F5–F7 drop`), and a
row the answer does not name keeps its proposal. A kit gap the answer drops or leaves unopened
stays in `## Next` as not opened.
Uncommitted session files (§ 2 step 1) ride on every landing button the same way: its message
starts with committing them through `/git commit`, so the click accepts and commits in one
answer. This branch on origin (§ 4) rides on the button that pushes: when the listing says it will
be stale, the recap names it and that button's message adds "then delete origin/<branch>". The
close list (§ 1, Issues) rides on the button that pushes too: its message adds "then close
<owner/repo#n …>", and the recap names the issues that stay open. Working together (§ 1) needs
no button of its own: the user may answer in words instead of a click, the landing choice first
and their points after it (`land, push, archive; W1 agree, and stop doing X`); a click means none
from the user. Either way their items reach the record before the commit. The user's click is the
authorization for exactly what its message says, nothing more; the `git push --delete` and
`gh issue close` (`glab issue close`) still go through the normal permission ask.

## 6. Session resume, the last message before the archive

Once the user's answer is carried out (landed, pushed when asked, its CI run reported in a
top-level session), and before `archive_session` when they asked for it, write one chat message
for a reader who did not follow the session: what changed in the repo and why, at the level of the
product or the way of working, not of git.

1. **Sources, not memory.** The _what_ comes from the commit subjects since the base
   (`git log <base>..HEAD --format=%s`) and the archived item's plan, retold in plain words,
   never quoted; the _why_ from the intent's
   "What to implement", the plan's Deviations and the record's `## Decisions`. Nothing that is
   not in one of those goes in. A plan Deviation (`IMPROVED`, `FORCED`, `BLOCKED`) is quoted as
   its line's _why_ verbatim, not reworded: it is already a "what — why". A one-line Deviation
   that names a label takes its _why_ from that label instead: the intent line's clause, or
   the ledger Decisions entry it names.
2. **Every line is "Where: what — why".** The _where_ is a recipe or area name from the project's
   recipe index (`kit.json` `paths.recipes`) when one covers it, so resumes read alike across
   sessions; otherwise the command, hook, rule, skill, agent, page, store or feature name — not a
   file path unless the file is the area. The _why_ is the reason the change was made, in a few
   words. A line whose change closed an issue ends with it, `(owner/repo#n)`. Example:
   `report-export: failed rows listed after the run — users could not tell which rows were skipped (my-org/my-app#41).`
3. **Four lists, in this order, each numbered, empty ones left out:**
   1. **Major changes** — at most seven lines, one per outcome the user would notice.
   2. **Process changes** — every file changed since the base under the ledger's process paths
      (`PROCESS_PATHS` in the plugin's `lib/hook-utils.mjs`: `CLAUDE.md`, `AGENTS.md`, `kit.json`,
      `.claude/{commands,agents,rules,skills}`, `.claude/settings.json`, `.mcp.json`), from
      `git diff --name-status <base>..HEAD -- <those paths>`. Here the file is the unit: one line
      per file, its name and a few words on the change, e.g. `close-out.md — added § 6 resume`. A reader
      checks this list to know what changed in how the repo is worked on.
   3. **Chores and small fixes** — one short line each, a few words after the "where"; a dozen at
      most, the rest folded into one line ("and four doc touch-ups").
   4. **Follow-ups** — where each triaged row went that was not done here: the sessions started
      (linked), the issues opened (`owner/repo#n`), the backlog rows written, and a kit gap left
      unopened, each with the reason. A row done here belongs under the first or third list.

   An optional closing line, **Lessons**, names one or two things recorded in memory or in the
   record's Decisions that change how the next session works.
4. **Leave out** branch names, commit hashes and counts, push and ledger state, test counts, and
   anything the § 1 buckets or the wrap-up recap already carried. "Landed" is implied by reaching
   this step.
5. **A flow diagram only on request** (`with diagram` in the arguments, or asked in chat): the
   session's stages as a flowchart (at most six boxes, labels of a few words) before the lists. It
   costs tokens on every close-out, so it is never drawn unasked.
6. **Under 250 words** without the diagram. Full sentences only where a line needs a reason;
   no headings inside the message, the list names are enough.
7. **Chat only.** The resume is not written into the record or the item: the record's Intent,
   Decisions and Next hold the same facts for agents, and a second copy would rot (the reason the
   record has no Result section). `/handoff --export` renders the same format for a reader
   outside the repo.
8. **No Working together here.** It came before § 5 (§ 1, Working together), where it could be
   answered, and lives in the record; this message is the last before the archive, so nothing in
   it can be. The one exception closes the resume: the proposed line for a repeat the user raised
   in their § 5 answer (§ 1, Working together, item 4), with its file, counted apart from the 250 words.
