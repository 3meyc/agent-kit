---
description: Close out a worktree session — resume of done / follow-up / not-done work, triage of the follow-ups (right now, to issue or backlog, decision, drop), then land on the base branch, start the sessions the triage asked for, push on the user's word, and end with a where-what-why session resume before the archive. Runs after /sdlc:finish
argument-hint: [slug] [land | land and push | land, push and archive] [with diagram]
allowed-tools: Bash(worktree-flow:*), Bash(session-ledger:*), Bash(preflight:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/preflight.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree-flow.mjs:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs:*), Bash(git status:*), Bash(git log:*), Bash(git rev-parse:*), Bash(forge-ci:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/forge-ci.mjs:*), Bash(kit-repo:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/kit-repo.mjs:*), Bash(gh repo view:*), Bash(glab repo view:*), Bash(git remote get-url:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ref.mjs:*)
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

**Order in the reply**: the opening paragraphs, **Working together** (below; left out when
`kit.json` `closeOut.feedback` is `false`), the three buckets with the triage table, then the § 5
question.

Build it from evidence, not memory: the SDLC item when there is one (`<sdlc>/archive/*-<slug>/`
after `/sdlc:finish`, else `<sdlc>/<slug>/` — unchecked plan steps, the Review's finding
dispositions, any `PENDING` gate), this session's record (`## Next`), the open `## Next` of every
child it started (below), and what the user asked for in this conversation. Sort every item into
exactly one bucket and show the three as numbered lists, empty ones as "None":

1. **Done** — asked for, built, verified. One line each, with the check that proved it.
2. **Follow-ups** — every open `## Next` item of this session and its children, and the real,
   self-contained work found along the way (deferred review findings, enhancements, inherited
   defects, kit gaps), summarized as the rows F1…Fn of one triage table (below), each with its
   Next: right now, to an issue or the backlog, a decision for the user, or drop.
3. **Not done** — asked for but missed, failed, or with a gate still open, each with why and its
   entry point (`/sdlc:build <slug>` …). Anything here blocks landing unless the user overrides.
   For an item whose plan's Review records a slice finished here (`/sdlc:finish <slug> slice
   …`), the later slices' open steps are the next slice, not Not done: the resume names it
   under Done with its entry point.

**Checks only the user can make** (a live system behind their sign-in, a fetch only their VPN
reaches, hand testing in a built app) are in no bucket and no triage row: one line after the
three lists names them, `Not run, yours to check: <check>; <check>`, and nothing writes them to
`## Next` (`/handoff`). An SDLC gate still `PENDING` on such a check is the item's, under Not
done, as before.

**Children's follow-ups.** A child with an open parent leaves its follow-ups to that parent (§ 3),
so the parent reads them; one whose brief says `owned by you` triaged its own, and is skipped here. In the desktop app, `list_sessions` with
`linked: true`, `include_archived: true` lists the sessions this one started, and the record of
each that landed is `grep -l "^branch: <its branch>$" <ledger>/*.md` (on the base now). Every open
item in that record's `## Next` (apart from `mark done:` and `for the parent:` items, which are
Main-session steps below) is a row of the triage table, with its `<id8> <n>` as Source. None is
dropped unnamed: the app's note quotes only the start of a child's report, so the record, not the
note, is the source. A child that shared this session's worktree has no record until this session
writes it from the child's `for the parent:` item (Main-session steps, item 4); read that item in
the child's full last report (`list_events` when the note was cut).

**Charter.** A session that starts sub-sessions works from a charter: the numbered list of items
it set out to do, in the user's own ids (T1, W2 …), written in its first reply and in its record's
`## Intent` as `Charter: T1 …, T2 …`. The charter is fixed. An item joins it only on the user's
word, marked `(added <date>)`; a follow-up never joins it by being found. The § 5 answer that
accepts a Right now row (Triage, below) is that word for the row. A session with no charter
in its record treats what the user asked for in this conversation as one. A session started by
`/backlog pick` has its charter in its first prompt. Before it starts a sub-session into a
worktree, for a charter item mid-task as at § 3, it runs `worktree-flow process-gate` and starts
none while that exits 1 (Follow-up sessions, Process gate first).

**Triage.** The Follow-ups, this session's own and its children's, are one triage table, built,
asked and carried out by Triage (below), one Next per row: ☑︎ Right now (a `here` row done before
the landing then counts as Done), ↓ To issue or To backlog, □ Decision?, ☒︎ Drop. Afterwards no triaged item is left in `## Next` of this
session or its children's records, except a kit gap that could not be opened.

**Issues.** The issues list above (`worktree-flow issues`) becomes the close list by Close list
(below).

**Project steps.** Each `session-ext-close-out` skill listed in this session (the project's own, or
an overlay plugin's) runs here, in name order, before anything lands: load it and do what it says.
What it finds goes into the three buckets like everything else; a step it marks as required and
that failed is Not done. With no such skill, there are no project steps. A skill whose description
says `Main session only.` is skipped in a child session (Child or top-level) and named in Done as
"deferred to the parent".

**Main-session steps.** Some steps run once, in the main session, on the merged tree, rather than
in every sub-session (the sdlc workflow's Project bindings, Sub-session):

1. **In a child session** they are skipped, each named in Done as "deferred to the parent": the
   `kit.json` `preflight` steps with `"scope": "main"`, the whole `test` suite and `build`
   (Landing, step 4), and edits to another session's ledger record, to `kit.json` `parentFiles` (a
   changelog, roadmaps, release notes) and to top-level `<sdlc>/*.md` files. The child's record's
   `## Next` lists each edit it owes instead, as `mark done: <id8> <n> — <what finished it>` or
   `for the parent: <file>: <the edit>`; `session-ledger --done` refuses another record in a child
   (`--in-child` only for its own sub-sessions' records), the `parent-files-guard` hook refuses an
   edit to a parent-owned file and a commit of one is refused (exit 10), so such an edit made
   through the shell is undone before the commit and listed. Only the user's word lets one through
   (`worktree-flow allow <glob>`).
2. **In a session with no parent**, or a top-level one (Child or top-level), they run here,
   before landing: each step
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

The session-start brief also reads every other worktree's unmerged records, so a file a neighbour
touched there is flagged too, besides the committed conflicts `worktree-flow conflicts` predicts.

1. The triage's `Right now: here` rows are done first, right after the § 5 answer (Triage, Order).
   Then the uncommitted session files: commit them through `/git commit`, with the ledger record
   written (format: `/handoff`) — an uncommitted record is lost when the worktree goes. A child
   sharing its parent's worktree has no record to write: its record's text is the `for the
   parent:` item of its final report (§ 1 Main-session steps, item 4).
   Commit only on the user's word: the close-out question below (§ 5) carries it, so one answer
   commits and lands, never a commit question followed by a landing question.
2. Land by Landing: bring the base in when the landing preview above says it has commits this
   branch lacks, run the checks on the branch as it will land, CI on the branch when Landing step
   5 applies (`closeOut.branchCi`), then `worktree-flow land`. A
   session whose brief names another session as the owner of its landing, and whose work holds
   scope `added after the brief` (Follow-up sessions, item 5), commits but does not land: its
   resume names that scope, and the owning session checks it before it lands.
3. Push by Push, only when the user's answer said push; this session's branch, when it was pushed
   earlier, is deleted on origin by § 4. A top-level session then closes the close list (Close
   list) and waits for the CI run (CI wait); a child session (Child or top-level) skips both.
4. Archive this session (`archive_session`, `session_id: "self"`) only when
   the user's answer said archive, and only once `worktree-flow status` shows this worktree clean
   and merged — the app takes the worktree back (detached into its reuse pool, which it reuses or
   reaps), and nothing is lost because the base holds every commit. After a push from a top-level
   session, the archive also waits for the CI run to finish green. **Children hold it too**:
   `list_sessions` with `linked: true` lists the sessions this one started,
   and a child the user started that has not landed, working or waiting on the user, or one that
   landed on the base after this session's push (`git log origin/<base>..<base>` lists commits),
   is owed this session's push and CI wait; one whose brief says `owned by you` owes and is owed
   nothing (Follow-up sessions, item 7). Name it in the resume and let the user decide; a click on "Land, push, archive" covers this
   session's own push, not the children's. A session § 3 started after this landing does not hold
   the archive: it was cut from the landed base and owes this session nothing; once this session
   is archived it finds its parent archived and pushes itself (Child or top-level). Neither does a proposal
   card an older close-out left that the user has not started. It ends this
   conversation, so it is the last call: the session resume (§ 6) is the message right before it.

Outside the desktop app there are no session tools: skip the parts that need them, land, and say
what is left for the user to do (push, remove the worktree).

## 3. Follow-up sessions

The § 5 answer is the user's word for these sessions, so they are started, not proposed: one per
triage row the answer left as `Right now: fork` or `Right now: fresh`, after the landing when
there is one, by Follow-up sessions (process gate first).

A **child with an open parent** (Child or top-level) starts no sessions: it runs the triage on its
own follow-ups and leaves only its Decision rows, and its Working together items, to the parent
(Triage, item 8). A child whose parent is archived triages and starts them here, as a top-level
session does.

## 4. Other worktrees

`worktree-flow status` is the clean-up list: `✓` marks a clean worktree whose commits are all in
its base. A session still in the app goes by archiving it: the app detaches its worktree into its
reuse pool and reuses or reaps it itself, and `status` shows those as pool, not `✓`; an orphaned
worktree goes by `worktree-flow remove <path>`, which refuses anything unmerged or dirty. A
session that stopped before its last commit leaves its record dirty, and `status` names it, since
it goes with the worktree.

From `status`, list the worktrees marked `✓` (merged, clean). Offer to clear them in one line:
a session still in the app is archived through `archive_session` (find it with
`list_sessions` by branch), only after the user agreed — a pinned one is
refused until unpinned, and the app then keeps the worktree detached in its reuse pool rather than
deleting it; a worktree no session owns any more goes with `worktree-flow remove <path>`, which
refuses anything unmerged or dirty. Never remove one marked `·`.

**This session's branch on origin.** When this branch was pushed, nothing else deletes it there.
Before § 5, `worktree-flow stale-remote --landing <this branch>` says whether it will be stale
once landed and pushed, or why it is kept (unmerged commits, checked out in another worktree, a
protected name). When it will be stale, or Landing step 5 will push it for its CI run, § 5's push
button also deletes it. After § 2 step 3's push,
run the listing again without `--landing`; only when it still says stale,
`git push origin --delete <this branch>`, one visible command. A button without a
push deletes nothing here; a branch the listing kept stays, its reason in the resume.

## 5. Ask once

End with `wrap_up` (in the desktop app; elsewhere, one closing question): the
recap is the three bucket counts and the land state; the ask is the one decision left. With Not
done empty the first button is "Land, push, archive" (message: land on `<base>`, push `<base>`,
wait for its CI run, then archive this session) and the second "Land only". In a child session
(Child or top-level) the first is "Land and archive" (message: land on `<base>`, then archive this
session; the parent pushes and waits for the CI run). When Landing step 5 applies, the landing
button's message opens with "push this branch (with a draft pull request to `<base>` when its push
alone starts no run), wait for its CI run, land only on green"; with Not done items, the first button
continues the work and the second lands anyway. A session that **does not own its landing and
holds scope `added after the brief`** (§ 2 step 2) offers no landing button: the first is "Commit
and hand back" (message: commit the session files, with the record's `## Next` holding
`for the parent: added after the brief: <what>`; nothing lands, nothing is pushed or archived) and
the second continues the work. Its worktree stays unmerged, so § 2 step 4 does not archive it: the
owning session merges it once the user takes the scope into its charter, and archives it then
(`/close-siblings`, Archive). The recap says the landing waits for that session, by name. The
triage table (§ 1) is shown before the
question and rides on every landing button: its message says "with the proposed Next of each
row", which covers doing the `here` rows, opening the drafted issues of the To issue rows (kit
gaps and the project's own), writing the backlog rows and starting the § 3 sessions; the user may
answer by F-ids instead (Triage, Ask).
Uncommitted session files (§ 2 step 1) ride on every landing button the same way: its message
starts with committing them through `/git commit`, so the click accepts and commits in one
answer. This branch on origin (§ 4) rides on the button that pushes: when the listing says it will
be stale, the recap names it and that button's message adds "then delete origin/<branch>". So
does the close list (Close list, item 3). Working together needs no button of its own (Working
together, item 2); either way the user's items reach the record before the commit. The user's
click is the authorization for exactly what its message says, nothing more; the
`git push --delete` and `gh issue close` (`glab issue close`) still go through the normal
permission ask.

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
3. **An opening, then four lists.** The message opens with one to three short paragraphs, in the
   voice of the user's output style: what you make of the result now that it is carried out, and
   what you would keep an eye on. Item 1's sources bind its facts, not its opinions. Then the
   lists, in this order, each numbered, empty ones left out:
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
6. **Lists under 250 words**, the opening and the diagram not counted. In them, full sentences
   only where a line needs a reason;
   no headings inside the message, the list names are enough.
7. **Chat only.** The resume is not written into the record or the item: the record's Intent,
   Decisions and Next hold the same facts for agents, and a second copy would rot (the reason the
   record has no Result section). `/handoff --export` renders the same format for a reader
   outside the repo.
8. **No Working together here** (Working together, item 5): only the proposed line for a repeat
   the user raised in their § 5 answer closes the resume, with its file, counted apart from the
   250 words.

## Shared procedures

The procedures and the desktop-app tools cited above by name, shared with `/close-siblings`:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ref.mjs child landing push ci close-list triage sessions together tools`
