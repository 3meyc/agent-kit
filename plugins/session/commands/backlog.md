---
description: The project's backlog of follow-ups nobody is doing yet — show it, triage open ledger items into one Next column (Right now, To issue or To backlog, Decision?, Drop), pick rows into a new session's charter, review rows past their date. One file, <sdlc>/backlog.md, written by main sessions only
argument-hint: [triage [<word>] | pick B3 B7 … | review]
allowed-tools: Bash(session-ledger:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ledger.mjs:*), Bash(git status:*), Bash(git log:*), Bash(git remote get-url:*), Bash(kit-repo:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/kit-repo.mjs:*), Bash(gh repo view:*), Bash(glab repo view:*), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ref.mjs:*)
---

Arguments: $ARGUMENTS

Where things are comes from the project's `kit.json`: `paths.sdlc` (default `docs/sdlc`) and the
ledger (`paths.ledger`, only when `"ledger": true`). Below, `<sdlc>` stands for that path. With the
ledger off there are no records to triage: `triage` says so, the other forms still work.

The file's format is Backlog file (below).

## No argument: show

Read-only. Show the rows as a table with their B-numbers, rows past **Until** marked due, then
one line each: how many rows by Kind, how many due (`/backlog review`), and the inbox — the
SessionStart brief's count of open `## Next` items, the follow-ups no triage has seen yet
(`/backlog triage`). With no file yet, say so and show only the inbox line.

## `triage [<word>]`: the one triage

Run on its own, Triage (below) takes the inbox, `session-ledger --owed [<word>]` (the open items,
not the auto-closed ones).

## `pick B3 B7 …`: a new charter

Moves rows out of the backlog into one new session, whose charter they become.

1. Refuse an unknown B-number, and refuse in a sub-session. A due row may be picked. Run
   `worktree-flow process-gate` first (Follow-up sessions, item 1).
2. Start it by Follow-up sessions, `context: "fresh"` (the user named the rows), with the model
   and effort item 3 there gives: a build session when its rows are clear, the parent's model
   when one needs `/sdlc:intent` first. The `prompt` opens with that item's model line, then
   `First run: worktree-flow adopt <base> — this worktree's base is <base>.`, then the
   `Lands on <base>, owned by <session>.`, `Back to <session>, not decided here: …` and
   `Report to <session> with a message …` lines of Follow-up sessions item 5 (`owned by you` for a
   build session) and the lines after them there, then
   `Charter: B3 <What> (why: <Why>; ledger <Source>), B7 …`, then names the files and what done
   looks like, and closes with `When the work is done, run /close-out (/close-siblings first when
   you started sub-sessions).` A charter of more than three rows asks the new session to write it
   as `<sdlc>/<slug>-roadmap.md`, one row per item with its Source.
3. Only once the tool result says the session started: remove the rows from the backlog, write
   `picked B3 B7 (<Sources>) into <session title>` in this session's `## Decisions`, delete an
   old union line (Backlog file, item 5), and commit through `/git commit`.

## `review`: the due rows, asked again

`expire`, its old name, runs this too. A row past its **Until** is due for a decision, not gone:
nobody picking it in 14 days says nothing about whether it is needed.

1. Every due row (`deferred` and `open`) is a row of one table, the same columns as Triage, its
   B-number as the id and its Source kept. Propose its Next again with what is known now: Right
   now (`pick` it into a session), To issue (the project's tracker, when it has one), To backlog
   with a new `not before <date>: <reason>`, Decision? with a pick, or Drop when the Why no longer
   holds (done elsewhere since, superseded). A `logged` row is never due; it is listed only when
   the user names it.
2. Ask as Triage's Ask does. On the answer: picked rows go as `pick` says, in one session;
   opened issues are named by `owner/repo#n` and their rows removed; a row kept in the backlog
   gets Added today and a new Until; Drop removes the row. Nothing is removed without the user's
   answer naming it, or accepting the proposal that named it.
3. Write `reviewed B2 (<Source>): <next>` per row in this session's `## Decisions`, delete an
   old union line (Backlog file, item 5), and commit through `/git commit`.

## Shared procedures

The procedures cited above by name, shared with `/close-out` and `/close-siblings`:

!`node ${CLAUDE_PLUGIN_ROOT}/scripts/session-ref.mjs child backlog-file triage sessions tools`
