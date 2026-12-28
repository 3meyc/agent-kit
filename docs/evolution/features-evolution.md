---
id: features-evolution
version: 1.17.0
last_verified: 2026-12-28
---

# How the features grew

**English** · [Українська](features-evolution.uk.md)

What the kit's plugins give a project, in the order it landed, grouped by `stable` release. Each box is one feature or one release's worth of them; its Sources row names the CHANGELOG entry. The way of working over the same time: [process-evolution.md](process-evolution.md).

```mermaid
flowchart TD
  subgraph r1["1st stable, 11-10"]
    firstPlugins["[infrastructure] Five plugins from the best project copies<br/>SDLC stages, ledger, worktree flow, always-on rules"]
  end
  subgraph r2["2nd stable, 11-10"]
    sweep["[core] /sweep, worktree-aware linting<br/>a commit message check before each commit"]
  end
  subgraph r3["3rd stable, 11-11"]
    remoteRef["[core] Version check reads the remote ref<br/>no stale current from the cache"]
  end
  subgraph r4["4th stable, 11-11"]
    userScope["[core] Plugins at user scope only<br/>project-scope copies ran old kits"]
  end
  subgraph r5["5th stable, 11-11"]
    ownSource["[core] No false behind report<br/>for a plugin with a source of its own"]
  end
  subgraph r6["6th stable, 11-11"]
    strictDoctor["[core] kit doctor --strict in CI<br/>keeps kit-owned copies out"]
  end
  subgraph r7["7th stable, 11-11"]
    machineDoctor["[core] Doctor checks what the machine runs<br/>record rules in every ledger brief"]
  end
  subgraph r8["8th stable, 11-11"]
    ledgerTitle["[session] A hand-typed ledger title<br/>no longer blocks commits"]
  end
  subgraph r9["9th stable, 11-11"]
    kitReleaseF["[core] kit release<br/>a kit's release in one checked step"]
    evoPagesF["[session] Evolution pages<br/>process and features, one flowchart each"]
    sdlcLessons["[sdlc] Project lessons in the stages<br/>shared state modelled in the plan"]
    kitReleaseF --> evoPagesF --> sdlcLessons
  end
  subgraph r10["10th stable, 11-12"]
    kitDev["[core] kit dev<br/>try a kit change in a project"]
    autoClose["[session] The ledger closes settled Next items"]
    gapIssuesF["[sdlc] Kit gaps become kit-gap issues"]
    kitDev --> autoClose --> gapIssuesF
  end
  subgraph r11["11th stable, 11-12"]
    shortNames["[frameworks] Skill names drop the plugin prefix<br/>/sdlc:plan, svelte:runes"]
    devBranch["[session] dev integrates, main releases"]
    shortNames --> devBranch
  end
  subgraph r12["12th stable, 11-12"]
    changeReview["[core] /change-review and /repo-audit"]
    staleRemote["[session] worktree-flow stale-remote<br/>merged branches leave origin"]
    changeReview --> staleRemote
  end
  subgraph r13["13th stable, 11-13"]
    auditLessons["[core] Audits name an owner<br/>and look for every place with the defect"]
  end
  subgraph r14["14th stable, 11-14"]
    mainOnce["[session] Merged-tree steps run once<br/>in the main session"]
  end
  subgraph r15["15th stable, 11-14"]
    backlog["[session] Charter, triage and /backlog"]
    adoptInstall["[session] worktree adopt reinstalls dependencies"]
    backlog --> adoptInstall
  end
  subgraph r16["16th stable, 11-16"]
    kitTools["[core] kit tools installs rtk, CodeGraph, Fallow<br/>the kit runs their hooks"]
    oneLine["[core] Commands in a row as one line"]
    kitTools --> oneLine
  end
  subgraph r17["17th stable, 11-16"]
    gitDep["[infrastructure] Installs as a git dependency again<br/>hooks:install, not prepare"]
  end
  subgraph r18["18th stable, 11-16"]
    dotfiles["[core] kit dotfiles<br/>your ~/.claude layer on every machine"]
  end
  subgraph r19["19th stable, 11-20"]
    uiFixes["[session] /ui-fixes<br/>one UI polish sub-session per area"]
    chatDiagrams["[core] Mermaid diagrams and text markers in chat"]
    triageOpen["[session] Triage in verdict order, Open verdict"]
    uiFixes --> chatDiagrams --> triageOpen
  end
  subgraph r20["20th stable, 11-20"]
    docsCatch["[infrastructure] Docs catch up with the 19th stable<br/>every diagram in colour groups"]
  end
  subgraph r21["21st stable, 11-23"]
    parityIgnore["[core] Docs parity can leave paths out<br/>a folder of Ukrainian-only pages passes"]
  end
  subgraph r22["22nd stable, 11-30"]
    landingsGit["[session] Landings read from git<br/>the issues a landing fixes are named and closed"]
    knownFacts["[core] Known facts asked at once<br/>no interactive commands from the chat"]
    backlogRows["[session] Removed backlog rows stay removed<br/>a backlog conflict merges by its rows"]
    landingsGit --> knownFacts --> backlogRows
  end
  subgraph r23["23rd stable, 12-07"]
    winTests["[infrastructure] The tests pass on Windows<br/>the Windows CI leg blocks a merge"]
    flowMerge["[session] worktree-flow deps, merge and a careful adopt<br/>merge into a branch no worktree has checked out"]
    ledgerHolds["[session] Ledger records hold up<br/>other repositories, side sessions, Windows paths, waiting turns"]
    discussionStyle["[styles] Discussion output style<br/>a thinking partner, opt-in"]
    leanChat["[core] Leaner chat<br/>one meaning per marker, CodeGraph source only on an exact name"]
    workingTogether["[session] Working together closes the session<br/>first-person lines on the collaboration"]
    verifierPid["[sdlc] The verifier stops only its own process<br/>no commit subject drafted before acceptance"]
    machineSetup["[core] kit tools adds ripgrep, kit dotfiles your own paths<br/>rtk, CodeGraph and Fallow at current pins"]
    rideAlongs["[core] kit release names ride-alongs<br/>open backlog rows in the dry run"]
    smokeDist["[core] kit smoke-dist<br/>one unpacked extension folder for every worktree"]
    winTests --> flowMerge --> ledgerHolds --> discussionStyle --> leanChat
    leanChat --> workingTogether --> verifierPid --> machineSetup --> rideAlongs --> smokeDist
  end
  subgraph r24["24th stable, 12-08"]
    appChat["[core] Chat rules fit the desktop app<br/>a Run button per command, a one-line status"]
    slimRecords["[sdlc] Lighter item records<br/>one home per decision, later verifier passes read the new diff"]
    mockGate["[sdlc] Mock gate for UI-heavy intents<br/>click through a throwaway mock before accepting"]
    appChat --> slimRecords --> mockGate
  end
  subgraph r25["25th and 26th stable, 12-08"]
    editGuard["[core] Kit-owned and generated files are guarded<br/>an edit is refused with where the change goes"]
    processStats["[sdlc] Process numbers per month<br/>sdlc-kit stats; a red-first test stays as committed"]
    yoursToCheck["[session] Checks only you can make leave the inbox<br/>said once as not run; Open is a choice left to you"]
    cleanup["[session] /session:cleanup<br/>finished worktrees and merged branches, kept when in use"]
    editGuard --> processStats --> yoursToCheck --> cleanup
  end
  subgraph r27["27th stable, 12-11"]
    targetGate["[core] Write to the target's gate<br/>code bound for a stricter target meets its limits from the first line"]
    gitlabForge["[session] Landings and the CI wait work on GitLab<br/>one forge module, forge-ci for runs on both forges"]
    fewerStops["[session] Fewer false shared-path stops<br/>a side session and its host, work already landed in the base"]
    parentPages["[session] Commits keep to their owner<br/>a sub-session's backlog edit is refused, a merge keeps its reasons"]
    cacheGuard["[core] edit-guard covers the plugin cache<br/>an edit an update would erase names the repo instead"]
    targetGate --> gitlabForge --> fewerStops --> parentPages --> cacheGuard
  end
  subgraph r29["28th and 29th stable, 12-11 → 12-12"]
    lintFinal["[core] Lint on edit judges the final state<br/>a failure between edits is a note, the end of the turn checks again"]
    worktreesRetire["[session] Worktrees retire cleanly<br/>merged branches go anywhere, a record the base holds is dropped, a reused folder keeps its own"]
    kitLauncher["[core] kit runs in your own terminal<br/>kit tools offers a launcher that follows every update"]
    webExt["[frameworks] web-ext for Manifest V3 extensions<br/>platform rules for an extension in any framework"]
    lintFinal --> worktreesRetire --> kitLauncher --> webExt
  end
  subgraph r30["30th stable, 12-14"]
    newPluginsF["[core] The session start names new kit plugins<br/>once each, with the line that installs them"]
  end
  subgraph r31["31st stable, 12-14"]
    triageLanes["[session] Close-out triage in three lanes<br/>do now, log, decide; kept work starts at once, nothing left in Next"]
    backlogReview["[session] Backlog rows come due, never expire<br/>/backlog review asks again; a logged row has no date"]
    triageLanes --> backlogReview
  end
  subgraph r32["32nd stable, 12-16"]
    worktreeWarn["[core] A worktree session hears it runs the outer checkout's set<br/>the first line names what the branch enables and disables"]
    processGate["[session] No sub-sessions before a process change lands<br/>worktree-flow process-gate names the files"]
    pluginFit["[core] The session start names a stack plugin that does not fit<br/>with the line that switches it off there"]
    worktreeWarn --> processGate --> pluginFit
  end
  subgraph r33["33rd stable, 12-21"]
    checkRunnerF["[core] Checks run in the check runner by default<br/>only a pass/fail line per step and each failure's path:line reach the chat"]
    claimsFollow["[session] Claims and records follow the conversation<br/>a fork keeps its own record, a merged branch frees its claims"]
    guardedGit["[session] /git pushes and makes branches through guarded commands<br/>git-push-session and git-branch-session never force or delete"]
    checkRunnerF --> claimsFollow --> guardedGit
  end
  subgraph r34["34th stable, 12-22"]
    familyBriefs["[session] Sub-sessions know their owner and report back<br/>the brief names the landing, the model and who hears the result"]
    ciProofF["[session] forge-ci proof gives a commit's CI proof in one call<br/>every job that did not succeed with its reason; ciProof checks the gate's passing line"]
    kitWritten["[session] Files the kit writes are no session's work<br/>they no longer hold a landing, and an index conflict is rebuilt"]
    siblingsSafe["[session] Siblings are tried together and kept off shared files<br/>close-siblings integrate, and a guard on the parent's files"]
    familyBriefs --> ciProofF --> kitWritten --> siblingsSafe
  end
  subgraph r35["35th stable, 12-22"]
    buildOwns["[session] A build sub-session owns its item to the end<br/>it lands, pushes, waits for CI and closes its issues on your word"]
    shellAsks["[core] Shell calls that need your yes ask first<br/>a kill by pattern or a force push asks, a commit carrying a secret is refused"]
    toolGaps["[core] Help where the agent's tools fell short<br/>test-summary, an RTK pipe hint, a CodeGraph index offered, gitleaks and mergiraf"]
    lintBuild["[core] Lint waits for what a build generates<br/>CSS-module typings; every rule again at the end on request"]
    cheaperHooks["[core] Hooks cost less per shell call<br/>about half the wait, the checkout read from the file system"]
    buildOwns --> shellAsks --> toolGaps --> lintBuild --> cheaperHooks
  end
  subgraph r36["36th stable, 12-22"]
    neverSilent["[core] A broken kit.json or an unloaded plugin is said<br/>never read as defaults in silence; kit plugin on and off"]
    timedChecks["[core] The check runner times each step<br/>seconds measured, never a guessed ?s"]
    landInstall["[session] Landing and evolution status say more<br/>an install the base checkout needs; the count of lines listed"]
    partnerStyle["[styles] partner beside discussion<br/>the fuller voice is the source, discussion derived from it"]
    nextColumn["[session] Triage has one Next column<br/>Right now, To issue or To backlog, Decision?, Drop"]
    finishSlices["[sdlc] Finish one slice of an item<br/>and a safe red run on the code before a fix"]
    kitUpdate["[core] kit update<br/>every kit plugin from every marketplace in one command"]
    leanRules["[core] Always-on rules down to about 4,000 characters<br/>detail in kit-limits; replies in the user's language; a read-only auditor"]
    narrowTriggers["[frameworks] Skills load on the files they are about<br/>web-ext and svelte triggers narrowed"]
    neverSilent --> timedChecks --> landInstall --> partnerStyle --> nextColumn --> finishSlices --> kitUpdate --> leanRules --> narrowTriggers
  end
  subgraph r37["37th stable, 12-23"]
    osProofF["[core] Every OS proven, and by what, said<br/>kit proof, and kit release waits for green CI and names an unproven OS"]
    landWaits["[session] Landings and CI waits say more<br/>progress while CI runs; a base checkout whose install fell behind"]
    honestNotices["[core] Plugin notices say only what they can see<br/>managed settings and --plugin-dir read; no fix offered when none exists"]
    osProofF --> landWaits --> honestNotices
  end
  subgraph r38["38th stable, 12-23"]
    ledgerRefuses["[session] The ledger secret scan refuses what it cannot read<br/>a record too large, a path not staged, a git list that fails"]
    toolsExports["[core] One import path for the kit tools helpers<br/>tools.mjs re-exports every tools-probe helper, expandHome too"]
    ledgerRefuses --> toolsExports
  end
  subgraph r39["39th stable, 12-28"]
    voiceHolds["[styles] The voice holds through a long session<br/>a report opens with first-person paragraphs, lists after"]
    vitest5Seen["[core] A Vitest 5 run shows its result again<br/>rtk 1.4.0 pinned; test-summary finds Vitest 5's JUnit file"]
    voiceHolds --> vitest5Seen
  end
  r1 --> r2 --> r3 --> r4 --> r5 --> r6 --> r7 --> r8 --> r9 --> r10
  r10 --> r11 --> r12 --> r13 --> r14 --> r15 --> r16 --> r17 --> r18 --> r19 --> r20 --> r21
  r21 --> r22 --> r23 --> r24 --> r25 --> r27 --> r29 --> r30 --> r31 --> r32 --> r33 --> r34 --> r35 --> r36 --> r37 --> r38 --> r39

  classDef core fill:#a5d8ff,stroke:#1c7ed6,color:#0b3f75
  classDef sdlc fill:#d0bfff,stroke:#7048e8,color:#3b1f9e
  classDef session fill:#ffec99,stroke:#f08c00,color:#5c3d00
  classDef frameworks fill:#d8f5a2,stroke:#66a80f,color:#3a5f0b
  classDef infrastructure fill:#dee2e6,stroke:#495057,color:#212529
  classDef styles fill:#fcc2d7,stroke:#d6336c,color:#6b1236
  classDef planned stroke-dasharray:5 5
  class sweep,remoteRef,userScope,ownSource,strictDoctor,machineDoctor,kitReleaseF,kitDev,changeReview,auditLessons,kitTools,oneLine,dotfiles,chatDiagrams,parityIgnore,knownFacts,leanChat,machineSetup,rideAlongs,smokeDist,appChat,editGuard,targetGate,cacheGuard,lintFinal,kitLauncher,newPluginsF,worktreeWarn,pluginFit,checkRunnerF,shellAsks,toolGaps,lintBuild,cheaperHooks,neverSilent,timedChecks,kitUpdate,leanRules,osProofF,honestNotices,toolsExports,vitest5Seen core
  class sdlcLessons,gapIssuesF,verifierPid,slimRecords,mockGate,processStats,finishSlices sdlc
  class ledgerTitle,evoPagesF,autoClose,devBranch,staleRemote,mainOnce,backlog,adoptInstall,triageOpen,uiFixes,landingsGit,backlogRows,flowMerge,ledgerHolds,workingTogether,yoursToCheck,cleanup,gitlabForge,fewerStops,parentPages,worktreesRetire,triageLanes,backlogReview,processGate,claimsFollow,guardedGit,familyBriefs,ciProofF,kitWritten,siblingsSafe,buildOwns,landInstall,nextColumn,landWaits,ledgerRefuses session
  class shortNames,webExt,narrowTriggers frameworks
  class firstPlugins,gitDep,docsCatch,winTests infrastructure
  class discussionStyle,partnerStyle,voiceHolds styles
```

## Legend

1. **Releases** run top to bottom; boxes inside a release are in commit order. When each landed is in the **When** column of the Sources table.
2. **Tags and colors**: the `[tag]` that opens a box names the plugin it changed: **core** blue, **sdlc** violet, **session** yellow, **frameworks** green (`svelte`, `python`, `web-ext`), **styles** pink (output styles), **infrastructure** gray (the marketplace, packaging, docs). A dashed box is planned and turns solid once its work is on the base branch.
3. Box text is what a user gets, not how it was built.

## Sources

| Node | When | Source |
| --- | --- | --- |
| Five plugins | 2026-11-10 | CHANGELOG 2026-11-10, first `stable` |
| /sweep, worktree-aware linting | 2026-11-10 | CHANGELOG 2026-11-10, second `stable` |
| Version check reads the remote ref | 2026-11-11 | CHANGELOG 2026-11-11, third `stable`; CHANGELOG 2026-12-11, twenty-eighth `stable`: `fix(core): the update notice reads a cached stable again before it calls a plugin behind` (#75) |
| Plugins at user scope only | 2026-11-11 | CHANGELOG 2026-11-11, fourth `stable` |
| No false behind report | 2026-11-11 | CHANGELOG 2026-11-11, fifth `stable` |
| kit doctor --strict in CI | 2026-11-11 | CHANGELOG 2026-11-11, sixth `stable` |
| Doctor checks what the machine runs | 2026-11-11 | CHANGELOG 2026-11-11, seventh `stable` |
| Hand-typed ledger title | 2026-11-11 | CHANGELOG 2026-11-11, eighth `stable` |
| kit release | 2026-11-11 | CHANGELOG 2026-11-11, ninth `stable` |
| Evolution pages | 2026-11-11 | CHANGELOG 2026-11-11, ninth `stable` |
| Project lessons in the stages | 2026-11-11 | CHANGELOG 2026-11-11, ninth `stable` |
| kit dev | 2026-11-12 | CHANGELOG 2026-11-12, tenth `stable` |
| Ledger closes settled Next items | 2026-11-12 | CHANGELOG 2026-11-12, tenth `stable` |
| Kit gaps become kit-gap issues | 2026-11-12 | CHANGELOG 2026-11-12, tenth `stable` |
| Skill names drop the plugin prefix | 2026-11-12 | CHANGELOG 2026-11-12, eleventh `stable` |
| dev integrates, main releases | 2026-11-12 | CHANGELOG 2026-11-12, eleventh `stable` |
| /change-review and /repo-audit | 2026-11-12 | CHANGELOG 2026-11-12, twelfth `stable` |
| worktree-flow stale-remote | 2026-11-12 | CHANGELOG 2026-11-12, twelfth `stable` |
| Audits name an owner | 2026-11-13 | CHANGELOG 2026-11-13, thirteenth `stable` |
| Merged-tree steps run once | 2026-11-14 | CHANGELOG 2026-11-14, fourteenth `stable` |
| Charter, triage and /backlog | 2026-11-14 | CHANGELOG 2026-11-14, fifteenth `stable` |
| worktree adopt reinstalls dependencies | 2026-11-14 | CHANGELOG 2026-11-14, fifteenth `stable` |
| kit tools | 2026-11-16 | CHANGELOG 2026-11-16, sixteenth `stable` |
| Commands in a row as one line | 2026-11-16 | CHANGELOG 2026-11-16, sixteenth `stable` |
| Installs as a git dependency again | 2026-11-16 | CHANGELOG 2026-11-16, seventeenth `stable` |
| kit dotfiles | 2026-11-16 | CHANGELOG 2026-11-16, eighteenth `stable` |
| /ui-fixes | 2026-11-18 | CHANGELOG 2026-11-20, nineteenth `stable` |
| Mermaid diagrams and text markers | 2026-11-19 | CHANGELOG 2026-11-20, nineteenth `stable` |
| Triage in verdict order, Open | 2026-11-19 | CHANGELOG 2026-11-20, nineteenth `stable` |
| Docs catch up with the 19th stable | 2026-11-20 | CHANGELOG 2026-11-20, twentieth `stable` |
| Docs parity can leave paths out | 2026-11-23 | CHANGELOG 2026-11-23, twenty-first `stable` |
| Landings read from git | 11-25 → 12-01 | CHANGELOG 2026-11-30, twenty-second `stable`; `fix(session): a close comment names only the commits that close the issue` |
| Known facts asked at once | 2026-11-26 | CHANGELOG 2026-11-30, twenty-second `stable` |
| Removed backlog rows stay removed | 2026-11-27 | CHANGELOG 2026-11-30, twenty-second `stable` |
| The tests pass on Windows | 2026-11-25 | CHANGELOG 2026-12-07, twenty-third `stable` |
| worktree-flow deps, merge and a careful adopt | 12-01 → 12-07 | CHANGELOG 2026-12-07, twenty-third `stable` |
| Ledger records hold up | 12-01 → 12-07 | CHANGELOG 2026-12-07, twenty-third `stable` |
| Discussion output style | 2026-12-01 | CHANGELOG 2026-12-07, twenty-third `stable` |
| Leaner chat | 12-01 → 12-08 | CHANGELOG 2026-12-07, twenty-third `stable`; `fix(core): codegraph-prompt cuts host-injected blocks before CodeGraph sees the prompt` |
| Working together closes the session | 12-01 → 12-05 | CHANGELOG 2026-12-07, twenty-third `stable`; CHANGELOG 2026-12-22, thirty-fourth `stable`: `fix(session): Working together holds any reasonable number of items, or none` (#95) |
| The verifier stops only its own process | 2026-12-05 | CHANGELOG 2026-12-07, twenty-third `stable` |
| kit tools adds ripgrep, kit dotfiles your own paths | 12-05 → 12-08 | CHANGELOG 2026-12-07, twenty-third `stable`; CHANGELOG 2026-12-08, twenty-fourth `stable` (Homebrew copies); `ci: install kit tools through npx on clean Linux, macOS and Windows runners`; CHANGELOG 2026-12-21, thirty-third `stable`: `fix(core): kit tools retries a release download once and names the cause` |
| kit release names ride-alongs | 2026-12-07 | CHANGELOG 2026-12-07, twenty-third `stable` |
| kit smoke-dist | 2026-12-07 | CHANGELOG 2026-12-07, twenty-third `stable` |
| Chat rules fit the desktop app | 2026-12-08 | CHANGELOG 2026-12-08, twenty-fourth `stable` |
| Lighter item records | 2026-12-08 | CHANGELOG 2026-12-08, twenty-fourth `stable`; `feat(core): kit adopt allows the commit flow's commands so build commits never prompt`; `fix(core): kit adopt gives allow rules for base plugins the settings already enable` |
| Mock gate for UI-heavy intents | 2026-12-08 | CHANGELOG 2026-12-08, twenty-fourth `stable` |
| Kit-owned and generated files are guarded | 2026-12-08 | CHANGELOG 2026-12-08, twenty-fifth `stable`; `feat(core): edit-guard refuses edits to kit-owned and generated files` |
| Process numbers per month | 2026-12-08 | CHANGELOG 2026-12-08, twenty-fifth `stable`; `feat(sdlc): sdlc-kit stats reports process numbers per month`; `feat(sdlc): verifier holds a red-first test unchanged within its step` |
| Checks only you can make leave the inbox | 2026-12-08 | CHANGELOG 2026-12-08, twenty-fifth `stable`; `feat(session): checks only the user can make never become owed work; triage drops Open` |
| /session:cleanup | 2026-12-08 | CHANGELOG 2026-12-08, twenty-fifth `stable`; `feat(session): /session:cleanup removes finished worktrees and merged branches` (moved from a personal kit) |
| Write to the target's gate | 2026-12-11 | CHANGELOG 2026-12-11, twenty-seventh `stable`; `feat(core): add the always-on rule to write to the target's gate` |
| Landings and the CI wait work on GitLab | 2026-12-11 | CHANGELOG 2026-12-11, twenty-seventh `stable`; `feat(session): worktree-flow, ledger auto-close and close-out work on GitLab`; `feat(session): new forge-ci command (runs, wait, failed, newest --contains) for the post-push CI wait on GitHub and GitLab`; CHANGELOG 2026-12-12, twenty-ninth `stable`: `fix(session): forge commands get past a proto shim that cannot resolve gh or glab` (#84) |
| Fewer false shared-path stops | 2026-12-11 | CHANGELOG 2026-12-11, twenty-seventh `stable`; `fix(session): a side session and the parent whose worktree it shares no longer block each other's commits`; `fix(session): the shared-path guard drops claims of sessions whose work landed in the base branch` (#83) |
| Commits keep to their owner | 2026-12-11 | CHANGELOG 2026-12-11, twenty-seventh `stable`; `feat(session): a sub-session's commit of a top-level sdlc page is refused (exit 10), not only flagged`; `feat(session): concluding a merge through /git keeps the caller's body (--body-file)` (#79) |
| edit-guard covers the plugin cache | 2026-12-11 | CHANGELOG 2026-12-11, twenty-seventh `stable`; `feat(core): edit-guard refuses edits inside Claude Code's plugin cache and marketplace clones, naming the plugin's repo` |
| Lint on edit judges the final state | 2026-12-12 | CHANGELOG 2026-12-12, twenty-ninth `stable`; `fix(core): lint-on-edit reports the state between two edits as context, and blocks only on the final state` (#85) |
| Worktrees retire cleanly | 2026-12-12 | CHANGELOG 2026-12-12, twenty-ninth `stable`; `fix(session): cleanup lists only sessions that are not archived, so the listing fits` (#81); `fix(session): cleanup deletes a merged branch when the target is checked out nowhere` (#80); `fix(session): worktree-flow remove retires a worktree whose only change is a ledger record the base holds` (#82); `fix(session): a reused worktree folder on a new branch is not shared with its previous owner` (#74) |
| kit runs in your own terminal | 2026-12-12 | CHANGELOG 2026-12-12, twenty-ninth `stable`; `feat(core): kit tools offers a kit launcher for the user's own terminal` (#76); CHANGELOG 2026-12-14, thirtieth `stable`: the tools note names the launcher, in `feat(core): the session start names new kit plugins and the kit launcher` |
| web-ext for Manifest V3 extensions | 2026-12-12 | CHANGELOG 2026-12-12, twenty-ninth `stable`; `feat(web-ext): a plugin for browser extensions on Manifest V3`; `fix(svelte): the vitest skill keeps to Svelte projects` (#86) |
| The session start names new kit plugins | 2026-12-14 | CHANGELOG 2026-12-14, thirtieth `stable`; `feat(core): the session start names new kit plugins and the kit launcher` |
| Close-out triage in three lanes | 2026-12-14 | CHANGELOG 2026-12-14, thirty-first `stable`; `feat(session): sort the close-out triage into do now, log and decide`; `fix(session): a sub-session started by a close-out pushes and waits for CI itself` |
| Backlog rows come due, never expire | 2026-12-14 | CHANGELOG 2026-12-14, thirty-first `stable`; `feat(session): sort the close-out triage into do now, log and decide` |
| A worktree session hears it runs the outer checkout's set | 2026-12-16 | CHANGELOG 2026-12-16, thirty-second `stable`; `feat(core): name a worktree's settings mismatch in the session start's first line` |
| No sub-sessions before a process change lands | 2026-12-16 | CHANGELOG 2026-12-16, thirty-second `stable`; `feat(session): hold sub-session starts until a process change is on the checkout they read` |
| The session start names a stack plugin that does not fit | 2026-12-16 | CHANGELOG 2026-12-16, thirty-second `stable`; `feat(core): name an enabled stack plugin that does not fit the repo` |
| Checks run in the check runner by default | 12-18 → 12-19 | CHANGELOG 2026-12-21, thirty-third `stable`; `feat(core): run checks in the check-runner agent by default`; `feat(sdlc): run stage checks through core's check runner`; `fix(core): check-runner runs in the folder its caller names`; `fix(core): check-runner waits for each step, and the hook tests ignore the developer's settings`; `fix(session): close-out and close-siblings run merged-tree checks through core's check runner` |
| Claims and records follow the conversation | 12-19 → 12-21 | CHANGELOG 2026-12-21, thirty-third `stable`; `fix(session): forked conversations keep their own claims, and merged branches release theirs`; `fix(session): the record exists before the first commit, and an answered question is no open item`; `fix(session): a branch kept after a squash merge releases its claims` |
| /git pushes and makes branches through guarded commands | 12-19 → 12-21 | CHANGELOG 2026-12-21, thirty-third `stable`; `fix(session): /git pre-approves only exact git push and git pull --ff-only`; `feat(session): git-push-session, a push /git can pre-approve by name`; `feat(core): kit adopt allows git-push-session by its exact name`; `feat(session, core): git-branch-session, branch create and rename /git can pre-approve`; `refactor(core, session): one git-branch-context command with one JSON shape` |
| Sub-sessions know their owner and report back | 2026-12-21 | CHANGELOG 2026-12-22, thirty-fourth `stable`; `feat(session): follow-up sessions start on their own model and effort` (#96); `feat(session): a sub-session's brief names its landing, its owner and what comes back` (#115); `feat(session): sessions message their parent and sub-sessions without asking the user first` |
| forge-ci proof gives a commit's CI proof in one call | 2026-12-21 | CHANGELOG 2026-12-22, thirty-fourth `stable`; `fix(session): forge-ci failed names every job that did not succeed, with the forge's reason` (#113); `feat(session): forge-ci proof gives a pushed commit's CI proof in one call` (#92); `feat(session): forge-ci proof checks the line each kit.json ciProof job prints when its gate passed` |
| Files the kit writes are no session's work | 2026-12-21 | CHANGELOG 2026-12-22, thirty-fourth `stable`; `fix(session): files the kit's hooks write are no session's work, decided in one helper` (#105); `fix(session): regenerate exits 1 when it leaves the index conflicted, and integrate runs no git hook` (#93) |
| Siblings are tried together and kept off shared files | 2026-12-21 | CHANGELOG 2026-12-22, thirty-fourth `stable`; `feat(session): close-siblings integrate runs the checks on sibling branches before any lands` (#91); `feat(session): sub-sessions may not edit or commit the files their siblings build on` (#90) |
| A build sub-session owns its item to the end | 2026-12-22 | CHANGELOG 2026-12-22, thirty-fifth `stable`; `feat(session): a build sub-session owns its item to the end, and its brief asks for a current task list, a real-input proof and CI on its branch` (#123) |
| Shell calls that need your yes ask first | 2026-12-22 | CHANGELOG 2026-12-22, thirty-fifth `stable`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` (#101, #99) |
| Help where the agent's tools fell short | 2026-12-22 | CHANGELOG 2026-12-22, thirty-fifth `stable`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` (#94, #98, #99, #103) |
| Lint waits for what a build generates | 2026-12-22 | CHANGELOG 2026-12-22, thirty-fifth `stable`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` (#97, #85) |
| Hooks cost less per shell call | 2026-12-22 | CHANGELOG 2026-12-22, thirty-fifth `stable`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` |
| A broken kit.json or an unloaded plugin is said | 2026-12-22 | CHANGELOG, thirty-sixth `stable`; `fix(core,session,sdlc): a kit.json that does not parse is never read as defaults in silence` (#119); `feat(core): name a plugin a dependency keeps from loading, and fix plugin notices in one step` (#125, #122) |
| The check runner times each step | 2026-12-22 | CHANGELOG, thirty-sixth `stable`; `feat(core,session): the check runner times each step with kit-step; evolution status counts its lines` (#118, #110) |
| Landing and evolution status say more | 2026-12-22 | CHANGELOG, thirty-sixth `stable`; `feat(session): land names the base checkout's install when a lockfile landed` (#126); `feat(core,session): the check runner times each step with kit-step; evolution status counts its lines` (#117) |
| partner beside discussion | 2026-12-22 | CHANGELOG, thirty-sixth `stable`; `feat: partner style, one Next column for triage, sdlc finish slices, kit update` (#124); `docs(styles): more generic examples for the export plan and the close-out report` |
| Triage has one Next column | 12-22 → 12-23 | CHANGELOG, thirty-sixth `stable`; `feat: partner style, one Next column for triage, sdlc finish slices, kit update` (#124); `docs(session): triage proposes here by context, not size` (triage picks by context, not size) |
| Finish one slice of an item | 12-22 → 12-23 | CHANGELOG, thirty-sixth `stable`; `feat: partner style, one Next column for triage, sdlc finish slices, kit update` (#100, #106); `fix(sdlc, core): finish commits through the commit flow; kit-limits names the RTK and OS-proof limits` (every commit through the commit flow) |
| kit update | 2026-12-22 | CHANGELOG, thirty-sixth `stable`; `feat: partner style, one Next column for triage, sdlc finish slices, kit update` |
| Always-on rules down to about 4,000 characters | 2026-12-22 | CHANGELOG, thirty-sixth `stable`; `feat(core): always-on rules cut to about 4,000 characters, detail in core:kit-limits` (#104) |
| Skills load on the files they are about | 2026-12-22 | CHANGELOG, thirty-sixth `stable`; `feat(core): always-on rules cut to about 4,000 characters, detail in core:kit-limits` |
| Every OS proven, and by what | 2026-12-23 | CHANGELOG, thirty-seventh `stable`; `feat(core, session): the developer's machine is the runner for its own OS, said and counted`; `ci: run on dev and main only, Linux and Windows; kit release waits for green CI`; CHANGELOG, thirty-eighth `stable`: `fix(core): kit proof --run exits on the check it ran` and `fix(session, core): review of the A11 follow-ups` (exit codes and `--all`, #130) |
| Landings and CI waits say more | 2026-12-23 | CHANGELOG, thirty-seventh `stable`; `feat(session): forge-ci proof prints progress while it waits; docs say how macOS is checked`; `feat(session): worktree-flow land names a base checkout whose install was already behind`; `feat(session): land names a stale pnpm or yarn 1 install in the base checkout too` |
| Plugin notices say only what they can see | 2026-12-23 | CHANGELOG, thirty-seventh `stable`; `fix(core): the dependency notice reads managed settings and --plugin-dir, and says what it cannot see`; `fix(core): plugin notices leave the settings file to the fix command, and offer no fix when none exists` |
| The ledger secret scan refuses what it cannot read | 2026-12-23 | CHANGELOG, thirty-eighth `stable`; `fix(session): the ledger secret scan refuses a record too large to read`; `fix(session, core): review of the A11 follow-ups` (#129) |
| One import path for the kit tools helpers | 2026-12-23 | CHANGELOG, thirty-eighth `stable`; `feat(core): tools.mjs re-exports every tools-probe helper` (#128) |
| The voice holds through a long session | 2026-12-28 | CHANGELOG, thirty-ninth `stable`; `fix(styles, session): the voice comes before the lists after long work`; `fix(styles, session): the last report opens with paragraphs too` |
| A Vitest 5 run shows its result again | 2026-12-28 | CHANGELOG, thirty-ninth `stable`; `fix(core): kit tools pins rtk 1.4.0, which reads Vitest 5's report file`; `fix(core): test-summary finds the JUnit file Vitest 5 writes by default`; `docs(core): which Vitest output rtk 1.4.0 still cannot condense` |
