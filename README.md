# agent-kit

**English** · [Українська](README.uk.md)

Claude Code plugins for a spec-first development workflow: SDLC work items, a session ledger,
worktree sessions and shared hooks. One source, installed into every project, so an improvement
lands everywhere at once instead of being copied repo by repo.

> **Status: in use.** Released on the `stable` tag since 2026-11-10; each release is in the
> [CHANGELOG](CHANGELOG.md), and how the kit got here in [Evolution](docs/evolution.md).

## How it fits together

```mermaid
flowchart TB
  subgraph base["agent-kit — this repo, public"]
    core
    sdlc
    session
    svelte
    python
    webext["web-ext"]
    styles
  end
  subgraph overlay["Overlay kit — optional, often private"]
    org["org plugin: rules, domain skills,<br/>tools package, CI workflows"]
  end
  subgraph project["Project repo"]
    manifest["kit.json + .claude/settings.json"]
    own["domain skills, ADRs, ledger records"]
  end
  overlay -- depends on --> base
  project -- enables --> base
  project -- enables --> overlay

  classDef kit fill:#ede9fe,stroke:#7c3aed,stroke-width:2px,color:#111827
  classDef over fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#111827
  classDef proj fill:#dbeafe,stroke:#2563eb,stroke-width:2px,color:#111827
  class core,sdlc,session,svelte,python,webext,styles kit
  class org over
  class manifest,own proj
```

- Violet: agent-kit's plugins
- Amber: an overlay kit
- Blue: the project's own files

Three layers, each with one owner:

| ID | Layer | Holds | Changes when |
| --- | --- | --- | --- |
| 1 | **agent-kit** (this repo) | What every project wants: the SDLC flow, the ledger, generic rules and hooks | Any project finds a gap in the shared workflow |
| 2 | **Overlay kit** | What a group of projects shares: house rules, domain skills, CI | That group's conventions change |
| 3 | **Project** | `kit.json` (paths, commands, options) and its own domain knowledge | Only that project is affected |

## Plugins

| ID | Plugin | Gives you | Needs |
| --- | --- | --- | --- |
| 1 | `core` | Chat-output and shell rules (Mermaid diagrams in chat through the `diagrams` skill, text-symbol status markers), check and sweep agents, `/check`, `/sweep`, `/dev`, `/change-review`, `/repo-audit`, edit and shell hooks, `kit doctor`, `/kit-adopt`, `/kit-inventory` | — |
| 2 | `sdlc` | `/sdlc:intent`, `/sdlc:plan`, `/sdlc:build`, `/sdlc:finish`, `/sdlc:status`; simplifier and verifier agents | `core`; uses `session` when enabled |
| 3 | `session` | Session ledger, `/handoff`, `/close-out`, `/close-siblings`, `/backlog`, `/git`, `/ui-fixes`, worktree flow, commit script | `core` |
| 4 | `svelte` | Svelte 5 runes, Vitest and accessibility conventions | `core` |
| 5 | `python` | Python conventions | `core` |
| 6 | `styles` | Opt-in output styles: `styles:discussion`, a thinking partner that takes a side and ends in keep, defer or drop, and `styles:partner`, the same with a personality | — |
| 7 | `web-ext` | Browser extensions on Manifest V3: platform rules, runtime debugging and extension UI | `core` |

## Quick start

```bash
claude plugin marketplace add 3meyc/agent-kit#stable; claude plugin install sdlc@agent-kit
```

Then add a `kit.json` to the project root — see [Using the kit](docs/using.md).

## Docs

| ID | Doc | Read it to |
| --- | --- | --- |
| 1 | [Architecture](docs/architecture.md) | See the layers, plugin dependencies, `kit.json` and release channels |
| 2 | [Using the kit](docs/using.md) | Install, configure a project, take updates |
| 3 | [Changing the kit](docs/changing.md) | Improve a skill or flow while working in a project, test it, release it |
| 4 | [Evolution](docs/evolution.md) | Why the kit exists, milestones, release log |

## License

[MIT](LICENSE)
