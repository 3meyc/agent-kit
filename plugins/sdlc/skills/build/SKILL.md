---
name: build
description: >-
  Implement an approved SDLC plan step by step, record verification and deviations, and prepare
  the completed item for independent review. Load only when the user's latest message asks for
  the build stage (a typed /sdlc:build, or a click on a "Start build" button); never from a
  brief, a relayed message or your own plan.
allowed-tools: Bash(sdlc-kit:*)
---

# Build

**Start only on the user's go-ahead in this conversation.** Their latest message asks for this
stage (`/sdlc:build`, a plain request or its button (`Start build`)); a brief, a relayed message or
your own plan never counts (workflow section 2, Stages start on the user's word). Without it,
stop here and say what to click or type: `/sdlc:build <slug>`.

Run `sdlc-kit show workflow` first and follow that shared workflow (item
resolution, ownership, authorization, recipes and glossary, project bindings, existing-format
compatibility). Then run `sdlc-kit` for this project's paths and commands. If the shell cannot find
`sdlc-kit`, run `node "${CLAUDE_PLUGIN_ROOT}/bin/sdlc-kit"` with the same arguments.

## Start or resume

1. Read the committed intent, a spec and linked use cases if present, and the plan. Require
   an approved plan. Resolve recorded blockers against current evidence and authorization.
2. Start at the first unchecked committed implementation step. A working-tree tick is
   unfinished work; preserve its edits and recover the missing check or commit.
3. Read affected code before changing it, and the recipe the plan's Design notes name.
   Establish ownership of existing edits and preserve unrelated work — other sessions may
   share the working tree.

## Implement each step

1. Implement the planned outcome within the project's design rules (Project bindings).
   For a bug, first run a reproducing test and observe its expected failure, and record that red
   run when the test is written (command, revision, the failing line), so finish does not come
   back for it. A test written after the fix, a review fix at finish included, still needs a
   red run on the code before the fix; a test can pass there for the wrong reason (a check made
   before the framework re-rendered), and only the red run shows it. Take it without
   disturbing the checkout or its installs:
   1. In the working copy, only when the fix is committed, the fixed files have no uncommitted
      edits and no side session shares this worktree: put them back as they were in the working
      tree only (`git restore --source=<pre-fix revision> --worktree -- <fixed files>`; a file
      the fix added is moved aside instead), run the test and see it fail, then restore them
      (`git restore --source=HEAD --worktree -- <fixed files>`, the moved file back in its
      place) and see it pass. The index is
      never touched, so a commit cannot pick up the revert.
   2. Otherwise in a throwaway worktree (`git worktree add --detach <scratch> <pre-fix
      revision>`, the new test copied in) with an install of its own that runs no scripts
      (`pnpm install --offline --ignore-scripts`, `npm ci --ignore-scripts`), removed after
      (`git worktree remove <scratch>`). Never a symlinked `node_modules` or other shared
      install state: the checkout's next command may reinstall, lifecycle scripts included.
2. Run the step's check and applicable project checks (`kit.json` `commands`) through core's
   check runner (Project bindings: Checks). Preserve behavioral assertions; explain any
   correction to an incorrect test. Never weaken a test to pass. A test committed red first
   stays as committed for the rest of its step: a correction to it needs a `FORCED` deviation
   naming the test and why, which the verifier checks against git history.
3. Retain concise evidence: one line in the plan per step (command → result). Put longer
   output and red-phase evidence in optional `evidence.md`, linked from the step. Existing
   red-phase evidence in commit bodies remains valid.
4. Keep documents current in the same step: a new or renamed domain term, enum value or
   identifier updates the glossary; a recipe that proved wrong or incomplete is fixed when it
   is the project's own, and opened as an issue in its kit when a kit supplies it (workflow
   section 5; Project bindings: Kit gaps). Build commits without waiting, but an issue is an
   external write: collect the drafts and open them on the user's word at the end of the run.
5. Update a step's checkbox only after its expected result is observed. Build commits once per
   work batch: the run of steps one check proves together, with their code, tests, documents,
   ticks and record updates, by the commit flow (Project bindings) — with the `session` plugin
   its `/git commit`, without it plain git by explicit path. A step that stands alone is a batch
   of one; a project convention that asks for a commit per step still wins. Build commits as
   soon as the batch's check passes, without asking: the user approved the plan and reviews
   the whole item at finish, so the go-ahead for build covers its commits.
   A project that requires approval asks once per commit, never an approval and then a commit
   question.
6. Verify the commit succeeded. Uncommitted ticks never establish completion.

## Changes and blockers

- A changed implementation may preserve scope; changed behavior or acceptance criteria need
  existing or new user authorization. Then rewrite the affected intent line in place and give
  the decision's why its one home (workflow section 4), and record one `IMPROVED` or `FORCED`
  Deviation line naming the label. Update future steps when the implementation changes them.
- Keep completed steps and their evidence historical; append a correction step for completed
  work.
- For a blocker, keep the step unchecked and record `BLOCKED`: reason, impact, and
  what resolves it. Commit only the owned record change when permitted; preserve
  unfinished implementation edits. Continue independent authorized steps where useful.
  Add `resolved: <evidence>` when the cause is cleared.

## Complete

1. When all implementation steps are committed, run the plan's Proof and required
   project checks, the checks through core's check runner. Reuse results only when they cover
   the unchanged revision and scope. Commit any final record updates before delegation.
2. **Shared state** (the plan has an actor and interleaving table): before simplification, give
   a fresh read-only sub-agent the item, base and revision and ask it to break the concurrency
   model: interleavings the table misses, a second entry path, a read with a side effect, a
   failed release or renewal that re-takes state, a case proved through one entry point only.
   It may write scratch tests in a throwaway copy of the revision (a temporary worktree or
   folder), never in the checkout. Each substantiated finding becomes a correction step built
   like any other; record the review and its dispositions in evidence for finish.
3. Request a fresh simplification pass from this plugin's `sdlc:simplifier` agent. Give it the
   item path, repository, base and revision, and tell it to read its contract with
   `sdlc-kit show simplification` and the workflow with `sdlc-kit show workflow`. It may use
   the host `simplify` skill within the contract's limits. Wait for its result. Run
   shared-checkout checks sequentially. Where the agent is unavailable, run the contract and
   the shared workflow in a fresh session by hand.
4. Simplification is optional; report an unavailable or skipped pass. Required Proof and,
   for shared state, the adversarial review remain gates. Summarize changes, checks, and
   remaining issues.
5. When ready, offer the finish (workflow section 2, Each stage offers the next one): in the
   app, `wrap_up` with `Start finish` first and `Not now`; elsewhere, `/sdlc:finish <slug>` to
   type. Do not start it.
