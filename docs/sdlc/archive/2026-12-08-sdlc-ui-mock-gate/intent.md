---
type: feature
status: done
ticket: none
branch: claude/xenodochial-mcclintock-43249c
base: dev
mock: none
created: 2026-12-08
completed: 2026-12-08
---

# Intent: a UI-heavy intent is accepted after a clickable mock

## What to implement

Layout and interaction rounds now happen during build, as amendments to an accepted intent. In a
recent UI-heavy item in a downstream project, 5 of 14 build steps were UI review rounds, each
rewriting the accepted intent. Those rounds belong before acceptance, when a change costs a page
edit, not a build step. This item adds a mock gate to the intent stage. Before it asks to accept
a UI-heavy intent, the agent builds a throwaway clickable mock of the screens the item changes,
the user clicks through it, and each round's decisions land in the intent's own lines. How the
mock is built stays project-specific: a plain static page by default, or a project's own skill.
Split out of `sdlc-slim-records` (its Scope, item 2).

## Expected outcome

- O1. Intent's Discover decides whether the item is UI-heavy: it adds a screen, or changes the
  layout or interaction of an existing one. Copy, colour and fixes that keep the layout are not.
  The draft says which, and the user may overrule it either way.
- O2. For a UI-heavy item, intent offers `Accept` only after the user has clicked through a
  mock of every screen the item changes, in the states its Important cases name (empty, error,
  long content, a missing permission), and said it matches. Each round's feedback rewrites the
  affected `O`/`C` lines in the draft and the mock together; no mock notes file.
- O3. Only the user can skip the mock; the agent never skips it on its own. A skip is recorded
  with its reason in one clause.
- O4. The mock is built by the first `sdlc-ext-mock` skill listed in the session, in name order
  (a new extension point, stage Intent; why: one mock per item), else as a static HTML page in
  the session's scratch folder, outside the repository, served on `127.0.0.1` (why: the browser
  pane shows a local file outside the project only as a static snapshot, which cannot be
  clicked). In the desktop app the agent opens the URL in the browser pane; elsewhere it gives
  the URL. The mock is never committed; the intent records the gate as `mock: none` (not
  UI-heavy), `pending` (UI-heavy, not yet clicked through), `reviewed` or `skipped`.
- O5. Plan refuses to start on an intent with `mock: pending` and names the intent stage as the
  way back.

## Scope

Included: the intent skill (Discover, Finalize), the intent template (`mock:` field), the plan
skill's start check, the workflow (section 4 and the Extension points table), the sdlc README in
English and Ukrainian (stage row, Extension points table), a CHANGELOG Unreleased line.

Excluded: a mock builder for any particular stack (that is the extension point's job); UI checks
during build and finish, which stay as they are; changes reopening an accepted intent, handled by
the existing rule (workflow section 4); rewriting archived items.

## Constraints

1. One question per decision stays: mock rounds come before the single `Accept` question;
   accepting still commits.
2. Older items stay valid: an intent without `mock:` is read as `none` and never flagged
   (workflow section 4).
3. Nothing of the mock enters the item's commit; the intent's lines are its only record.
4. The sdlc README changes in English and Ukrainian in one commit; kit text stays
   project-neutral (repo rule 1).
5. App behaviour the gate relies on (the browser pane showing a clickable page) is checked in
   plan or marked unverified (repo rule 6).

## Important cases and open questions

- C1. An item that only renames labels or fixes a misaligned button: not UI-heavy, `mock: none`,
  no mock. The user can still ask for one.
- C2. The user says "skip the mock, I know what I want": `mock: skipped`, one clause with the
  reason, then the usual `Accept` question.
- C3. A mock round changes what a screen does: the affected `O` line is rewritten in the draft
  before acceptance; there is nothing to amend later.
- C4. An `sdlc-ext-mock` skill fails or cannot run: the agent says so and offers the static page;
  acceptance waits for a mock either way.
- C5. A terminal session with no browser pane: the agent prints the page's URL; the gate is the
  user's report that they clicked through, as for any manual check.
- C6. Build later finds a UI change the mock missed: handled as today (the intent line is
  rewritten, the plan gets a step); the gate is not reopened.
- C7. agent-kit itself has no UI: every item here is `mock: none`.
- Q1. Where the gate is recorded (resolved 2026-12-08): a front-matter field `mock:` on every
  intent, so plan (O5) and `/sdlc:status` read it without parsing prose; the cost, one line on
  every intent, is accepted.

## References

- Archived `2026-12-08-sdlc-slim-records` intent, Scope item 2 (this split); its O1 is the rule
  C6 relies on.
- `plugins/sdlc/skills/intent/SKILL.md`, `skills/plan/SKILL.md` (start: "Require an accepted
  intent"), `skills/intent/assets/template.md`, `references/workflow.md` (sections 2 and 4,
  Extension points), `plugins/sdlc/README.md` and `README.uk.md`.
- `session:ui-fixes` and `paths.uiScopes`: a project's harness routes, which an `sdlc-ext-mock`
  skill may reuse.
- Glossary: this repo has none (`paths.glossary` missing); terms are the workflow's own.
