---
type: feature
status: done
ticket: none
branch: claude/peaceful-mahavira-f27ead
base: dev
created: 2026-12-08
completed: 2026-12-08
---

# Intent: SDLC records cost less, gates stay

## What to implement

An item's records grow faster than its code. In a recent UI-heavy item in a downstream project
(11 outcomes, 17 build steps, four verifier passes) the plan reached about 6,400 words: eight
Deviations each retold a decision that the intent also carried as an amendment and the session
ledger carried a third time; verifier passes 2–4 re-read the whole item to find one defect each;
every step was its own commit with its evidence inline. The defects that mattered were caught by
the independent review and the first verifier pass. This item cuts the bookkeeping (S2–S5 of the
brief) and leaves every gate as it is.

## Expected outcome

- O1. The intent always states the current agreement. A behaviour decision taken after
  acceptance rewrites the affected outcome, case or constraint in place; no "(amended)" or
  "(added <date>)" markers, since git keeps the earlier wording. The decision's why, with the
  options rejected, has one home: the ledger's Decisions where the project keeps a ledger
  (`ledger: true`), named from the intent line by its record id; otherwise one clause beside the
  intent line. The plan and later records point to the label instead of restating either.
- O2. Deviations hold one line per departure: kind (`IMPROVED`, `FORCED`, `BLOCKED`), the
  step, what changed, and the intent label or Design-notes line that holds the decision. A step's
  evidence in the plan is one line (command → result); anything longer goes to `evidence.md`.
- O3. Verifier pass 2 and later are scoped: finish hands the verifier the previous verdict, its
  revision and its findings; the verifier reads the diff since that revision and checks each
  earlier finding's fix, and reruns the project's checks and the plan's Proof commands in full.
  Pass 1 stays a full pass; the rerun cap stays as it is.
- O4. Build commits once per work batch by default: a run of steps that one check proves
  together. A step is ticked only after its check is observed, the tick lands in the batch's
  commit, and a project convention that asks for a commit per step still wins.
- O5. Intent proposes a split when an item would carry more than five outcomes. When a later
  stage would add an outcome to an accepted intent, it offers a follow-up item first and
  amends the intent (O1) only on the user's choice.

## Scope

Proposed split (the brief's S1–S5), in order:

1. **`sdlc-slim-records`** (this item): S2–S5 as O1–O5. Recommended first: it is where the
   tokens went.
2. **`sdlc-ui-mock-gate`**: S1. A UI-heavy intent is accepted only after the user has clicked
   through a throwaway mock; how the mock is built stays project-specific (an extension point or
   the project's harness, a static page by default). Independent of this item but edits the same
   intent skill and workflow, so it starts after this item lands. Its session runs
   `/sdlc:intent sdlc-ui-mock-gate`.

Excluded: any change to the gates (independent review, first verifier pass, the rerun cap,
red-phase evidence for fixes, manual checks pending until reported); the `session` plugin's
ledger format; rewriting archived or in-flight items.

## Constraints

1. The gates named under Scope behave exactly as today.
2. Older items stay valid: amendment markers, long Deviations, per-step commits and inline
   evidence are read as before and never flagged as defects (workflow section 4).
3. The sdlc README changes in English and Ukrainian in one commit; the CHANGELOG gets an
   Unreleased line.
4. Kit text stays project-neutral (repo rule 1).

## Important cases and open questions

- C1. A defect that pass 1 should have caught, in code the fix did not touch, is out of pass 2's
  reading scope. Accepted: the review and pass 1 own the full read; pass 2's full rerun of checks
  and Proof still catches a regression that a check covers.
- C2. A `PENDING` verdict: the next pass covers the diff since that revision plus each gate left
  pending.
- C3. A session ends mid-batch: the ticked but uncommitted steps are unfinished work, recovered as
  build already does.
- C4. A project without a ledger (this repo, `ledger: false`) loses nothing: the why sits in one
  clause beside the intent line (Q1).
- C5. The user asks to change a behaviour mid-build: the intent line is rewritten (O1), the plan
  gets a step, Deviations get one line (O2); nothing is told twice.
- C6. A ledger record named from an intent line is later moved to the ledger's `archive/`: the
  record id still finds it, since archiving keeps file names; a path would not.
- Q1. Where a decision lives (resolved 2026-12-08): what was decided stays in the intent in
  every project, since plan and verifier read it; the why lives in the ledger's Decisions where
  the project keeps a ledger, else in one clause in the intent (O1).
- Q2. O2's one-line evidence rule goes beyond the brief's S2–S5 (resolved 2026-12-08): kept; the
  three verifier-fix steps with their inline evidence were a quarter of that plan (about 1,600
  words), the Deviations another 700.

## References

- Brief: the downstream project's pruning pass, items S1–S5 (2026-12-08).
- `plugins/sdlc/references/workflow.md` (sections 3–4, Project bindings: Commit approval),
  `references/verification.md`, `skills/{intent,plan,build,finish}/SKILL.md`, both templates,
  `agents/verifier.md`, `plugins/sdlc/README.md` and `README.uk.md`.
- Glossary: this repo has none (`paths.glossary` missing); terms are the workflow's own.
