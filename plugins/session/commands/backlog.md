---
description: The project's backlog of deferred follow-ups — show it, triage open ledger items into it (Keep, Open, Defer, Drop), pick rows into a new session's charter, expire old rows. One file, <sdlc>/backlog.md, written by main sessions only
argument-hint: [triage [<word>] | pick B3 B7 … | expire]
allowed-tools: Bash(session-ledger:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs:*), Bash(git status:*), Bash(git log:*)
---

Arguments: $ARGUMENTS

Where things are comes from the project's `kit.json`: `paths.sdlc` (default `docs/sdlc`) and the
ledger (`paths.ledger`, only when `"ledger": true`). Below, `<sdlc>` stands for that path. With the
ledger off there are no records to triage: `triage` says so, the other forms still work.

## The file

`<sdlc>/backlog.md` holds every follow-up a triage deferred, and nothing else. A row enters only
through a triage (below) and leaves only by `pick` or `expire`. It is a top-level `<sdlc>/*.md`
file, so only a main session writes it: a sub-session lists the edit for its parent
(`for the parent: <sdlc>/backlog.md: <row>`) and its commit of the file prints `parent-files:`.

```markdown
# Backlog

Deferred follow-ups. Rows enter through `/backlog triage` (or the triage of `/close-out` and
`/close-siblings`) and leave by `/backlog pick` or `/backlog expire`.

| Source | What | Why | Added | Until |
| --- | --- | --- | --- | --- |
| a1b2c3d4 3 | Merge the two import result tables | Users read two counts for one run | 2026-11-14 | 2026-11-28 |
```

1. **Source** is the row's key: the ledger item it came from, `<id8> <n>`, unique and permanent.
   The B-numbers (B1, B2 …) are the rows' order in the file, shown by `/backlog` and used by `pick`
   and `expire` in the same conversation; they are never written into the file.
2. **Until** is **Added** plus 14 days. A row past it is expired.
3. Two main sessions may change the file at once (two roots closing out). It merges as text, so
   that is a conflict, and `worktree-flow regenerate` settles it by the rows' Source: a row either
   side removed stays removed, a row either side added lands once, a row one side edited keeps
   the edit (edited on both sides, this branch's edit stands); it stages the file. Resolve it by
   hand only when `regenerate` leaves it conflicted and says why: both sides changed the text
   around the table, one side deleted the file, or a side has no table. Removing rows (`pick`,
   `expire`) is for one session at a time, normally the daily one.
4. Never add `merge=union` for the file: a union merge brings removed rows back. Older versions
   of `/backlog` added `<sdlc>/backlog.md merge=union` to `.gitattributes`; `triage`, `pick` and
   `expire` delete that line when they find it (and `.gitattributes` itself when the line was all
   it held), in the commit of their own change. Until then `worktree-flow conflicts` names it,
   and the clone's `.git/info/attributes` (set by the session plugin) keeps the file merging as
   text either way.

## No argument: show

Read-only. Show the rows as a table with their B-numbers, rows past **Until** marked expired, then
one line each: how many rows, how many expired (`/backlog expire`), and the inbox — the SessionStart
brief's count of open `## Next` items, the follow-ups no triage has seen yet (`/backlog triage`).
With no file yet, say so and show only the inbox line.

## `triage [<word>]`: the one triage

`/close-out` § 1 and `/close-siblings` § 1 run this same triage on their follow-ups; run on its
own, it takes the inbox, `session-ledger --owed [<word>]` (the open items, not the auto-closed
ones). A sub-session runs no triage: its follow-ups wait in its record for its parent.

1. **Rows.** Every follow-up becomes a row; leave out a `Resume:` item of a session still running,
   `mark done:` and `for the parent:` items (main-session steps, not work), and kit gaps (they go
   to the kit's issues, `/close-out` § 1). A check only the user can make (a live system behind
   their sign-in, a fetch only their VPN reaches, hand testing in a built app) is never a new row:
   the recap says it once as not run (`/handoff`, `## Next`). One already open in the inbox from
   an earlier record is a row proposed Drop, Why `a check only the user can make; the recap said
   it`, so it leaves the inbox. Columns: **#** (F1, F2 …, stable across replies),
   **What** (the change, one line), **Why** (who or what is hurt if it is left undone, one line;
   from the item's `— why:`, else written here, else `(no reason given)`), **Source**
   (`<id8> <n>`, or `this session`), **Verdict** (proposed, its marker before the word, a text symbol,
   not an emoji: `☑︎ Keep, done here`, `□ Open`, `↓ Defer`, `☒︎ Drop`; the first and the last
   carry U+FE0E so they draw as text). The markers live in the Verdict cell only, never as
   bullets in the text around the table. Rows go in verdict order, Keep and Open first, then
   Defer, then Drop; each keeps the id it was given, so the ids may run out of order.
2. **Proposed verdict.**
   1. **Keep** only when leaving it hurts concretely: a defect a user sees, a release blocker, a
      failing or missing check, or an unfinished item of the current charter.
   2. **Open** when Claude has no verdict: the evidence points both ways, or the choice is the
      user's (taste, priority, a cost only they can weigh). Its Why says what the choice hangs on;
      the user decides.
   3. **Defer** for the rest: polish, wording, refactors, process tweaks.
   4. **Drop** when the Why does not hold up: already done elsewhere, superseded, no reason
      given, or a check only the user can make.
3. **Ask.** Show the table (its columns are the structure; the words in them and around it follow
   the user's output style, core chat rule 13), then end the turn with `mcp__ccd_turn__wrap_up` (elsewhere, one closing
   question); inside `/close-out` or `/close-siblings` it rides on their one question instead. The
   first button accepts the proposed verdicts. The user may answer by ids instead, lists and ranges
   alike (`F1 keep, F5–F7 drop`); a row the answer does not name keeps its proposed verdict.
4. **Carry out**, after the answer:
   1. **Keep**, inside the current charter and small: done in this session (inside
      `/close-siblings`, before its § 3 checks). Any other Keep: a session of its own, its charter
      that one row, proposed as `/close-out` § 3 describes (after the landing, when there is one).
      It lands itself through `/close-out`; nothing waits for it.
   2. **Open** the user turned into Keep, Defer or Drop: carried out as that verdict. One the
      answer leaves Open: nothing; its item stays in `## Next` as it was, and the next triage
      asks again.
   3. **Defer**: a row in `<sdlc>/backlog.md` (Added today, Until in 14 days).
   4. **Drop**: nothing more.
   5. Every row with a Source, except one left Open: `session-ledger --done <id8> <n>`, so it
      leaves the inbox.
   6. Every row: one line in this session's record's `## Decisions`:
      `F3 a1b2c3d4 2: defer`, `F5 a1b2c3d4 4: drop — <why>`, `F1 a1b2c3d4 1: keep — <done here | session title>`,
      `F2 a1b2c3d4 3: open — <what the choice hangs on>`.
5. **Commit** the backlog and the records through `/git commit`, with an old union line deleted
   (§ The file item 4).

## `pick B3 B7 …`: a new charter

Moves rows out of the backlog into one new session, whose charter they become.

1. Refuse an unknown or expired B-number, and refuse in a sub-session.
2. `mcp__ccd_session__start_session`, `initiation: "user_asked"` (the user named the rows),
   `context: "fresh"`, `use_worktree: true`. The `prompt` opens with
   `First run: worktree-flow adopt <base> — this worktree's base is <base>.`, then
   `Charter: B3 <What> (why: <Why>; ledger <Source>), B7 …`, then names the files and what done
   looks like, and closes with `When the work is done, run /close-out (/close-siblings first when
   you started sub-sessions).` A charter of more than three rows asks the new session to write it
   as `<sdlc>/<slug>-roadmap.md`, one row per item with its Source.
3. Only once the tool result says the session started: remove the rows from the backlog, write
   `picked B3 B7 (<Sources>) into <session title>` in this session's `## Decisions`, delete an
   old union line (§ The file item 4), and commit through `/git commit`.

## `expire`

List the rows past **Until** with their B-numbers. On the user's word remove them (git history
keeps them), write `expired <Sources>` in this session's `## Decisions`, delete an old union
line (§ The file item 4), and commit through `/git commit`. An expired row nobody picked was not
needed; it is not moved back to the inbox.
