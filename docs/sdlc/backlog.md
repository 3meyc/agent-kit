# Backlog

Deferred follow-ups. Rows enter through `/backlog triage` (or the triage of `/close-out` and
`/close-siblings`) and leave by `/backlog pick` or `/backlog expire`.

| Source | What | Why | Added | Until |
| --- | --- | --- | --- | --- |
| 1b3cc75e 1 | A sub-session's commit of a top-level `<sdlc>/*.md` is refused, not only flagged by `parent-files:` | A child that ignores the line still writes the backlog | 2026-11-27 | 2026-12-11 |
| 394a0a39 1 | `/close-out` § 2 step 7: a child the user started that has not landed holds the archive too, working or waiting, until the user says otherwise | The rule names only a child still working or landed after the push, so a parent was archived while its started child waited on the user | 2026-12-08 | 2026-12-22 |
| 1a176242 3 | Run `kit dotfiles apply` on a Windows machine by hand: folder junctions, file copies without Developer Mode, the desktop app's `skills/.trash/` | Only the Windows CI leg covers it; `skills/.trash/` was seen on macOS only | 2026-12-05 | 2026-12-19 |
