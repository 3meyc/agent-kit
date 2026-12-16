// Whether each enabled stack plugin fits the repo a session works in. A stack plugin (svelte,
// python, web-ext, an overlay's own) declares what a fitting repo has in `repo-fit.json` at its
// root, as data:
//
//   { "anyOf": [{ "dependency": "svelte" }, { "file": "svelte.config.js" }, { "extension": ".py" }] }
//
// - `dependency`: a key of `dependencies`, `devDependencies` or `peerDependencies` in the root
//   `package.json`, in one of its direct subfolders', or in one under `packages/` or `apps/`;
// - `file`: a path, relative to the repo root, that exists;
// - `extension`: a file with that extension directly in the repo root.
//
// A plugin with no `repo-fit.json` (core, sdlc, session, styles) fits every repo. A plugin enabled
// for a repo it does not fit still loads its skills, and core cannot unload them, so the session
// start names it with the settings line that switches it off there. File reads only: no git, no
// network.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pluginRoots, sessionPluginDirs } from "./kit-owned.mjs";
import { claudeDir, readPluginState } from "./update-check.mjs";

export const FIT_FILE = "repo-fit.json";

/** Plugins the warning names one line each; the rest share one line. */
export const FIT_ROWS = 5;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The plugins enabled for a project, by id, with the settings file that decides each: user, then
 * project, then local settings, a later file winning (`false` takes one back).
 * @param {string} projectDir @param {string} [userDir]
 * @returns {Map<string, string>} id → the file that enables it
 */
export function enabledPlugins(projectDir, userDir = claudeDir()) {
  const enabled = new Map();
  const files = [
    [join(userDir, "settings.json"), "your user settings"],
    [join(projectDir, ".claude", "settings.json"), ".claude/settings.json"],
    [join(projectDir, ".claude", "settings.local.json"), ".claude/settings.local.json"],
  ];
  for (const [file, label] of files) {
    for (const [id, on] of Object.entries(readJson(file)?.enabledPlugins ?? {})) {
      if (on === true) enabled.set(id, label);
      else if (on === false) enabled.delete(id);
    }
  }
  return enabled;
}

/** The checkout holding `path`: the nearest folder at or above it with a `.git`, or null. @param {string} path */
export function checkoutOf(path) {
  let dir = resolve(path);
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** Every `package.json` the `dependency` signal reads, as parsed objects. @param {string} repo */
function packageFiles(repo) {
  const dirs = [repo];
  const children = (dir) => {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
        .map((entry) => join(dir, entry.name));
    } catch {
      return [];
    }
  };
  for (const dir of children(repo)) {
    dirs.push(dir);
    if (dir.endsWith("packages") || dir.endsWith("apps")) dirs.push(...children(dir));
  }
  return dirs.map((dir) => readJson(join(dir, "package.json"))).filter(Boolean);
}

/**
 * Whether a repo shows any of a plugin's signals. Reads lazily, once per kind.
 * @param {string} repo @param {Array<Record<string, string>>} signals
 */
export function repoFits(repo, signals) {
  /** @type {any[] | null} */
  let packages = null;
  /** @type {string[] | null} */
  let rootFiles = null;
  return signals.some((signal) => {
    if (typeof signal?.file === "string") return existsSync(join(repo, signal.file));
    if (typeof signal?.extension === "string") {
      rootFiles ??= (() => {
        try {
          return readdirSync(repo);
        } catch {
          return [];
        }
      })();
      return rootFiles.some((name) => name.endsWith(signal.extension));
    }
    if (typeof signal?.dependency === "string") {
      packages ??= packageFiles(repo);
      return packages.some((pkg) => ["dependencies", "devDependencies", "peerDependencies"].some((key) => pkg?.[key] && Object.hasOwn(pkg[key], signal.dependency)));
    }
    return false;
  });
}

/** A signal in words, for the warning. @param {Record<string, string>} signal */
const signalLabel = (signal) => (signal.dependency ? `${signal.dependency} in a package.json` : signal.file ? signal.file : `a *${signal.extension} file`);

/**
 * The enabled plugins whose `repo-fit.json` the repo matches none of: `{ id, where, signals }`.
 * @param {{ projectDir: string, repo: string, plugins: Array<{ root: string, name: string, id?: string }>, userDir?: string }} options
 */
export function unfitPlugins({ projectDir, repo, plugins, userDir = claudeDir() }) {
  const enabled = enabledPlugins(projectDir, userDir);
  const out = [];
  for (const [id, where] of [...enabled].sort(([a], [b]) => a.localeCompare(b))) {
    const name = id.slice(0, id.lastIndexOf("@"));
    const plugin = plugins.find((p) => p.id === id) ?? plugins.find((p) => !p.id && p.name === name);
    const signals = plugin && readJson(join(plugin.root, FIT_FILE))?.anyOf;
    if (!Array.isArray(signals) || signals.length === 0) continue;
    if (!repoFits(repo, signals)) out.push({ id, where, signals });
  }
  return out;
}

/** @param {ReturnType<typeof unfitPlugins>} unfit */
export function fitText(unfit) {
  if (unfit.length === 0) return "";
  // It shares the checks hook's output budget (docs/spikes.md S10).
  const lines = unfit.slice(0, FIT_ROWS).map(({ id, where, signals }) => {
    const shows = signals.slice(0, 3).map(signalLabel).join(", ");
    return `⚠︎ ${id} is enabled (${where}) but this repo shows none of its signs (${shows}${signals.length > 3 ? ", …" : ""}); its skills still load here. Add "${id}": false to enabledPlugins in .claude/settings.json.`;
  });
  if (unfit.length > FIT_ROWS) lines.push(`⚠︎ and ${unfit.length - FIT_ROWS} more enabled plugins this repo shows no sign of; switch each off the same way.`);
  lines.push("Tell the user this first, before any other work.");
  return lines.join("\n");
}

/**
 * The SessionStart warning for this session: "" when every enabled plugin fits. The repo read is
 * the checkout holding the first of `paths`, else that folder itself: a plugin whose signs are all
 * absent is named whatever else the folder is.
 * @param {{ projectDir: string, paths: Array<string | null | undefined>, userDir?: string, plugins?: Array<{ root: string, name: string, id?: string }> }} options
 */
export function pluginFitNote({ projectDir, paths, userDir = claudeDir(), plugins }) {
  const first = /** @type {string | undefined} */ (paths.find((path) => typeof path === "string" && path));
  if (!first) return "";
  const repo = checkoutOf(first) ?? resolve(first);
  // `processes: []`: reading the `claude` process's `--plugin-dir` arguments costs a run of `ps`
  // calls, too slow for session start; `KIT_PLUGIN_DIRS` still counts.
  const roots = plugins ?? pluginRoots(projectDir, readPluginState(userDir), sessionPluginDirs({ cwd: repo, processes: [] }));
  return fitText(unfitPlugins({ projectDir, repo, plugins: roots, userDir }));
}
