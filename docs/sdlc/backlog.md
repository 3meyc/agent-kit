# Backlog

Follow-ups nobody is doing yet. Rows enter through `/backlog triage` (or the triage of
`/close-out` and `/close-siblings`) and leave by `/backlog pick` or a Drop the user gives.

| Source | What | Why | Kind | Added | Until |
| --- | --- | --- | --- | --- | --- |
| 1a176242 3 | Run `kit dotfiles apply` on a Windows machine by hand: folder junctions, file copies without Developer Mode, the desktop app's `skills/.trash/` | Only the Windows CI leg covers it; `skills/.trash/` was seen on macOS only | deferred | 2026-12-05 | 2026-12-19 |
| bff9e1d2 R1 | `lint-edited-file` at Stop: a `kit.json` switch to run every rule of every file edited this turn, not only the ones that failed (#85) | A file whose lint passed can break by a later edit elsewhere (type-aware lint), and the end-of-turn run misses it. Build it when a kit-gap issue reports a project check failing on such a file; it costs a slower end of turn | deferred | 2026-12-14 | 2027-01-14 |
