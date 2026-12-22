# sdlc plugin

**English** · [Українська](README.uk.md)

Spec-first work items in five skills (four stages that start on the user's word; the read-only
`/sdlc:status` the agent may run on its own), with two fresh-context agents for the independent
passes. Every work item is a folder
of short documents in the project: what to build and why (intent), how to build and prove it
(plan), and the record of what happened.

```bash
claude plugin install sdlc@agent-kit
```

It needs `core` (installed with it) and uses `session` when that is enabled too.

## The flow

```mermaid
flowchart LR
  I["/sdlc:intent<br/>intent.md accepted"] --> P["/sdlc:plan<br/>plan.md approved"]
  P --> B["/sdlc:build<br/>steps committed"]
  B -. "sdlc:simplifier" .-> B
  B --> F["/sdlc:finish<br/>review, verify, archive"]
  F -. "sdlc:verifier" .-> F
  F -- "FAIL: new step" --> B
  S["/sdlc:status"] -. "reads records" .-> I & P & B & F
  classDef stage fill:#ede9fe,stroke:#7c3aed,stroke-width:2px,color:#111827
  classDef report fill:#ccfbf1,stroke:#0d9488,stroke-width:2px,color:#111827
  class I,P,B,F stage
  class S report
```

- Violet: the four stages, each with its record
- Teal: the status report, which changes nothing

| ID | Skill or agent | Does | Writes |
| --- | --- | --- | --- |
| 1 | `/sdlc:intent` | Clarifies the request, reads the glossary, proposes a scope split (always past five outcomes); for a UI-heavy item, accepts only after the user has clicked through a throwaway mock (`mock:` in the intent) | `<sdlc>/<slug>/intent.md` |
| 2 | `/sdlc:plan` | Looks up a matching recipe, checks impact, orders steps, maps Proof to outcomes; for shared state (locks, renewals, queues) models actors and interleavings | `<sdlc>/<slug>/plan.md` |
| 3 | `/sdlc:build` | Implements step by step, commits once per work batch after its check, keeps glossary and recipes current; for shared state ends with an adversarial concurrency review | code, tests, ticks, one-line Deviations |
| 4 | `/sdlc:finish` | Preflight, recipe and glossary check, independent review, verifier gate (a later pass reads only the diff since the last verdict and still reruns every check; no rerun when only nits remain), archive. `/sdlc:finish <slug> slice <slice>` finishes one slice of an item built over several sessions: only that slice's steps, diff and Proof rows, and no archive until the last slice | `<sdlc>/archive/<date>-<slug>/` |
| 5 | `/sdlc:status` | Reports each item's stage and next command; changes nothing | — |
| 6 | `sdlc:simplifier` agent | Simplifies the finished change without changing behavior | a commit, or nothing |
| 7 | `sdlc:verifier` agent | Checks the item against intent and plan, read-only; from git history, also that a test committed red first was not changed later in its step without a `FORCED` deviation naming it | `PASS`, `FAIL` or `PENDING` |

Intents and plans label items so other documents can cite them: outcomes `O1.`, important cases
`C1.`, open questions `Q1.` (a settled one gains `(resolved <date>)`); constraints and plan steps
use plain numbers.

## Starting a stage and accepting a document

| ID | Rule | How |
| --- | --- | --- |
| 1 | A stage starts only on the user's word | The agent loads a stage skill only when the user's latest message asks for it: a typed command (`/sdlc:plan <slug>`), a plain request, or a click on a button that offered that exact stage. A brief another agent wrote (a session card, a side session's first message, a sub-agent prompt), a relayed message or the agent's own plan never starts one; the session prepares and stops, saying what to click or type. Each stage skill carries this guard in its description and its first lines |
| 2 | Each stage offers the next | In the desktop app the stage ends with the next-step box: the ask "Start the plan for `<slug>`?", buttons `Start plan` (first) and `Not now`. The app delivers a click as the user's next message, carrying the label, so the click is the confirmation. Elsewhere the stage ends with the command to type |
| 3 | Accepting is committing | Intent and plan show the document and ask once: `Accept` or `Change something`. No drafted commit message is shown: the commit flow writes it after acceptance. Acceptance (or "commit it") sets the status and commits by the commit flow in the same step; there is no second question. The question says that accepting commits; the button says `Accept` because the app keeps commit go-ahead buttons for its own commit action, which skips the project's commit flow |
| 4 | Build and finish commit without asking | The go-ahead for the stage covers its batch, fix and archive commits; merging and pushing stay with the close-out's one question |

## What it reads from kit.json

`sdlc-kit` (in `bin/`, on the Bash PATH while the plugin is enabled) prints these values with
their defaults; `sdlc-kit items` lists the work items; `sdlc-kit show <name>` prints the
plugin's workflow, templates and contracts; `sdlc-kit kit-repo <plugin>` names the GitHub repo a
kit gap is opened in (`docs/changing.md`, Reporting a gap); `sdlc-kit serve <dir>` serves a mock
folder on `127.0.0.1`, to loopback names only, until stopped; `sdlc-kit stats` reports process
numbers per month (Process stats, below). A project without `kit.json` gets the defaults.

| ID | Field | Default | Used for |
| --- | --- | --- | --- |
| 1 | `paths.sdlc` | `docs/sdlc` | Work-item folders and their `archive/` |
| 2 | `paths.glossary` | `docs/glossary.md` | Domain terms: intent reads it, build and finish keep it current |
| 3 | `paths.recipes` | `docs/recipes` | Recipe index (`README.md` or `index.md`): plan looks it up, finish checks it |
| 4 | `paths.decisions`, `paths.docs` | `docs/decisions`, `docs` | Design rules and documents a change must keep current |
| 5 | `baseBranch` | a `dev` branch (local or on `origin`), else `origin/HEAD`, else a local `main` or `master` | The item's `base:` and comparison base |
| 6 | `itemPrefix` | none | Ticket ids (`APP-123`): the intent's `ticket:`, the slug and the branch name |
| 7 | `commands.check`, `lint`, `test`, `build` | none (step skipped) | Step checks, Proof and the finish gate |
| 8 | `commands.commit`, `commitAudit` | none | Commit flow when the `session` plugin is not enabled |
| 9 | `ledger` | `false` | Whether follow-ups go to the session record's `## Next` |
| 10 | `stats.productPaths` | `["src/"]` | Folders or files whose commits `sdlc-kit stats` counts as product work |

## Process stats

`sdlc-kit stats [--since <YYYY-MM[-DD]>] [--json]` measures the process, read-only, from git and
`<paths.sdlc>/archive/`. One row per month:

| ID | Column | Counted from |
| --- | --- | --- |
| 1 | Product commits | Non-merge commits that touch a `stats.productPaths` entry |
| 2 | Process commits | The rest of those that are a `chore`, or touch only process paths: `paths.docs`, `decisions`, `recipes`, `evolution`, `ledger`, `sdlc`, and the agent layer (`CLAUDE.md`, `AGENTS.md`, `kit.json`, `.claude/…`) |
| 3 | Other commits | Everything else (tests outside the product paths, build scripts) |
| 4 | Items archived | Archive folders, in the month their name starts with (`YYYY-MM-DD-<slug>`) |
| 5 | Verifier FAIL | Lines in an archived plan or evidence that name a verifier or verification and `FAIL`, one per revision they name |
| 6 | Correction steps | Plan checkboxes that say "correction" or record a verifier FAIL |
| 7 | IMPROVED, FORCED, BLOCKED | Deviation lines of each type |

Columns 5 to 7 count in the item's archive month. Records written by older kit versions use other
wordings, so these are trends, not exact counts; a month with many FORCED deviations or FAIL
verdicts is the one to read.

## With and without the session plugin

The skills check this session's skill list for the `session` plugin; nothing fails when it is
missing.

| ID | Concern | With `session` | Without it |
| --- | --- | --- | --- |
| 1 | Commit | Its `/git commit`: explicit paths from the session record, `commitAudit` | `commands.commit`, else `git add -- <paths>` and `git commit`; then `commitAudit` if set |
| 2 | Close-out | Its `/close-out`: resume, follow-up sessions, landing on one answer | A done / follow-up / not-done resume in chat; merge and push asked separately |
| 3 | Follow-ups | Session record `## Next` when `ledger` is on | The close-out resume |

## Extension points

An overlay kit or the project fills a point by providing a skill whose name starts with
`sdlc-ext-<point>`; the stage invokes every such skill listed in the session, in name order. An
empty point is skipped and reported.

| ID | Point | Stage | Fills in |
| --- | --- | --- | --- |
| 1 | `sdlc-ext-intent` | Intent | Checks against systems outside the repository (an external API's contract, a request to another team's service) |
| 2 | `sdlc-ext-plan` | Plan | Gates and environments Proof must include (an extension build and reload, a manual smoke, an end-to-end suite) |
| 3 | `sdlc-ext-preflight` | Finish | Static analysis against the comparison base, with introduced findings fixed |
| 4 | `sdlc-ext-docs` | Finish | The documentation review against the comparison base; without one, `commands.check` |
| 5 | `sdlc-ext-mock` | Intent | The clickable mock of a UI-heavy item's screens, built by the first such skill in name order only (a route in the project's UI harness, a component story); without one, a static page served by `sdlc-kit serve` |

A skill whose description says `Main session only.` (a wide audit, a docs review) is skipped in a
sub-session, which records it as `deferred to the parent: <skill>`; the parent's `/close-siblings`
runs it once on the merged tree. A sub-session also runs `check`, `lint` and the tests that cover
its changes rather than the whole suite and build, and leaves shared files and other sessions'
ledger records to the parent (the workflow's Project bindings, Sub-session).

## Files

| ID | Path | Holds |
| --- | --- | --- |
| 1 | `skills/{intent,plan,build,finish,status}/SKILL.md` | The five stages; each pre-allows `Bash(sdlc-kit:*)` |
| 2 | `skills/intent/assets/template.md`, `skills/plan/assets/template.md` | Intent and plan templates |
| 3 | `references/workflow.md` | Shared rules: item and Git state, numbering, recipes and glossary, project bindings |
| 4 | `references/simplification.md`, `references/verification.md` | The agents' contracts |
| 5 | `agents/` | `sdlc:simplifier`, `sdlc:verifier` |
| 6 | `bin/sdlc-kit`, `scripts/sdlc-kit.mjs` | The helper; Node built-ins only |
