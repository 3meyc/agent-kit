# Desktop-app tools of the session plugin

## Host tools

The desktop-app tools the session plugin's commands call, by the short name the commands use. A
renamed tool is fixed here: the commands and `closing.md` name each tool only by its short name,
and `tests/session.session-ref.test.mjs` fails on a full `mcp__…` name anywhere in the plugin that
this table does not list. A deferred tool is loaded by its full name (`ToolSearch`
`select:<full name>`). Outside the desktop app none of them exists: skip the parts that need
them, and say what is left for the user to do.

| ID | Short name | Full name | Used for | Verified |
| --- | --- | --- | --- | --- |
| 1 | `list_sessions` | `mcp__ccd_session_mgmt__list_sessions` | The sessions this one started (`linked: true`, `include_archived: true`), a session found by branch; the `cleanup` skill | 2026-12-21, tool search |
| 2 | `get_session` | `mcp__ccd_session_mgmt__get_session` | Child or top-level: `"self"` gives `parentSessionId` and `detached`, the parent's `isArchived` | 2026-12-21, tool search |
| 3 | `list_events` | `mcp__ccd_session_mgmt__list_events` | A child's full last report when the app's note was cut | 2026-12-21, tool search |
| 4 | `archive_session` | `mcp__ccd_session_mgmt__archive_session` | Archiving this session (`"self"`) or a merged sub-session | 2026-12-21, tool search |
| 5 | `start_session` | `mcp__ccd_session__start_session` | Follow-up sessions; `model` and `effort` apply only with `context: "fresh"` | 2026-12-21, tool search |
| 6 | `wrap_up` | `mcp__ccd_turn__wrap_up` | The one closing question with its buttons; `session-ledger.mjs` also reads its `recap` from the transcript by this full name | 2026-12-21, loaded in a session |
| 7 | `preview_start` | `mcp__Claude_Browser__preview_start` | `/ui-fixes`: the dev server in the Browser pane | 2026-12-21, loaded in a session |
| 8 | `clean_up_worktrees` | `mcp__ccd_host__clean_up_worktrees` | The `cleanup` skill, on the user's ask only | 2026-12-21, tool search |
| 9 | `sync_with_base_branch` | unverified | Landing, step 1: merging the base into this branch. `worktree-flow land` names it in its message too | Unverified: tool search on 2026-12-21 found no such tool. Use `git merge --no-edit <base>` when it is not in the session's tool list |
