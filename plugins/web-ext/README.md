# web-ext

**English** · [Українська](README.uk.md)

Conventions for browser extensions on Chrome Manifest V3, whatever the UI framework and build:
the platform rules, runtime debugging, and the UI an extension shows. Each convention is a skill;
two load by `paths:` when the session touches a matching file, and `web-ext:debugging` loads by
its symptoms. Nothing project-specific lives here: an extension's entry points, product decisions
and design language stay in the project or its overlay. Needs `core`.

## Install

With the `agent-kit` marketplace added (see the [root README](../../README.md)):

```bash
claude plugin install web-ext@agent-kit
```

A Svelte extension also enables `svelte` for runes, accessibility, Vitest and Tailwind.

## Skills

| ID | Skill | Loads for | Covers |
| --- | --- | --- | --- |
| 1 | `web-ext:manifest-v3` | `**/manifest.json`, `**/manifest.config.ts`, `**/manifest.config.js`, `**/background/**`, `**/background.ts`, `**/background.js`, `**/service-worker.ts`, `**/service-worker.js`, `**/content/**`, `**/content-scripts/**`, `**/contents/**`, `**/content.ts`, `**/content.tsx`, `**/content.js`, `**/contentScript.ts`, `**/messaging/**`, `**/entrypoints/**`, `**/public/**/*.js`, in a repo with an MV3 manifest | Service worker that may stop at any time, no remote or generated code, least privilege and optional permissions, `chrome.storage`, typed and validated messages, silent manifest gaps, content scripts as guests, bundle weight |
| 2 | `web-ext:debugging` | A runtime failure: `Extension context invalidated`, `Receiving end does not exist`, a CSP refusal, a content script cut off after a reload, Vite HMR (no `paths:`) | Common errors with cause and fix, where to inspect each context, HMR resets, Shadow DOM, guarding an old content script, `chrome.*` behind a typed module; typed `chrome.*` patterns in `references/api-reference.md` |
| 3 | `web-ext:ui` | `**/popup/**`, `**/popup.*`, `**/options/**`, `**/options.*`, `**/sidepanel/**`, `**/side-panel/**`, `**/sidepanel.*`, `**/content/**/*.svelte`, `**/content/**/*.tsx`, `**/content/**/*.jsx`, `**/content/**/*.vue`, `**/contents/**/*.svelte`, `**/contents/**/*.tsx`, `**/entrypoints/**/*.html`, `**/entrypoints/**/*.svelte`, `**/entrypoints/**/*.tsx`, `**/entrypoints/**/*.vue`, in a repo with an MV3 manifest | An instant popup, injected UI in a Shadow DOM root, a refresh notice after a lost context, icon-only buttons with a translated label and tooltip |

A skill's description is listed in every session and its body loads only when the model calls it
(see [spikes](../../docs/spikes.md), S2 and side finding 2). A user-scope install enables the
plugin in every repo, and `paths:` such as `**/src/**/*.ts` match any TypeScript project, so each
path-scoped skill names Manifest V3 extensions in its description and its first line, and sets
its rules aside elsewhere. The skills fill what the project leaves open: the project's own rules
and the surrounding code win where they differ.

## What stays in the project

1. The map of entry points and folders (worker, content scripts, mount helpers, typed wrappers).
2. Product decisions: a broad host permission kept on purpose, a content-script-only design.
3. The host pages a content script runs on, and how to reproduce a bug without them (mocks, a
   plain dev-server mode).
4. The icon library, design tokens and the message-key naming of its translations.
5. Build-tool specifics, such as a plugin that pins the HMR port.

## kit.json

The skills read no `kit.json` key.

## Retiring project copies

The plugin claims no project file besides its skills ([kit-owned.json](kit-owned.json)): a project
copy of `.claude/skills/manifest-v3`, `debugging` or `ui` is what `kit doctor` and
`/core:kit-adopt` list.
