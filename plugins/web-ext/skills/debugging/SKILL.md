---
name: debugging
description: "Debug a Manifest V3 extension at run time: Extension context invalidated, Receiving end does not exist, CSP refusals, a content script cut off after a reload, Vite HMR. Use when a chrome.* call throws or the built extension misbehaves."
---

# Debugging a Manifest V3 extension

The MV3 rules (manifest, permissions, storage, messaging, content-script isolation) are the
`web-ext:manifest-v3` skill; this one diagnoses failures once the extension is loaded. Typed
`chrome.*` patterns (storage, tabs, alarms, runtime, permissions, errors) are in
[references/api-reference.md](references/api-reference.md)
(`${CLAUDE_SKILL_DIR}/references/api-reference.md`).

Find the entry points from the manifest (`background.service_worker`, `content_scripts`,
`action.default_popup`, `options_ui`, `side_panel`) and the build config, not from memory: a
build plugin may generate the final manifest from a `manifest.config.*` file.

## Common runtime errors

| ID | Error | Cause | Fix |
| --- | --- | --- | --- |
| 1 | `chrome.runtime.sendMessage is not a function`, or `chrome.runtime` is `undefined` | The content script lost its extension context after a reload or update | Guard the call; show a "refresh the page" notice |
| 2 | `Extension context invalidated` | The extension was updated or reloaded while the content script ran | Check the context before each `chrome.*` call (`chrome.runtime?.id`); show the notice instead of throwing |
| 3 | `Could not establish connection. Receiving end does not exist` | No listener on the other end: the worker is absent or not registered, the content script is not injected in that tab, or the tab is gone | Check the call is needed, the listener exists where it is sent, and `chrome.runtime.lastError` in callbacks |
| 4 | `Refused to execute inline script` | The extension's CSP | Move the logic into a bundled file; no inline handlers |
| 5 | `tab.url` is `undefined` | No `tabs` permission or host permission for that tab | The manifest, not the code (`web-ext:manifest-v3`, rule 6) |

## Workflow

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Worker: **Inspect views: service worker**. A worker that stopped shows as inactive; an event
   wakes it.
3. Content script: the host page's DevTools console, with the context selector set to the
   extension.
4. The **Errors** button on the extension's card lists unhandled exceptions from every context.
5. Vite with an extension plugin (such as `@crxjs/vite-plugin`): when HMR stops reaching the
   extension, restart the dev server and reload the extension; delete `node_modules/.vite` to
   clear a stale module graph.
6. When the bug is not tied to the browser context, reproduce it first outside the extension, if
   the project can run its UI in a plain dev server.

## Gotchas a rule cannot see

1. **UI injected into a page** belongs in a Shadow DOM root, so the host page's styles do not leak
   in and the extension's do not leak out.
2. **An old content script** loses `chrome.runtime` the moment the extension reloads, while the
   page stays open: guard the calls and prompt for a refresh, never fail silently.
3. **`chrome.*` behind a thin typed module** (storage, messaging, tabs), so UI components never
   call it directly and tests can replace it.
