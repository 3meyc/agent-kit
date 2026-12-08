# Backlog

Deferred follow-ups. Rows enter through `/backlog triage` (or the triage of `/close-out` and
`/close-siblings`) and leave by `/backlog pick` or `/backlog expire`.

| Source | What | Why | Added | Until |
| --- | --- | --- | --- | --- |
| 1b3cc75e 1 | A sub-session's commit of a top-level `<sdlc>/*.md` is refused, not only flagged by `parent-files:` | A child that ignores the line still writes the backlog | 2026-11-27 | 2026-12-11 |
| 1a176242 3 | Run `kit dotfiles apply` on a Windows machine by hand: folder junctions, file copies without Developer Mode, the desktop app's `skills/.trash/` | Only the Windows CI leg covers it; `skills/.trash/` was seen on macOS only | 2026-12-05 | 2026-12-19 |
| e48bd350 F1 | `edit-guard` also refuses edits inside `~/.claude/plugins/cache` and names the kit repo to change instead | An edit there is lost silently on the next plugin update | 2026-12-08 | 2026-12-22 |
