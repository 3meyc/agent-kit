---
id: process-evolution
version: 1.4.1
last_verified: 2026-12-23
---

# How the way of working grew

**English** · [Українська](process-evolution.uk.md)

The stages of how this kit is built (its checks, CI, branches, releases and docs rules) in the order they landed. Each box is one change; its Sources row names the commit. The features built over the same time: [features-evolution.md](features-evolution.md).

```mermaid
flowchart TD
  subgraph s1["Stage 1: one source"]
    skeleton["[tooling] Marketplace skeleton<br/>five plugins, kit.json schema, naming guard in CI"]
    docsParity["[docs] Bilingual docs<br/>a .uk.md mirror per page, parity check"]
    sharedCode["[tooling] Shared code in shared/<br/>vendored into each plugin, CI checks the copies"]
    pilot["[sdlc] Pilot on a real project<br/>first stable"]
    skeleton --> docsParity --> sharedCode --> pilot
  end
  subgraph s2["Stage 2: releases and branches"]
    kitRelease["[git] kit release<br/>one checked step moves stable"]
    gapIssues["[docs] Gaps as kit-gap issues<br/>not numbered lists in project ledgers"]
    kitFleet["[tooling] Weekly fleet check<br/>dropped the same day: checks stay manual"]
    devMain["[git] dev integrates, main releases<br/>kit release fast-forwards main"]
    kitRelease --> gapIssues --> kitFleet --> devMain
  end
  subgraph s3["Stage 3: every OS"]
    lfCi["[tooling] LF checkouts, CI on three OSes<br/>Linux, macOS, Windows non-blocking"]
    prePush["[git] Naming guard before every push<br/>pre-push hook, opt-out for contributors"]
    hooksInstall["[tooling] hooks:install, not prepare<br/>pnpm installs the kit as a git dependency"]
    winBlocking["[tooling] The Windows CI leg blocks a merge<br/>the tests pass on every OS"]
    toolsCi["[tooling] kit tools on clean runners<br/>the npx install from the docs, on three OSes"]
    branchCi["[tooling] CI on session branches<br/>a claude/** push runs Linux and Windows; macOS on dev and main"]
    ownRunner["[tooling] Your machine is the runner for its own OS<br/>macOS by the recorded local check; CI on dev and main only, Linux and Windows"]
    lfCi --> prePush --> hooksInstall --> winBlocking --> toolsCi --> branchCi --> ownRunner
  end
  subgraph s4["Stage 4: docs in step"]
    docsCatchUp["[docs] Docs catch up with each release<br/>diagrams in colour groups with a legend"]
    evoPages["[docs] Evolution pages<br/>process and features, once per release"]
    docsCatchUp --> evoPages
  end
  pilot --> kitRelease
  devMain --> lfCi
  hooksInstall --> docsCatchUp

  classDef agentConfig fill:#a5d8ff,stroke:#1c7ed6,color:#0b3f75
  classDef tooling fill:#dee2e6,stroke:#495057,color:#212529
  classDef ledger fill:#ffec99,stroke:#f08c00,color:#5c3d00
  classDef sdlc fill:#d0bfff,stroke:#7048e8,color:#3b1f9e
  classDef git fill:#96f2d7,stroke:#0ca678,color:#054d3b
  classDef docs fill:#d8f5a2,stroke:#66a80f,color:#3a5f0b
  classDef planned stroke-dasharray:5 5
  class skeleton,sharedCode,kitFleet,lfCi,hooksInstall,winBlocking,toolsCi,branchCi,ownRunner tooling
  class docsParity,gapIssues,docsCatchUp,evoPages docs
  class pilot sdlc
  class kitRelease,devMain,prePush git
```

## Legend

1. **Stages** run top to bottom; boxes inside a stage are in commit order. When each landed is in the **When** column of the Sources table.
2. **Tags and colors**: the `[tag]` that opens a box names the part of the workflow it changed, and its color follows the tag: **agent config** blue (rules, skills, agents, always-on context), **tooling** gray (hooks, MCP, scripts, CI), **ledger** yellow, **sdlc** violet (the work-item loop), **git** teal (branches, worktrees, landing), **docs** green (design rules, decision records, docs review). A dashed box is planned.
3. Box text is the change, not the tool's whole feature list.

## Sources

| Node | When | Source |
| --- | --- | --- |
| Marketplace skeleton | 2026-11-09 | `feat: L1 skeleton — marketplace, plugin manifests, kit.json schema, naming guard (#1)` |
| Bilingual docs | 2026-11-09 | `feat(core): rules hook, agents, check/dev, shell and lint hooks, kit doctor/adopt/inventory, docs parity (#4)` |
| Shared code in shared/ | 11-09 → 12-23 | `feat(integration): shared kit.json reader, schema lintOnEdit/dev/install, session kit-owned, update docs (#7)`; `feat(core): edit-guard refuses edits to kit-owned and generated files`; `refactor(core, sdlc, session): one shared git helper instead of 18 private copies`; `refactor: drop dead exports and the lib copies of plugins without scripts` |
| Pilot on a real project | 11-09 → 11-10 | `feat: pilot fixes for lint rules, check suites, preflight counters and doctor (#8)`; CHANGELOG 2026-11-10, first `stable` |
| kit release | 2026-11-11 | `feat(core): add kit release to cut a stable release in one checked step` |
| Gaps as kit-gap issues | 2026-11-11 | `feat(sdlc,session): track kit gaps as issues in the kit's repo` |
| Weekly fleet check | 2026-11-12 | `feat(core): kit fleet checks a repo list through the GitHub API, weekly`; `revert: drop kit fleet; the repo check stays manual` |
| dev integrates, main releases | 2026-11-12 | `feat(core,session,sdlc): make dev the default integration branch`; `feat(core): kit release fast-forwards main from dev; agent-kit integrates on dev` |
| LF checkouts, CI on three OSes | 11-15 → 12-19 | `chore: check every file out with LF line endings`; `ci: run the checks on Linux, macOS and Windows`; `ci: move actions/checkout and actions/setup-node to v7, built for Node 24` |
| Naming guard before every push | 2026-11-15 | `fix(naming-guard): run before every push, with an opt-out for contributors` |
| hooks:install, not prepare | 2026-11-16 | `fix: install the git hooks with hooks:install, not prepare` |
| Windows CI leg blocks a merge | 2026-11-25 | `fix: pass the tests on Windows and make the Windows CI leg blocking` |
| kit tools on clean runners | 12-08 → 12-23 | `ci: install kit tools through npx on clean Linux, macOS and Windows runners`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` (gitleaks and mergiraf checked too); `fix(repo, core, session): review of the script splits` and `ci: the install run also starts on the kit launcher and the installs clean-up` (every installer file starts it); `ci: the tools workflow watches every file kit tools imports` (a test holds the watch list to the import graph, #131) |
| CI on session branches | 2026-12-22 | `ci: run the workflows on pushes of claude/** session branches too`; `ci: macOS on dev, main and by hand; a newer session-branch push cancels the older run` |
| Your machine is the runner for its own OS | 2026-12-23 | `ci: run on dev and main only, Linux and Windows; kit release waits for green CI`; `feat(core, session): the developer's machine is the runner for its own OS, said and counted` |
| Docs catch up with each release | 2026-11-20 | `docs: catch the human docs up with the nineteenth stable`; `docs: colour every diagram, start the evolution pages, retire the design banner` |
| Evolution pages | 2026-11-20 | `docs: colour every diagram, start the evolution pages, retire the design banner` |
