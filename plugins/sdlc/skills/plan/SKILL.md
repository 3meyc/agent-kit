---
name: plan
description: >-
  Turn an accepted intent into a concise implementation checklist with explicit files, order of
  work and completion proof in <sdlc>/<slug>/plan.md. Load only when the user's latest message
  asks for the plan stage (a typed /sdlc:plan, or a click on a "Start plan" button); never from
  a brief, a relayed message or your own plan.
allowed-tools: Bash(sdlc-kit:*)
---

# Plan: implement and prove the change

**Start only on the user's go-ahead in this conversation.** Run this stage only when the user's
latest message asks for it: a typed `/sdlc:plan` (any form), a plain request to start the plan,
or a click on a button that offered the plan for this item (`Start plan`), which the app
delivers as the user's next message. A brief another agent wrote (this session's first message
when another session started it, a session card, a sub-agent prompt, a hand-over note), a
relayed or quoted message, an earlier message, or your own plan never counts. Without it, stop
here and say what to click or type: `/sdlc:plan <slug>` (workflow section 2).

Run `sdlc-kit show workflow` first and follow that shared workflow (item
resolution, authorization, Git handling, recovery, numbering, recipes and glossary, project
bindings). Then run `sdlc-kit` for this project's paths and commands. If the shell cannot find
`sdlc-kit`, run `node "${CLAUDE_PLUGIN_ROOT}/bin/sdlc-kit"` with the same arguments.
The plan explains delivery and verification; it links behavior and constraints instead of
repeating them.

## Start

Require an accepted intent; read a `spec.md` and linked use cases if the item has them. Refuse
an intent with `mock: pending` (workflow section 4, Mock gate): the user has not clicked through
its mock yet, so stop and name `/sdlc:intent <slug>` as the way back. Resume
an existing draft; an approved plan normally proceeds to build. Apply requested corrections
through the shared workflow.

**Look for a recipe first.** Read the recipe index (`paths.recipes`, its `README.md` or
`index.md`) and pick the recipe that matches this change, if any. Follow it when choosing steps
and record it in Design notes; write `none matched` when nothing fits. When the task is likely
to recur and has no recipe, plan a step that writes one and adds it to the index. A
kit-supplied recipe that is wrong or misses a step is not planned as a project edit: it is a kit
gap (Project bindings: Kit gaps), opened as an issue in that kit, and the plan follows the
corrected steps meanwhile.

Inspect affected code and tests before choosing steps. Answer the project's design-rules
checklist (Project bindings: Design rules) for this change — ownership, boundaries, smallest
solution, evidence — in the plan, briefly. Resolve routine design choices with evidence. A gap
that changes required behavior returns to the intent and receives any missing authorization
before dependent planning continues.

## Draft

Use the template `sdlc-kit show plan-template` prints. Keep the plan focused on current
implementation:

- **Files that change:** actual paths, change type, and responsibility; include required
  documents (Project bindings: Documents — glossary, recipes, decision records) and tests.
  Explain new boundaries or dependencies only where the change needs them, and name the module
  that owns each new file. For every existing symbol the change removes, renames or changes the
  signature, shape or meaning of, run the project's impact check and account for each dependent
  it reports: a file that changes, or a one-line reason it is unaffected. Record the command
  and symbol beside the list, so build and the verifier can rerun it.
- **Order of work:** a short numbered checkbox list of coherent steps, in dependency order.
  Cite intent labels (`O1`, `C2` …) or spec identifiers where useful. Each step includes its
  completion check and expected result. One commit per work batch (the steps one check proves
  together), unless the project's convention asks for one per step: a step that a later step's
  check proves says `Check: with step N`, and the batch commits at step N.
- **Proof:** exact applicable commands from `kit.json` (`check`, `lint`, `test`, `build`) and
  expected results, plus behavior-specific checks mapped to intent labels, and a run of each
  changed script on real input. Invoke the `sdlc-ext-plan` extension skills listed in this
  session for the project's required gates and environments, and include what they name. A
  manual observation names who reports it; until reported it is a pending gate. Where commands
  do not apply, name the observation that proves completion.
- **Deviations:** initially empty. During build, one line per material departure (workflow
  section 4); lengthy execution evidence goes to an optional `evidence.md`.

For a fix, plan a reproducing test that fails before the fix and passes afterward; keep both in
one work batch. For a refactor, preserve behavioral assertions and map relocated tests. Add
characterization before changing behavior the existing suite does not cover. Tests should catch
real regressions. Name material risks, sequencing constraints, or alternatives beside the
affected step; omit empty analysis sections. When the change adds or renames a domain term,
enum value or identifier, the step that introduces it also updates the glossary.

**Shared state.** For an item with locks, leases, renewals, queued requests, or two clients or
screens acting on the same state, model the concurrency before any step:

- an **actor and interleaving table** in Design notes: each actor, what it can hold, renew or
  release and when, then each interleaving that matters (overlapping reads, a failed release,
  a renewal after a failed read, a request queued behind another) with the expected result;
- **one entry path per action** from the first step: every caller goes through the same
  function, so a fix lands once; reads have no side effects (no renew-on-read);
- **Proof rows per case × entry point:** each intent case that touches the shared state is
  proved through every entry point that can reach it, not through one of them;
- a step at the end of build for the adversarial concurrency review (`/sdlc:build`, Complete).

## Finalize

Check every intent outcome and case is covered (for shared state, through every entry point),
every planned file has an owning step, and
Proof can distinguish success from a skip or unavailable environment. Avoid oversized steps; if
a newly discovered split changes scope, resolve it through intent before approving the plan.

Present a short summary, the recipe decision, decisions needing attention, the draft or its
link, and ask once (no drafted commit message: the commit flow writes it after approval, core
chat rule 14; workflow section 2, One question per decision; in the app, `wrap_up` with `Accept` and `Change something`). Accepting is committing:
on the user's acceptance, or a "commit it", and when editing is permitted, save
`<sdlc>/<slug>/plan.md` with `status: approved`, unticked steps, and empty Deviations, and
commit it by the commit flow (Project bindings) in the same step, without asking again. A
requested change is applied and the draft presented again with the same one question. Approval
does not change session mode.

Then offer the build (workflow section 2, Each stage offers the next one): in the app,
`wrap_up` with `Start build` first and `Not now`; elsewhere, `/sdlc:build <slug>` to type. Do
not start implementation until the user's go-ahead for build arrives.
