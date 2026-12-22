---
name: ui
description: "Manifest V3 extensions only: load before editing the UI an extension shows (popup, options page, side panel, UI injected into a page). Instant popup, Shadow DOM for injected UI, icon-only buttons with a translated label and tooltip."
paths:
  - "**/popup/**"
  - "**/popup.*"
  - "**/options/**"
  - "**/options.*"
  - "**/sidepanel/**"
  - "**/side-panel/**"
  - "**/sidepanel.*"
  - "**/content/**/*.svelte"
  - "**/content/**/*.tsx"
  - "**/content/**/*.jsx"
  - "**/content/**/*.vue"
  - "**/contents/**/*.svelte"
  - "**/contents/**/*.tsx"
  - "**/entrypoints/**/*.html"
  - "**/entrypoints/**/*.svelte"
  - "**/entrypoints/**/*.tsx"
  - "**/entrypoints/**/*.vue"
---

# Extension UI

Manifest V3 extensions only: when the repo has no extension manifest, leave these rules aside. The
project's own design rules, icon library and shared components win; the framework's own skills
(such as `svelte:a11y`) still apply.

1. **The popup feels instant.** It opens on every click and closes on blur: render from what is
   already in `chrome.storage`, then refresh. No automated gate measures this, so a visible delay
   is a bug to investigate, not a number to certify.
2. **Injected UI lives in a Shadow DOM root**, mounted by one helper, so the host page's styles and
   the extension's never mix. Do not rely on the host page's fonts, resets or `z-index` order.
3. **A lost extension context** (after a reload or update) shows a short "refresh the page"
   notice in the injected UI instead of a dead control.

## Icon-only buttons

A `<button>` whose only visible content is an icon:

1. **An accessible name** through `aria-label`: the full action, naming the target when it acts on
   one ("Remove Bob from the list", not "Remove").
2. **A tooltip** through `title` when the project shows them: the short form, on the button, not
   the icon.
3. **Both translated** when the extension is localized, from the same message catalog as the rest
   of its text (the extension's `_locales` through `chrome.i18n`, or the app's i18n library);
   never a hard-coded label, and never one of the two without the other.
4. **`type="button"`** unless it submits a form; the icon inside gets `aria-hidden="true"`.
5. **An icon is never the only sign of a state** (on, off, error): pair it with text, a label
   change or an `aria-pressed` / `aria-expanded` value.
