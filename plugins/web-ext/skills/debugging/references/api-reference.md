# chrome.* patterns

Patterns for the common Manifest V3 APIs. In product code these calls sit behind a thin typed
module (storage, messaging, tabs), never in UI components. A content-script-only extension runs
none of the `chrome.alarms` or worker-messaging code.

## chrome.storage

### Watching for changes

```typescript
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;

  for (const [key, { oldValue, newValue }] of Object.entries(changes)) {
    console.log(`Storage key "${key}" changed:`, oldValue, "->", newValue);
  }
});
```

### Batch operations

```typescript
async function getMultiple<T extends Record<string, unknown>>(keys: string[]): Promise<Partial<T>> {
  return chrome.storage.local.get(keys) as Promise<Partial<T>>;
}

async function clearAll(): Promise<void> {
  await chrome.storage.local.clear();
}
```

## chrome.tabs and chrome.scripting

### Inject a script programmatically

Needs the `scripting` permission and host access to the tab.

```typescript
async function injectScript(tabId: number, file: string): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [file],
  });
}
```

### Listen for tab updates

`tab.url` is `undefined` without the `tabs` permission or a matching host permission.

```typescript
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url?.startsWith("https://example.com/")) {
    chrome.tabs.sendMessage(tabId, { type: "PAGE_READY" });
  }
});
```

## chrome.runtime messaging

### Answer asynchronously

```typescript
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "LOAD_SETTINGS") return false;
  loadSettings().then(sendResponse);
  return true; // keeps the channel open until sendResponse runs
});
```

## chrome.alarms (worker timers)

The service worker may stop at any time, so `setTimeout` and `setInterval` do not survive it:

```typescript
chrome.alarms.create("periodic-check", { periodInMinutes: 5 });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "periodic-check") {
    performPeriodicTask();
  }
});
```

## chrome.runtime

### Extension URL

```typescript
const popupUrl = chrome.runtime.getURL("index.html");
```

### Install and update

```typescript
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    initializeDefaultSettings();
  } else if (details.reason === "update") {
    migrateStorage(details.previousVersion);
  }
});
```

## chrome.permissions (optional permissions)

Ask at run time, from a user gesture, instead of up front when a feature is optional:

```typescript
async function requestHostAccess(origin: string): Promise<boolean> {
  return chrome.permissions.request({ origins: [origin] });
}

async function hasHostAccess(origin: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [origin] });
}
```

## Errors

Check `chrome.runtime.lastError` in callbacks, or use `await` with `try`/`catch`:

```typescript
try {
  const response = await chrome.runtime.sendMessage({ type: "ACTION" });
  if (!response) throw new Error("No response from the service worker");
} catch (error) {
  if ((error as Error).message.includes("Extension context invalidated")) {
    showRefreshNotice();
  }
  throw error;
}
```
