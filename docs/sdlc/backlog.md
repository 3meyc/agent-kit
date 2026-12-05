# Backlog

Deferred follow-ups. Rows enter through `/backlog triage` (or the triage of `/close-out` and
`/close-siblings`) and leave by `/backlog pick` or `/backlog expire`.

| Source | What | Why | Added | Until |
| --- | --- | --- | --- | --- |
| 1b3cc75e 1 | A sub-session's commit of a top-level `<sdlc>/*.md` is refused, not only flagged by `parent-files:` | A child that ignores the line still writes the backlog | 2026-11-27 | 2026-12-11 |
| 1b3cc75e 2 | `worktree-flow issues` lists only the commits that close an issue under "closes", and its close comment names those | The printed close command reads as if every mentioning commit fixed the issue | 2026-11-27 | 2026-12-11 |
| 1b3cc75e 5 | Add the install line `claude plugin validate` asks for to the core and session READMEs | The validator warns on every run | 2026-11-27 | 2026-12-11 |
| 1a176242 3 | Run `kit dotfiles apply` on a Windows machine by hand: folder junctions, file copies without Developer Mode, the desktop app's `skills/.trash/` | Only the Windows CI leg covers it; `skills/.trash/` was seen on macOS only | 2026-12-05 | 2026-12-19 |
