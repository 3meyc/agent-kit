# Changing the kit

**English** · [Українська](changing.uk.md)

You are working in a project and an SDLC skill, a hook or a rule needs to change. This page is
where the change goes, how to try it, and how it reaches every project.

## The one rule

**Never fix a kit file inside a project.** Installed plugins live in Claude Code's plugin cache
and are overwritten on the next update; a copy in the project shadows the kit and starts drift.
The core plugin's `edit-guard` hook refuses an agent's edit to a path a kit owns in the project,
and to a generated file a `kit.json` `regenerate` rule rebuilds.

## Where does the change go?

```mermaid
flowchart TD
  A["Something in the workflow should change"] --> B{"Would every project want it?"}
  B -- yes --> C["agent-kit<br/>edit the plugin"]
  B -- no --> D{"Shared by a group of projects?"}
  D -- yes --> E["that group's overlay kit"]
  D -- no --> F["the project<br/>kit.json option or a local skill"]
  C --> G{"Does it carry project<br/>or company specifics?"}
  G -- yes --> H["keep the generic part here;<br/>specifics go to the overlay or kit.json"]
  G -- no --> I["write it here"]

  classDef start fill:#ffe4e6,stroke:#e11d48,stroke-width:2px,color:#111827
  classDef ask fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#111827
  classDef kit fill:#ede9fe,stroke:#7c3aed,stroke-width:2px,color:#111827
  classDef over fill:#ccfbf1,stroke:#0d9488,stroke-width:2px,color:#111827
  classDef proj fill:#dbeafe,stroke:#2563eb,stroke-width:2px,color:#111827
  class A start
  class B,D,G ask
  class C,H,I kit
  class E over
  class F proj
```

- Rose: the need for a change
- Amber: a question
- Violet: agent-kit
- Teal: an overlay kit
- Blue: the project itself

## The flow

```mermaid
sequenceDiagram
  box rgba(37,99,235,0.15) Project
  participant P as Project session
  end
  box rgba(124,58,237,0.15) agent-kit
  participant K as agent-kit session
  participant M as dev
  participant S as stable
  end
  P->>K: opens a kit-gap issue #n
  P->>K: open a worktree session in agent-kit
  K->>K: edit plugins/<name>
  K->>P: try it: kit dev --run (claude --plugin-dir …)
  K->>M: commit "Fixes #n", merge
  M-->>P: pilot project gets it (latest channel)
  M->>S: release: fast-forward main, move stable
  S-->>P: every project, next session
```

- Blue: the project
- Violet: agent-kit, its session, `dev` and `stable`

1. **Report it.** In the project session, open the gap as an issue in the kit's repo (next
   section) and carry on with the current behaviour. Don't patch locally to unblock yourself.
2. **Open a session in agent-kit** (its own worktree). Edit the plugin under `plugins/<name>/`.
   The kit's repo keeps no `.claude/settings.json`: `kit doctor` reads its
   `.claude-plugin/marketplace.json` and treats that marketplace and its plugins as the repo's
   own, so it asks neither to declare nor to enable them, and does not take the repo's tests for
   tests of kit-owned scripts.
3. **Try it from the project.** Run `kit dev` in the project ([using](using.md) § 7): it prints
   the `claude --plugin-dir …` command that loads every plugin the project enables from your local
   kit checkouts, base kit and overlays alike, with their dependencies, and `--run` starts it.
   Point it at the worktree you edit with `--checkout agent-kit=<path>`. A `--plugin-dir` copy
   replaces the installed plugin of the same name for that session, silently (Claude Code's plugin
   loading reference, Name conflicts), so check in that session that `/core:kit-doctor` lists it
   as loaded with `--plugin-dir`.
4. **Land** on `dev` by merge, not by pull request: merge `dev` into the branch, run the checks,
   then `worktree-flow land` (or `/close-out`) and push `dev`. CI and its naming check run on that
   push and must pass (see below); `kit release` refuses a commit whose CI is not green. The
   machine a developer works on is the runner for its own OS: `kit.json` `osProof` wants Linux,
   macOS and Windows and names Linux and Windows as hosted CI's, and macOS is proven by the
   landing's local check on a Mac, recorded for the commit's tree when it passes on a clean tree
   (`kit proof` shows it). A CI run with no macOS job is complete, not red. A session branch starts
   no CI. `main` moves only at release. The commit
   that fixes a reported gap says `Fixes #n`, and its CHANGELOG line cites `#n`.
5. **Release** with `kit release` (next section): it moves the `## Unreleased` lines of
   [CHANGELOG.md](../CHANGELOG.md) under a dated entry, commits, and moves `stable` to that commit.
6. **Roll back** by moving `stable` back to the previous release.

## Reporting a gap

A gap is anything a kit supplies (a skill, hook, rule, recipe or script) that did not do what a
project needed. The kit's GitHub issues, labelled `kit-gap`, are the one list of them. A numbered
list in a project's ledger records or plans is not: its numbers collide with another project's,
one list gets taken for another, and nothing ties a gap to the commit that fixed it.

| ID | Step | Do |
| --- | --- | --- |
| 1 | Find the repo | `sdlc-kit kit-repo <plugin>` (sdlc) or `kit-repo <plugin>` (session) prints the plugin's marketplace source: the one the project declares in `.claude/settings.json`, else the one this machine registered. `plugin@marketplace` or the path of a kit file in the plugin cache works too |
| 2 | Draft | The `kit-gap` issue template: plugin, file, what happens, what should happen, and the project that found it. Title `<plugin>: <the gap>`. In a public kit, describe the project generically (its stack and set-up), never by name, link or domain detail |
| 3 | Open | Show the draft, then on the user's go-ahead `gh issue create --repo <owner/repo> --label kit-gap --title "<title>" --body-file <draft>`. The reference `owner/repo#n` goes where the gap was found: the plan's Review or Deviations, the ledger record's Decisions. A repo without the label takes the issue without it, and the reply says so |
| 4 | Fall back | `gh` missing or signed out, or the repo out of the account's reach (`gh repo view <owner/repo>` fails): the gap goes to the ledger `## Next` with the drafted title and the reason it was not opened, so a later session opens it |
| 5 | Fix | In the kit's repo, the commit that fixes it says `Fixes #n` (GitHub closes the issue when the commit reaches the default branch), and its CHANGELOG `## Unreleased` line ends with `(#n)` |

`/sdlc:build`, `/sdlc:finish`, `/close-out` and `/handoff` do steps 1–4 for every kit follow-up
they find. An overlay kit keeps the same template and label in its own repo.

## Releasing

`kit release` (core plugin) cuts a release of a kit repo in one checked step. Run it in the kit's
checkout, on `dev` (`baseBranch`), after the work is landed and pulled. It commits the notes on
`dev` and fast-forwards `main` to that commit, so `main` holds only released work:

```bash
kit release --summary "<one line on what this release changes>"
```

Without `--yes` it is a dry run: it runs every check and prints each step it would take. Run it
again with `--yes` and the same arguments to release. Outside Claude Code, where `kit` is not on
the PATH, `agent-kit release …` (the root package) or `node <agent-kit>/plugins/core/src/kit-cli.mjs
release …` runs the same command.

| ID | Step | Refuses when |
| --- | --- | --- |
| 1 | Tree | Not on the branch released from (`dev`); uncommitted or untracked files; `HEAD` ahead of or behind the remote branch; the remote `main` holds a commit `dev` lacks (merge `main` into `dev` and land it first) |
| 2 | Tag on the remote | `stable` already points at `HEAD`, or at a commit outside the branch's history |
| 3 | Notes | `## Unreleased` is missing or empty; a release table has no summary for its new row; the notes files disagree on the release number |
| 4 | Evolution pages (when kept) | Never: it names a page in `paths.evolution` not changed since `stable`, to bring up to date first (`evolution status --since-release`, the `evolution` skill) |
| 4b | Could ride along (dry run, when kept) | Never: it lists the open rows of `<paths.sdlc>/backlog.md` (Source, What, Until, the ones due for `/backlog review` marked), so you can land any of them before `--yes` |
| 5 | Base kit (overlay only) | The base kit's `stable` does not contain `release.base.needs` |
| 5b | CI on the forge | The newest run of a workflow for `HEAD` failed, was cancelled or still runs, or `HEAD` has no run, or the runs cannot be read (`gh`, or `glab` on GitLab): the local check proves this machine's system only, and the forge's run is the proof on the others. With `kit.json` `osProof`, one line per wanted OS says where its proof comes from: hosted CI, a passing local check recorded for this tree (the check runner's `kit-step`, `kit proof --run` or an earlier release run records it), or this machine's own check in step 6; an OS with none refuses (`unproven on <os>`). `--no-ci` releases anyway and the step says it is unproven |
| 6 | Check | No check is set, or it fails. The dry run checks the tree as it is; `--yes` checks the written notes and puts them back on a failure |
| 7 | Commit and push | Commits only the notes as `chore(release): <nth> stable release`, pushes `dev`, then fast-forwards `main` to that commit; neither push is forced |
| 8 | Move the tag | `git tag -fa stable -m "<date>: <nth> release"`, then `git push origin +refs/tags/stable`: the one forced push |
| 9 | Confirm | Reads the remote back: `stable^{}`, `dev` and `main` must all name the release commit |

The release number is the count of existing entries plus one (dated `## YYYY-MM-DD` headings of a
changelog, or the last id of a release table), written as a word (`ninth`); the date is today's.
In a changelog, `--summary` follows the line "`stable` points at the commit that adds this entry."
and may be left out; a release table needs it, and a file with `lang` takes `--summary-<lang>`.

`kit.json` `release` sets the rest; every field is optional:

| ID | Field | Default | Meaning |
| --- | --- | --- | --- |
| 1 | `notes` | `["CHANGELOG.md"]` | Files that record releases, cut in one commit. A string is a changelog; `{ "path", "format": "table", "lang" }` is a release table: the file's last table gets a row like the one before it, with the id counted up, today's date and the summary in the last cell |
| 2 | `check` | `commands.check` | The command that must pass on the written notes |
| 3 | `from`, `branch`, `remote`, `tag` | `baseBranch`, `main`, `origin`, `stable` | The branch released from, the release branch fast-forwarded to it (the same branch when both name one: then nothing is fast-forwarded), the remote, the tag |
| 4 | `base` | none | For an overlay: `{ "repo": "<git URL>", "needs": "ninth" }`. `needs` is a base release number or ordinal word (matched against the base's `chore(release): <nth> stable release` commits) or a commit; raise it when the overlay starts to use something newer |

An overlay that records its releases in a table and its Ukrainian mirror:

```json
{
  "release": {
    "notes": [
      { "path": "docs/evolution.md", "format": "table" },
      { "path": "docs/evolution.uk.md", "format": "table", "lang": "uk" }
    ],
    "base": { "repo": "https://github.com/owner/agent-kit.git", "needs": "ninth" }
  }
}
```

A push that fails leaves the release commit local and the tag unmoved; a tag push that fails
leaves the branch released and says how to move the tag by hand. Rolling back stays a manual tag
move.

## Common cases

| ID | Case | Do |
| --- | --- | --- |
| 1 | A step in `/sdlc:plan` is missing or wrong | Flow above, plugin `sdlc` |
| 2 | Only one project needs a different path or command | Change that project's `kit.json` |
| 3 | A project needs an extra step the others don't | A local skill in the project; propose a `kit.json` option if a second project needs it |
| 4 | Urgent fix during a release | Flow above, then release at once; roll back if it misbehaves |
| 5 | Change found while working on private code | Write the generic part here; names, links and domain detail stay in the private overlay |
| 6 | A new always-on rule | The rules print from their own SessionStart hook within an 8,000-character budget (`tests/session-start-size.test.mjs`); the update and tools notices print from a second hook with a budget of their own, since Claude Code caps each hook's output separately (spikes S10). The rules grew to 6,968 and were cut to about 4,100 (the test prints it; `tests/core.rules.test.mjs` holds them under 4,200), the detail moved to `core:kit-limits`. Make room first (shorter lines with the same meaning); either way, keep the rule to one line that names a skill for the detail, as chat rule 10 names `core:diagrams` and chat rule 7 `core:kit-limits` |
| 7 | A new stack plugin (a framework, a language, a platform) | Give it a `repo-fit.json` at its root: `{ "anyOf": [ … ] }`, each entry a `dependency` (a key of a `package.json`'s dependencies, at the root, in a direct subfolder or under `packages/` or `apps/`), a `file` (a path from the repo root) or an `extension` (a file directly in the root). Core's session start names an enabled plugin whose signs a repo shows none of, with `kit plugin off <id>`, which writes the `"<id>": false` line that switches it off there, to run on the user's yes (core hook `plugin-fit`). A plugin that fits every repo (`core`, `sdlc`, `session`, `styles`) has none. Data only: an overlay's plugin declares its own the same way |

## Recipes and glossary: rules for agents

A recipe is a step-by-step guide for a recurring task; the glossary defines domain terms. Both
live where `kit.json` points (`paths.recipes`, `paths.glossary`). An overlay kit may add shared
ones. Agents follow these rules; the `sdlc` skills apply them during planning and finishing.

1. **Look first.** Before planning, check the project's recipe index for a matching recipe. The
   index lists the project's own recipes and any an overlay kit supplies.
2. **Fix what you followed.** If a recipe was wrong or missed a step, correct it in the same
   change. A recipe that comes from a kit is not edited in the project: open the fix as a
   `kit-gap` issue in that kit (Reporting a gap) and make it there.
3. **Write the missing one.** When a task is likely to recur and has no recipe, add one to the
   project and to its index in the same change.
4. **Promote, don't copy.** When a second project needs the same recipe or term, move it to the
   shared overlay kit and replace the project copies with index links.
5. **Keep terms current.** A new or renamed domain term, enum value or identifier updates the
   glossary in the same change.
6. **Check.** Run the project's documentation check after editing either.

## Keeping this repo neutral

This repo is public. Plugin text, examples, docs, commits and issues carry no names, links or
notes from private projects or employers. Examples use neutral names (`my-app`, `APP-123`).
A naming check in CI (`scripts/naming-guard.mjs`) rejects a change that does.
