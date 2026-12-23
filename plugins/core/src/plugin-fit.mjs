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
import { pluginDependencies, pluginRoots, sessionPluginDirs } from "./kit-owned.mjs";
import { claudeDir, loadedRecord, readPluginState } from "./update-check.mjs";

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
  for (const [id, { on, where }] of pluginSwitches(projectDir, userDir)) if (on) enabled.set(id, where);
  return enabled;
}

/**
 * Every plugin a settings file switches on or off for a project, by id, with the last word and the
 * file that said it: user, then project, then local settings, then the managed settings files
 * (`managed-settings.json`, then `managed-settings.d/*.json` by name), which nothing overrides.
 * Managed policy from MDM, the Windows registry or a server, and `--settings`, are not read.
 * @param {string} projectDir @param {string} [userDir] @param {string | null} [managedDir]
 * @returns {Map<string, { on: boolean, where: string }>}
 */
export function pluginSwitches(projectDir, userDir = claudeDir(), managedDir = managedSettingsDir()) {
  const switches = new Map();
  const files = [
    [join(userDir, "settings.json"), "your user settings"],
    [join(projectDir, ".claude", "settings.json"), ".claude/settings.json"],
    [join(projectDir, ".claude", "settings.local.json"), ".claude/settings.local.json"],
    ...managedFiles(managedDir).map((file) => [file, MANAGED]),
  ];
  for (const [file, label] of files) {
    for (const [id, on] of Object.entries(readJson(file)?.enabledPlugins ?? {})) {
      if (on === true || on === false) switches.set(id, { on, where: label });
    }
  }
  return switches;
}

const LOCAL = ".claude/settings.local.json";
const MANAGED = "managed settings";

/**
 * The folder of this OS's managed settings files, as Claude Code's managed-settings docs give it
 * (read 2026-12-23). `KIT_MANAGED_SETTINGS_DIR` names another (empty: none), so tests do not read
 * the machine's own. @param {string} [platform] @returns {string | null}
 */
export function managedSettingsDir(platform = process.platform, env = process.env) {
  if (env.KIT_MANAGED_SETTINGS_DIR !== undefined) return env.KIT_MANAGED_SETTINGS_DIR || null;
  if (platform === "darwin") return "/Library/Application Support/ClaudeCode";
  if (platform === "win32") return "C:\\Program Files\\ClaudeCode";
  return "/etc/claude-code";
}

/** `managed-settings.json`, then each `managed-settings.d/*.json` by name, that exist. @param {string | null} dir */
function managedFiles(dir) {
  if (!dir) return [];
  const files = [join(dir, "managed-settings.json")];
  const dropIns = join(dir, "managed-settings.d");
  try {
    files.push(...readdirSync(dropIns).filter((name) => name.endsWith(".json") && !name.startsWith(".")).sort().map((name) => join(dropIns, name)));
  } catch {
    // No drop-in folder.
  }
  return files.filter((file) => existsSync(file));
}

/**
 * The `kit plugin` command that fixes an entry, and the file it writes: the local file when that is
 * where the deciding entry sits, since it wins over the shared one. Pure.
 * @param {"on" | "off"} mode @param {string} id @param {string | undefined} where
 */
export function switchFix(mode, id, where) {
  // Nothing in the user's or the project's files overrides a managed key: no command fixes it.
  if (where === MANAGED) return "";
  return where === LOCAL ? `kit plugin ${mode} ${id} --local` : `kit plugin ${mode} ${id}`;
}

/** Rows the dependency note lists one by one; the rest share one line. */
export const DEPS_ROWS = 3;

/** `name` of `name@marketplace`. @param {string} id */
const nameOf = (id) => (id.lastIndexOf("@") > 0 ? id.slice(0, id.lastIndexOf("@")) : id);

/**
 * The enabled plugins Claude Code will not load here because a declared dependency is not enabled
 * in the merged settings (#125): its `claude plugin list --json` reports `dependency-unsatisfied`,
 * cause `not-enabled`, for exactly that (probed with Claude Code 2.1.353). A plugin that fails
 * takes the ones depending on it along, so this runs to a fixed point. A dependency enabled but
 * without an install record is not named: Claude Code 2.1.353 loaded one from its marketplace's
 * folder all the same, and `kit doctor` names a missing install. A plugin loaded with
 * `--plugin-dir` (`sessionNames`) counts as loaded under any marketplace. File reads only; the
 * managed settings files are read (`managedDir`), MDM, registry and server policy and version
 * ranges are not. Returns `{ id, dep, why, fix }` per plugin, by id.
 * @param {{ projectDir: string, userDir?: string, state?: ReturnType<typeof readPluginState>, sessionNames?: Set<string>, managedDir?: string | null }} options
 */
export function unloadedPlugins({ projectDir, userDir = claudeDir(), state = readPluginState(userDir), sessionNames = new Set(), managedDir = managedSettingsDir() }) {
  const switches = pluginSwitches(projectDir, userDir, managedDir);
  const keys = new Map();
  /** @param {string} id */
  const rootOf = (id) => {
    const entries = state.installed[id];
    const record = Array.isArray(entries) ? loadedRecord(entries, projectDir, keys) : null;
    return record && typeof record.installPath === "string" && existsSync(record.installPath) ? record.installPath : null;
  };
  const loaded = new Set([...switches].filter(([, s]) => s.on).map(([id]) => id));
  /** @param {string} id */
  const depsOf = (id) => {
    const root = rootOf(id);
    // No install record: its manifest is not read here, so its dependencies are not checked.
    if (root === null) return [];
    const marketplace = id.slice(id.lastIndexOf("@") + 1);
    return pluginDependencies(root).map((dep) => ({ id: `${dep.name}@${dep.marketplace ?? marketplace}`, name: dep.name }));
  };
  const out = [];
  for (let changed = true; changed; ) {
    changed = false;
    for (const id of [...loaded].sort()) {
      if (sessionNames.has(nameOf(id))) continue;
      const dep = depsOf(id).find((d) => !loaded.has(d.id) && !sessionNames.has(d.name));
      if (!dep) continue;
      loaded.delete(id);
      changed = true;
      const set = switches.get(dep.id);
      if (set?.on) out.push({ id, dep: dep.id, why: "which did not load either", fix: "" });
      else out.push({ id, dep: dep.id, why: set ? `which is off in ${set.where}` : "which no settings file enables", fix: switchFix("on", dep.id, set?.where) });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** @param {ReturnType<typeof unloadedPlugins>} unloaded */
export function depsText(unloaded) {
  if (unloaded.length === 0) return "";
  // It shares the checks hook's output budget (docs/spikes.md S10).
  const lines = unloaded.slice(0, DEPS_ROWS).map(({ id, dep, why, fix }) => {
    const how = fix ? ` Fix: \`${fix}\`.` : "";
    return `⚠︎ ${id} is enabled but does not load: it needs ${dep}, ${why}; its rules, skills and hooks are missing.${how}`;
  });
  if (unloaded.length > DEPS_ROWS) lines.push(`⚠︎ and ${unloaded.length - DEPS_ROWS} more enabled plugins with a dependency that is not met; \`kit doctor\` lists them.`);
  // What the kit cannot see (F25): no hook input lists the loaded plugins, `--plugin-dir` is read
  // from the process list only where `ps` exists, and MDM, registry or server policy is no file.
  const fixable = unloaded.some(({ fix }) => fix);
  lines.push(`Predicted from settings files; a \`--plugin-dir\` or MDM/server-policy load may be unseen: check \`/plugin\`. Tell the user first${fixable ? "; fix only on their yes, for next session" : ""}.`);
  return lines.join("\n");
}

/**
 * The SessionStart note for this session's unmet plugin dependencies, "" when there are none. The
 * `claude` process's `--plugin-dir` arguments count as loaded (one `ps` table, not on Windows).
 * @param {{ projectDir: string, repo?: string, userDir?: string, processes?: Array<{ exe: string, command: string }>, managedDir?: string | null }} options
 */
export function pluginDepsNote({ projectDir, repo = projectDir, userDir = claudeDir(), processes, managedDir }) {
  // Only when the files predict a problem is the process list worth reading.
  const managed = managedDir === undefined ? {} : { managedDir };
  if (unloadedPlugins({ projectDir, userDir, ...managed }).length === 0) return "";
  const sessionNames = new Set(pluginRoots(projectDir, { marketplaces: {}, installed: {} }, sessionPluginDirs({ cwd: repo, processes })).filter((p) => p.source === "session").map((p) => p.name));
  return depsText(unloadedPlugins({ projectDir, userDir, sessionNames, ...managed }));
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
    const fix = switchFix("off", id, where);
    // The command names its file (`--local`) and says what it wrote, so the row does not (F1 room).
    const how = fix ? `Fix: \`${fix}\`.` : "Managed settings enable it, which only whoever manages this machine can change.";
    return `⚠︎ ${id} is enabled (${where}) but this repo shows none of its signs (${shows}${signals.length > 3 ? ", …" : ""}); its skills still load here. ${how}`;
  });
  if (unfit.length > FIT_ROWS) lines.push(`⚠︎ and ${unfit.length - FIT_ROWS} more enabled plugins this repo shows no sign of; switch each off the same way.`);
  // With no row a command fixes (managed settings decide them all), there is no fix to offer (F3).
  const fixable = unfit.some(({ id, where }) => switchFix("off", id, where));
  lines.push(fixable ? "Tell the user this first, before any other work; run a fix only on their yes, and it holds from the next session." : "Tell the user this first, before any other work.");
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
