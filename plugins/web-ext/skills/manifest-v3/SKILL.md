---
name: manifest-v3
description: "Manifest V3 extensions only (manifest.json with manifest_version 3): load before editing the manifest, the service worker, content scripts or messaging. No remote code, permissions, chrome.storage, bundle weight."
paths:
  - "**/manifest.json"
  - "**/manifest.config.ts"
  - "**/manifest.config.js"
  - "**/background/**"
  - "**/background.ts"
  - "**/background.js"
  - "**/service-worker.ts"
  - "**/service-worker.js"
  - "**/content/**"
  - "**/content-scripts/**"
  - "**/contents/**"
  - "**/content.ts"
  - "**/content.tsx"
  - "**/content.js"
  - "**/contentScript.ts"
  - "**/messaging/**"
  - "**/entrypoints/**"
  - "**/public/**/*.js"
---

# Browser extension, Manifest V3

Manifest V3 extensions only: when the repo has no `manifest.json` with `"manifest_version": 3`
(or a manifest config that builds one), leave these rules aside. A web app manifest is not an
extension manifest. The project's own rules and its product decisions win. Runtime failures
(context invalidated, missing receiver, CSP refusals, HMR) are the `web-ext:debugging` skill.

1. **Service worker, not a background page.** It may stop at any time: no long-running timers
   (`chrome.alarms` instead), and no state in module variables; persist it in `chrome.storage`
   and read it in each event. A content-script-only extension has no worker on purpose: never add
   one to make a messaging error go away.
2. **No remote or generated code.** No `eval`, `new Function`, inline scripts or inline event
   handlers, and no remotely hosted code; everything the extension runs ships in the package.
3. **Least privilege.** Only the permissions the code uses; explicit host permissions; optional
   permissions (`chrome.permissions.request`) for features not every user turns on. A broad host
   permission the repo keeps on purpose is a product decision: do not "fix" it.
4. **`chrome.storage`, not `localStorage`.** `localStorage` is absent in the worker and shared
   with the host page in a content script.
5. **Typed messages.** One message type per action, with a typed payload; validate every message
   from outside (another extension, a web page, a content script on an untrusted page) before
   acting on it. An `onMessage` listener that answers asynchronously returns `true`, or the
   channel closes before `sendResponse` runs.
6. **Silent manifest gaps.** `tab.url` and `tab.title` are `undefined` without the `tabs`
   permission (or a matching host permission), and `chrome.action` is `undefined` without an
   `"action"` key. A missing key looks like a code bug; check the manifest first.
7. **Content scripts are guests.** Never trust or pollute the host page, never block its
   rendering, and sanitize anything injected (no unsanitized `innerHTML`). Debounce or throttle
   every DOM, mutation and resize observer.
8. **Bundle weight is expensive.** Every user downloads and parses it: avoid large libraries and
   lazy-load heavy modules.
