---
status: approved
---

# Plan: a UI-heavy intent is accepted after a clickable mock

## Design notes

- Recipe: none matched (this repo has no `paths.recipes`). Glossary: none in this repo; the
  change adds the intent field `mock:` with values `none`, `pending`, `reviewed`, `skipped`,
  defined in the workflow (step 3).
- Owning module: the `sdlc` plugin. Nothing in `core` or `session` changes.
- Constraint 5, checked 2026-12-08 in the desktop app: a local HTML file outside the project
  opens in the browser pane only as a static snapshot, which page tools cannot click. The same
  page served from `127.0.0.1` is clickable (a button's script ran). So the default mock is
  served, not opened as a file: `sdlc-kit serve <dir>` serves one folder on `127.0.0.1` at a
  free port, prints the URL and runs until stopped. Node built-ins only, so it works on Windows
  where Python may be missing; pre-allowed through the stages' `Bash(sdlc-kit:*)`.
- Trust boundary: the server listens on loopback only, answers GET and HEAD, and refuses any
  path that resolves outside the served folder. Finish adds `security-review` for it.
- Smallest solution: one front-matter field, stage text in intent, plan and status, one
  extension-point row, one helper subcommand. No mock builder; that is the extension point's job.
- `sdlc-kit items` prints `mock <value>` beside an item only when the value is not `none`, so
  existing items read as before (constraint 2).

## Files that change

- `plugins/sdlc/scripts/sdlc-kit.mjs` — modified — `listItems` returns the intent's `mock`
  (missing → `none`), `formatItems` prints it when not `none`; new `serve <dir>` subcommand;
  header comment and `USAGE`.
- `tests/sdlc-kit.test.mjs` — modified — `mock` in items; `serve` answers, refuses traversal
  and binds loopback; wording tests for O1–O5.
- `plugins/sdlc/skills/intent/SKILL.md` — modified — Discover decides UI-heavy (O1); a new Mock
  section for rounds, skip and the default page (O2–O4); Finalize offers `Accept` only when
  `mock:` is not `pending`.
- `plugins/sdlc/skills/intent/assets/template.md` — modified — `mock: none` in front matter.
- `plugins/sdlc/skills/plan/SKILL.md` — modified — Start refuses `mock: pending` (O5).
- `plugins/sdlc/skills/status/SKILL.md` — modified — Derive row: accepted intent with
  `mock: pending` → back to `/sdlc:intent`.
- `plugins/sdlc/references/workflow.md` — modified — section 4 bullet defining the mock gate
  and its field; Extension points row `sdlc-ext-mock`.
- `plugins/sdlc/README.md`, `README.uk.md` — modified — intent row, Extension points row,
  `sdlc-kit serve` in the helper paragraph.
- `CHANGELOG.md` — modified — Unreleased line.

Impact check (grep, no CodeGraph index): `rg -n "listItems|formatItems"` → `sdlc-kit.mjs`
`main` (prints the result; unaffected beyond the new field) and `tests/sdlc-kit.test.mjs`
(listed above). The `items --json` shape gains one key; no reader in the repo parses it.

## Order of work

- [x] 1. `sdlc-kit items` reads and prints `mock:` (O5, constraint 2).
  Files: `sdlc-kit.mjs`, `tests/sdlc-kit.test.mjs`. Check: with step 2.
- [x] 2. `sdlc-kit serve <dir>` (O4).
  Files: `sdlc-kit.mjs`, `tests/sdlc-kit.test.mjs`. Check: `node --test tests/sdlc-kit.test.mjs`
  → all pass, including a missing `mock:` read as `none`, a served page fetched, a `../` path
  refused and a missing folder exiting 2.
  Evidence: `node --test tests/sdlc-kit.test.mjs` → 19/19 pass (raw `../`, `..%2f` and an
  outward link answer 403).
- [x] 3. Workflow: section 4 mock-gate bullet and field values; Extension points row (O1–O4).
  Files: `workflow.md`. Check: with step 6.
- [x] 4. Intent skill and template: UI-heavy decision, Mock section, Finalize gate (O1–O4, C1–C5).
  Files: `intent/SKILL.md`, `intent/assets/template.md`. Check: with step 6.
- [x] 5. Plan refuses `mock: pending`; status routes it back to intent (O5).
  Files: `plan/SKILL.md`, `status/SKILL.md`. Check: with step 6.
- [x] 6. Wording tests for O1–O5 and the template field.
  Files: `tests/sdlc-kit.test.mjs`. Check: `node --test tests/sdlc-kit.test.mjs` → all pass.
  Evidence: `node --test tests/sdlc-kit.test.mjs` → 20/20 pass.
- [x] 7. READMEs (English and Ukrainian, one commit) and the CHANGELOG line (constraint 4).
  Files: `README.md`, `README.uk.md`, `CHANGELOG.md`. Check: `npm run check` → green.
  Evidence: `npm run check` → 910 pass, 0 fail, 1 skipped; docs parity 15 pairs; naming guard ok.
- [x] 8. Gate dry run on real input: a two-screen sample mock in the scratch folder, served by
  `sdlc-kit serve`, opened and clicked in the browser pane; then stopped.
  Check: the page's script reacts to a click; the server exits on stop (O4, C5).
  Evidence: `node plugins/sdlc/bin/sdlc-kit serve <scratch>/mock-dry-run` → URL printed; in the
  pane the empty-state toggle, the link to the detail screen and its Save all reacted; stopped.

- [x] 9. Correction (simplifier finding): `serve` resolved a folder's `index.html` after the
  real-path check, so an `index.html` linking out of the folder was served (O4).
  Files: `sdlc-kit.mjs`, `tests/sdlc-kit.test.mjs`. Check: `node --test tests/sdlc-kit.test.mjs`.
  Evidence: new `/linked-index/` case red before the fix (200, expected 403), 20/20 pass after.

- [x] 10. Correction (finish review R1–R4): `serve` answers 500 on a file it cannot read and
  logs later server errors instead of exiting; status routes `mock: pending` back whatever the
  plan's state; only the first `sdlc-ext-mock` skill runs.
  Files: `sdlc-kit.mjs`, `tests/sdlc-kit.test.mjs`, `intent/SKILL.md`, `status/SKILL.md`,
  `workflow.md`, `README.md`, `README.uk.md`. Check: `npm run check`.
  Evidence: mode-000 file case red before the fix (handler threw, test run hung), `npm run
  check` → 910 pass, 0 fail, 1 skipped after.

Commits: steps 1–2, 3–6 and 7–8 are the three work batches; steps 9 and 10 are their own.

## Proof

- `npm run check` → green (naming guard, schema, vendored copies, all tests) — all.
- `node --test tests/sdlc-kit.test.mjs` → `mock` read with `none` default, printed only when not
  `none` — O5, constraint 2.
- Same file → `serve` answers GET on 127.0.0.1, refuses `../`, exits 2 without a folder — O4.
- Same file → wording present: UI-heavy definition (O1), `Accept` only after the click-through
  and rounds rewrite `O`/`C` lines (O2), only the user skips (O3), `sdlc-ext-mock` row, default
  served page, never committed (O4), plan refuses `pending` (O5), template has `mock: none`.
- Step 8 dry run in the desktop app → sample mock clickable in the browser pane — O4, observed
  by the agent.
- `claude plugin validate .` → passes (the missing-`version` warning is expected).

## Deviations

## Review

- Preflight: no `sdlc-ext-preflight` or `sdlc-ext-docs` skill listed; `npm run check` green.
  Recipes and glossary: this repo has neither; no recurring task needs a recipe.
- Simplifier (fresh agent): nothing to simplify; found the outward `index.html` link → step 9.
- Code review (host `code-review`, medium), all fixed in step 10:
  - R1. important: an unreadable file crashed the server.
  - R2. nit: a server error after start-up had no listener.
  - R3. nit: status matched plan rows before a pending mock.
  - R4. nit: several `sdlc-ext-mock` skills would each build a mock.
- Security review (host `security-review`, fresh sub-agent on `dev...HEAD`): no finding at or
  above confidence 8. Traversal (POSIX and win32 forms, encoded, null byte), outward links,
  methods, reachability and XSS checked clean. DNS rebinding (no Host check) rated low,
  confidence 3: only the throwaway mock folder is reachable, at a random port; left as is.
- Verifier pass 1 (full) at b095039: PASS, no defects. Nits fixed, archived under the rerun
  cap: N1 and N2 rewrapped (intent skill Mock step 1, intent O4, which now also names the first
  `sdlc-ext-mock` skill as R4 settled); N3 moved the "first real UI-heavy intent downstream"
  manual check out of Proof into the close-out's follow-ups.
