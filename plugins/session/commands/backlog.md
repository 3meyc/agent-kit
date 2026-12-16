---
description: The project's backlog of follow-ups nobody is doing yet — show it, triage open ledger items in three lanes (do now, log, decide: Keep, Open, Defer, Drop), pick rows into a new session's charter, review rows past their date. One file, <sdlc>/backlog.md, written by main sessions only
argument-hint: [triage [<word>] | pick B3 B7 … | review]
allowed-tools: Bash(session-ledger:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs:*), Bash(git status:*), Bash(git log:*), Bash(git remote get-url:*), Bash(kit-repo:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/kit-repo.mjs:*), Bash(gh repo view:*), Bash(glab repo view:*)
---

Arguments: $ARGUMENTS

Where things are comes from the project's `kit.json`: `paths.sdlc` (default `docs/sdlc`) and the
ledger (`paths.ledger`, only when `"ledger": true`). Below, `<sdlc>` stands for that path. With the
ledger off there are no records to triage: `triage` says so, the other forms still work.

## The file

`<sdlc>/backlog.md` holds every follow-up a triage sent there, and nothing else. A row enters only
through a triage (below) and leaves only by `pick`, or by a Drop the user gives in `review` or a
triage. Nothing leaves it on a date alone. It is a top-level `<sdlc>/*.md`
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
2. **Kind** says how the row got here: `logged` (the Log lane, in a project with no tracker: the
   backlog is the tracker), `deferred` (a Defer: not now, ask again) or `open` (an Open the user
   left undecided). An older table without the column reads as all `deferred`; the next change to
   the file adds the column.
3. **Until** is **Added** plus 14 days for `deferred` and `open` rows, and `—` for `logged` ones.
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
   of `/backlog` added `<sdlc>/backlog.md merge=union` to `.gitattributes`; `triage`, `pick` and
   `review` delete that line when they find it (and `.gitattributes` itself when the line was all
   it held), in the commit of their own change. Until then `worktree-flow conflicts` names it,
   and the clone's `.git/info/attributes` (set by the session plugin) keeps the file merging as
   text either way.

## No argument: show

Read-only. Show the rows as a table with their B-numbers, rows past **Until** marked due, then
one line each: how many rows by Kind, how many due (`/backlog review`), and the inbox — the
SessionStart brief's count of open `## Next` items, the follow-ups no triage has seen yet
(`/backlog triage`). With no file yet, say so and show only the inbox line.

## `triage [<word>]`: the one triage

`/close-out` § 1 and `/close-siblings` § 1 run this same triage on their follow-ups; run on its
own, it takes the inbox, `session-ledger --owed [<word>]` (the open items, not the auto-closed
ones). A sub-session with an open parent runs it too, on its own follow-ups, and leaves only its
Decide rows to the parent (item 6).

The triage has one aim: **after it, no triaged item waits in `## Next`.** Each one is done,
started, filed in a tracker, written to the backlog, or dropped on the user's word. A follow-up
left in a record is a follow-up asked about again by every later triage, and lost once nobody
reads that record.

1. **Rows.** Every follow-up becomes a row; leave out a `Resume:` item of a session still running
   and `mark done:` and `for the parent:` items (main-session steps, not work). A kit gap is a row
   in the Log lane (item 2.2). A check only the user can make (a live system behind
   their sign-in, a fetch only their VPN reaches, hand testing in a built app) is never a new row:
   the recap says it once as not run (`/handoff`, `## Next`). One already open in the inbox from
   an earlier record is a row proposed Drop, Why `a check only the user can make; the recap said
   it`, so it leaves the inbox. Columns: **#** (F1, F2 …, stable across replies),
   **What** (the change, one line), **Why** (who or what is hurt if it is left undone, one line;
   from the item's `— why:`, else written here, else `(no reason given)`), **Source**
   (`<id8> <n>`, or `this session`), **Lane** (proposed, item 2: `do now: here`,
   `do now: fork`, `do now: fresh`, `log: <owner/repo>`, `log: backlog` or `decide`), **Verdict**
   (Decide rows only, `—` in the others; proposed, its marker before the word, a text symbol, not
   an emoji: `☑︎ Keep`, `□ Open`, `↓ Defer`, `☒︎ Drop`; the first and the last carry U+FE0E so
   they draw as text). The markers live in the Verdict cell only, never as bullets in the text
   around the table. Rows go in lane order, Do now, then Log, then Decide (Keep and Open, then
   Defer, then Drop); each keeps the id it was given, so the ids may run out of order.
2. **Proposed lane.** Ask of each row, in this order:
   1. **Do now** when it is clear what to do, it needs no choice from the user, and the context
      to do it is in this session: a fix for what was found here, a missing test, a doc line, a
      check that failed. Doing it now costs less than writing it down for a session that has to
      find it all again. Where:
      1. `here` when it is small (a few edits, files this session knows), done before the landing.
      2. `fork` when it is bigger and its evidence lives in this conversation (what was tried,
         read or ruled out): a sub-session started with `context: "fork"`, which inherits it.
      3. `fresh` when it is bigger and its evidence lives in files: a sub-session started with
         `context: "fresh"` and a brief this session writes (the files, what done looks like).
   2. **Log** when it is real and clear but not for now, and writing it down needs no decision:
      a defect seen in passing in code this work did not touch, an enhancement with an obvious
      shape. The home is the first that exists:
      1. a kit gap (a skill, hook, rule, recipe or script an installed plugin supplies, not a file
         of this repo): the kit's issues, `log: <kit owner/repo>`, drafted and opened as
         `/close-out` § 1 Kit gaps says;
      2. a project item, when the project has a tracker: an issue in its own repo,
         `log: <owner/repo>`. It has one when `git remote get-url origin` is a GitHub or GitLab
         remote, `gh repo view` (or `glab repo view`) answers for it, and `kit.json`
         `closeOut.tracker` is not `"backlog"`;
      3. otherwise the backlog, `log: backlog`, a `logged` row. A project without git, a forge or
         a signed-in CLI keeps its follow-ups there.
   3. **Decide** when it needs the user: a choice of approach, a priority, a cost only they can
      weigh, or work too big to start without an agreed outcome. Its proposed verdict:
      1. **Keep** only when leaving it hurts concretely: a defect a user sees, a release blocker, a
         failing or missing check, or an unfinished item of the current charter.
      2. **Open** when Claude has no verdict: the evidence points both ways, or the choice is the
         user's (taste, priority, a cost only they can weigh). Its Why says what the choice hangs on;
         the user decides.
      3. **Defer** for the rest: polish, wording, refactors, process tweaks.
      4. **Drop** when the Why does not hold up: already done elsewhere, superseded, no reason
         given, or a check only the user can make.
3. **Ask.** Show the table (its columns are the structure; the words in them and around it follow
   the user's output style, core chat rule 13), with the drafted issues of the Log rows under it
   (title and a two-line body each), then end the turn with `mcp__ccd_turn__wrap_up` (elsewhere,
   one closing question); inside `/close-out` or `/close-siblings` it rides on their one question
   instead. The first button accepts the proposed lanes and verdicts; that answer is the user's
   word for each Do now row to join the charter, for each sub-session to start and for each issue
   to be opened. The user may answer by ids instead, lists and ranges alike, moving a row to another
   lane or giving a verdict (`F1 log, F3 fork, F4 keep, F5–F7 drop`); a row the answer does not
   name keeps its proposal.
4. **Carry out**, after the answer:
   1. **Do now** rows join the charter, `(added <date>)` (`/close-out` § 1, Charter). `here`: done
      in this session before the landing (inside `/close-siblings`, after the merges and before its
      § 3 checks), committed with the rest. `fork` and `fresh`: started after the landing, when
      there is one, as `/close-out` § 3 says; each lands itself through its own `/close-out`.
   2. **Log** rows: each issue opened (`gh issue create --repo <owner/repo> --title "<title>"
      --body-file <draft in the scratch folder>`, a kit gap with `--label kit-gap`; `glab issue
      create` on GitLab), and its `owner/repo#n` reported. One that cannot be opened (the CLI is
      missing or signed out, the repo refused) falls back: a project item becomes a `logged`
      backlog row; a kit gap stays in `## Next` as ``kit gap, not opened (<reason>): <title>``,
      the one item this triage leaves there, and the next close-out retries it.
      `log: backlog` rows: a `logged` row in `<sdlc>/backlog.md` (Added today, Until `—`).
   3. **Keep**: a session of its own, its charter that one row, started after the landing as
      `/close-out` § 3 says, never left as a proposal card that can expire unseen. It lands itself
      through `/close-out`; nothing waits for it.
   4. **Open** the user turned into another lane or verdict: carried out as that. One the answer
      leaves Open: an `open` row in `<sdlc>/backlog.md` (Added today, Until in 14 days), its Why
      saying what the choice hangs on; `review` asks again.
   5. **Defer**: a `deferred` row in `<sdlc>/backlog.md` (Added today, Until in 14 days).
   6. **Drop**: nothing more.
   7. Every row with a Source, except a kit gap that could not be opened:
      `session-ledger --done <id8> <n>`, so it leaves the inbox.
   8. Every row: one line in this session's record's `## Decisions`:
      `F1 a1b2c3d4 1: do now here`, `F2 a1b2c3d4 2: do now fork — <session title>`,
      `F3 a1b2c3d4 3: log — my-org/my-app#41`, `F4 a1b2c3d4 4: log — backlog`,
      `F5 a1b2c3d4 5: keep — <session title>`, `F6 a1b2c3d4 6: defer`,
      `F7 a1b2c3d4 7: open — <what the choice hangs on>`, `F8 a1b2c3d4 8: drop — <why>`.
5. **Commit** the backlog and the records through `/git commit`, with an old union line deleted
   (§ The file item 5).
6. **In a sub-session with an open parent** (`/close-out` § 2 step 6) the lanes run in its own
   `/close-out`, while it still has the context, with three limits. Do now is `here` only: a row
   too big for that is a Decide row. A `log: backlog` row is not written (the backlog is the
   parent's file): it goes to the record's `## Next` as
   `for the parent: <sdlc>/backlog.md: logged row — <What> — why: <Why>`. And the Decide rows
   are not decided here: each stays in the record's `## Next` with its What and `— why:`, and
   the parent's triage decides it. The rest (`here` rows done, issues opened) is carried out
   as above.

## `pick B3 B7 …`: a new charter

Moves rows out of the backlog into one new session, whose charter they become.

1. Refuse an unknown B-number, and refuse in a sub-session. A due row may be picked. Run
   `worktree-flow process-gate`; on exit 1 start nothing: name its files to the user and say this
   session's process change must land on that checkout first (`/close-out` § 3, Process gate first).
2. `mcp__ccd_session__start_session`, `initiation: "user_asked"` (the user named the rows),
   `context: "fresh"`, `use_worktree: true`. The `prompt` opens with
   `First run: worktree-flow adopt <base> — this worktree's base is <base>.`, then
   `Charter: B3 <What> (why: <Why>; ledger <Source>), B7 …`, then names the files and what done
   looks like, and closes with `When the work is done, run /close-out (/close-siblings first when
   you started sub-sessions).` A charter of more than three rows asks the new session to write it
   as `<sdlc>/<slug>-roadmap.md`, one row per item with its Source.
3. Only once the tool result says the session started: remove the rows from the backlog, write
   `picked B3 B7 (<Sources>) into <session title>` in this session's `## Decisions`, delete an
   old union line (§ The file item 5), and commit through `/git commit`.

## `review`: the due rows, asked again

`expire`, its old name, runs this too. A row past its **Until** is due for a decision, not gone:
nobody picking it in 14 days says nothing about whether it is needed.

1. Every due row (`deferred` and `open`) is a row of one table, the same columns as § triage, its
   B-number as the id and its Source kept. Propose its lane again with what is known now: Do now
   (`pick` it into a session), Log (an issue in the project's tracker, when it has one), or
   Decide: Keep (`pick`), Defer again, Open again, or Drop when the Why no longer holds (done
   elsewhere since, superseded). A `logged` row is never due; it is listed only when the user
   names it.
2. Ask as § triage item 3 does. On the answer: picked rows go as `pick` says, in one session;
   opened issues are named by `owner/repo#n` and their rows removed; Defer and Open get Added
   today and a new Until; Drop removes the row. Nothing is removed without the user's answer
   naming it, or accepting the proposal that named it.
3. Write `reviewed B2 (<Source>): <verdict>` per row in this session's `## Decisions`, delete an
   old union line (§ The file item 5), and commit through `/git commit`.
