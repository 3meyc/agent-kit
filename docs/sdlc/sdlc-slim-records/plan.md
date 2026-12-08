---
status: approved
---

# Plan: SDLC records cost less, gates stay

## Design notes

- Recipe: none matched (this repo has no `paths.recipes`). Not a recurring task, so no new one.
  Glossary: none in this repo; no terms added.
- Owning module: the `sdlc` plugin's text: `references/workflow.md` (the shared rules every stage
  reads), the stage skills, the two templates and the verification contract. No script reads
  ticks per commit or parses Deviations (`plugins/sdlc/bin`, `scripts`, `status` checked), so
  nothing but text changes. The `session` plugin and its ledger format stay untouched (intent
  Scope).
- One rule, one place: each new rule is written once in `workflow.md` and the stage skills
  point to it, except where a stage acts on it (build commits, finish hands the verifier its
  scope, intent proposes the split).
- The ledger pointer is the record id the session plugin already uses (`<id8>`, as in
  `mark done: <id8> <n>`): `(why: ledger <id8>)`. Archived records keep their names (C6).
- Smallest solution: text edits plus text assertions in `tests/sdlc-kit.test.mjs`, the file
  that already pins the workflow's wording. The gates' wording is pinned too, so constraint 1
  is checked, not assumed.
- How we will know it works (not a gate of this item): the next item in a downstream project
  with a ledger shows one-line Deviations, no amendment markers, and a pass 2 that reads only
  the new diff.

## Files that change

- `plugins/sdlc/references/workflow.md` — modified — section 4: the intent states the current
  agreement (no markers), the why's one home, one-line Deviations and evidence, a new outcome
  offered as a follow-up item; Project bindings: Commit approval and Records rows.
- `plugins/sdlc/references/verification.md` — modified — Checks 2: a later pass reads the diff
  since the previous verdict's revision and each earlier finding; checks and Proof still run in
  full (step 6 unchanged).
- `plugins/sdlc/skills/intent/SKILL.md` — modified — Discover: propose a split past five
  outcomes.
- `plugins/sdlc/skills/plan/SKILL.md` — modified — Order of work: one commit per work batch;
  Deviations: one line each.
- `plugins/sdlc/skills/build/SKILL.md` — modified — Implement each step 3 and 5 (one-line
  evidence, commit per batch); Changes and blockers (rewrite the intent line, one-line
  Deviation; the new-outcome rule stays in workflow section 4, which build points to).
- `plugins/sdlc/skills/finish/SKILL.md` — modified — Independent review 3 (one-line Deviation);
  Verification gate 1 (pass 2+ gets the previous verdict, revision and findings).
- `plugins/sdlc/skills/plan/assets/template.md` — modified — Order of work and Deviations
  comments.
- `tests/sdlc-kit.test.mjs` — modified — one test per outcome (O1–O5) plus one that pins the
  gates' wording (constraint 1).
- `plugins/sdlc/README.md`, `plugins/sdlc/README.uk.md` — modified — table rows 3 (build) and
  4 (finish).
- `CHANGELOG.md` — modified — one Unreleased line for `sdlc`.

Impact check: no symbol is removed, renamed or re-signed. Grep of `tests/` for the sentences
being rewritten (`Group commits by project convention`, `commits each step`, `Review the full
item diff`, `Record material departures`) found none asserted; the asserted phrases
(`Accepting is committing`, `One answer accepts and commits`, `defect`/`nit`, the headings)
are kept.

## Order of work

Each step is one work batch and one commit; its check is `npm test` with the step's new tests
seen failing before the text change.

- [x] 1. Records: decisions and Deviations (O1, O2, C4, C5, C6).
      Files: `workflow.md` section 4 and Records row, `plan/SKILL.md` Deviations bullet,
      `build/SKILL.md` evidence and Changes and blockers, `finish/SKILL.md` Independent review 3,
      plan template, tests. Check: `npm test` → the O1 and O2 tests pass.
      Evidence: O1, O2 red before the wording (2 of 2 failed), then `npm test` → 903 pass, 0 fail.
- [x] 2. Scoped verifier reruns (O3, C1, C2).
      Files: `verification.md` Checks 2, `finish/SKILL.md` Verification gate 1, tests. Check:
      `npm test` → the O3 test and the gates test pass.
      Evidence: O3 red before the wording, the gates pin green on both sides; `npm test` → 905 pass, 0 fail.
- [x] 3. Commit per batch and the size trigger (O4, O5, C3).
      Files: `build/SKILL.md` step 5, `plan/SKILL.md` Order of work, `workflow.md` Commit
      approval row and section 4, `intent/SKILL.md` Discover, plan template, tests. Check:
      `npm test` → the O4 and O5 tests pass.
      Evidence: O4, O5 red before the wording, then `npm test` → 907 pass, 0 fail; the template needed nothing past step 1.
- [x] 4. Docs.
      Files: both sdlc READMEs (one commit), `CHANGELOG.md`. Check: `npm run check` → exit 0,
      docs parity and naming guard `ok`.
      Evidence: `npm run check` → 907 pass, 0 fail, docs parity 15 pairs ok, naming guard ok; `claude plugin validate .` → passed with the expected version warnings.

## Proof

- `npm run check` → exit 0: schema, vendored copies, all tests, docs parity, naming guard
  (all outcomes; constraints 3, 4).
- `tests/sdlc-kit.test.mjs`, new tests, each seen failing first:
  - O1: `workflow` says the intent states the current agreement with no amendment markers, and
    names the why's home (`ledger <id8>`, else one clause).
  - O2: `workflow` and the plan template ask one line per Deviation and per step's evidence.
  - O3: `verification` scopes a later pass to the diff since the previous verdict's revision and
    its findings, and still runs checks and Proof in full; `finish` hands over that verdict.
  - O4: `build` commits once per work batch, and a project convention for per-step commits wins.
  - O5: `intent` proposes a split past five outcomes; `workflow` offers a new outcome as a
    follow-up item first.
  - Constraint 1: the gates' wording stays (`At most two verifier passes`, a full first pass,
    red-phase evidence for each fix, an unreported manual check is pending, independent review).
- `claude plugin validate .` → passes; the missing-`version` warning is expected (repo rule 3).
- Constraint 2 (older items valid): `workflow.md` section 4's compatibility bullet names
  amendment markers, long Deviations and per-step commits as valid; covered by the O1 test.

## Deviations

- IMPROVED (finish review) — `plugins/session/commands/close-out.md` follows a one-line
  Deviation's label for its why — Review item 3.4 (O2).

## Review

1. Finish preflight against `dev` (merge base `62b5955`) at `634316c`: no `sdlc-ext-*` skill in
   this project; `npm run check` → 907 pass, 0 fail, docs parity and naming guard ok. Nothing
   introduced to fix. No recipes or glossary here. A grep of the repo's Markdown for per-step
   commit wording finds only the new rules.
2. Simplifier (build, `634316c`): two twice-stated phrases cut in `workflow.md` and
   `build/SKILL.md`, the rest line reflow; checks green.
3. Independent review (fresh read-only sub-agent, `62b5955..634316c`): 6 defects, 4 nits, each
   checked against the text. New assertions in the O1, O3 and O4 tests were seen failing first;
   `npm run check` → 907 pass, 0 fail after.
   1. Fixed (O3): a later pass now re-maps every outcome, case or constraint whose intent line
      its diff changes; untouched code checked against the old line would have slipped by.
   2. Fixed (O3): a previous revision that is not an ancestor (rebase, squash) makes the pass a
      full one; the diff is named as `git diff <previous>..<revision>`.
   3. Fixed (O3): a later pass is one whose item records an earlier verdict, even from an earlier
      finish, and `PENDING`/`FAIL` record verdict, revision and findings in evidence. The rerun
      cap's count is unchanged (constraint 1).
   4. Fixed (O2): `/close-out` quoted a Deviation verbatim as its why; a one-line Deviation now
      sends it to the label's clause or ledger entry.
   5. Fixed (O1): the ledger pointer is written only once that record's Decisions holds the
      entry; a session without a record writes it with `/handoff`, else the one clause.
   6. Fixed (O4): a batch is marked in the plan as `Check: with step N`; without a marker every
      step read as a batch of one.
   7. Disputed (nit, step evidence lacks a revision): the batch's own commit is that revision.
   8. Disputed (nit, follow-up-first covers outcomes only): a new case or constraint refines an
      agreed outcome; the size risk is new outcomes.
   9. Fixed (nit): both README rows say a later pass still reruns every check.
   10. Disputed (nit, phrase tests are coarse): they pin that a rule exists, which is what goes
       missing in a pruning pass; position and formatting are left to review. README parity is
       `kit-docs-parity`'s.
4. Verifier pass 1 (full, `c65487e`): PASS, 0 defects, 4 nits, fixed after the verdict with no
   rule changed: N1 this plan's build line now matches the build skill; N2 intent cases back in
   label order; N3 one `workflow.md` line rewrapped, same words; N4 both READMEs' commit row says
   batch, not step. `npm run check` → 907 pass, 0 fail after.
