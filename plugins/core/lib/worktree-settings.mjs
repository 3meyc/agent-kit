// GENERATED from shared/worktree-settings.mjs by scripts/vendor-shared.mjs. Edit shared/worktree-settings.mjs and run `npm run vendor`.
// What a session in a worktree nested in another checkout's `.claude/worktrees/` (the desktop
// app's default) misses of its branch. Such a session reads the outer checkout's `.claude/`
// settings, skills and hooks (seen with the desktop app, which passes the main checkout as the
// project's config root), so a branch that changes its `.claude/` is not what runs there.
//
// One copy of this comparison serves `kit doctor` (its nested-worktree finding), the core
// SessionStart hook (the note's first line) and `worktree-flow process-gate` (before a session
// starts sub-sessions). Edit this file only here, in `shared/`, and run `npm run vendor`.
// Node built-ins only, file reads only: no git, no network, so session start stays fast.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";

/** The `.claude/` folders whose entries a nested worktree's sessions take from the outer checkout. */
export const CLAUDE_FOLDERS = ["skills", "agents", "commands", "rules"];

const NESTED = /^(.*?)[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)/;

/** The checkout a worktree at `<checkout>/.claude/worktrees/<name>` sits in, or null. @param {string} dir */
export function outerCheckout(dir) {
  const match = /^(.*)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+$/.exec(resolve(dir));
  return match && existsSync(join(match[1], ".git")) ? match[1] : null;
}

/**
 * The nested worktree a path lies in, at its root or in any folder below it: `{ outer, inner }`,
 * or null when the path is in no worktree under a checkout's `.claude/worktrees/`. Reads no git,
 * so a SessionStart hook can call it on the session's `cwd`.
 * @param {string} path
 * @returns {{ outer: string, inner: string } | null}
 */
export function nestedWorktree(path) {
  const match = NESTED.exec(resolve(path));
  if (!match) return null;
  const outer = match[1];
  const inner = join(outer, ".claude", "worktrees", match[2]);
  return existsSync(join(outer, ".git")) && existsSync(join(inner, ".git")) ? { outer, inner } : null;
}

/** JSON with sorted keys, so two files that differ only in key order compare equal. @param {unknown} value */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(/** @type {any} */ (value)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** A checkout's `.claude/settings.json`: `{ value }`, `{ missing: true }` or `{ error }`. @param {string} dir */
export function readSettings(dir) {
  const file = join(dir, ".claude", "settings.json");
  if (!existsSync(file)) return { missing: true };
  try {
    return { value: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** The plugin ids a settings object turns on. @param {any} settings */
const pluginsOn = (settings) => new Set(Object.entries(settings?.enabledPlugins ?? {}).filter(([, on]) => on === true).map(([id]) => id));

/**
 * How one settings object differs from another, `outer` being what a session gets and `inner`
 * what its branch holds: the plugins the branch turns on that the outer set leaves off
 * (`enables`), those the outer set turns on that the branch leaves off (`disables`), and the other
 * top-level keys whose values differ (`keys`). Pure.
 * @param {any} outer @param {any} inner
 * @returns {{ enables: string[], disables: string[], keys: string[] }}
 */
export function diffSettings(outer, inner) {
  const [a, b] = [pluginsOn(outer), pluginsOn(inner)];
  const enables = [...b].filter((id) => !a.has(id)).sort();
  const disables = [...a].filter((id) => !b.has(id)).sort();
  const keys = [...new Set([...Object.keys(outer ?? {}), ...Object.keys(inner ?? {})])]
    .filter((key) => key !== "enabledPlugins" && canonical(outer?.[key]) !== canonical(inner?.[key]))
    .sort();
  return { enables, disables, keys };
}

/**
 * The difference between two checkouts' `.claude/settings.json`, or null when they match. A file
 * missing or unreadable on one side is `state`.
 * @param {string} outer @param {string} inner
 * @returns {null | { enables: string[], disables: string[], keys: string[], state: null | "inner-missing" | "outer-missing" | "unreadable" }}
 */
export function settingsDiff(outer, inner) {
  const [a, b] = [readSettings(outer), readSettings(inner)];
  if (a.missing && b.missing) return null;
  if (a.error || b.error) return a.error && b.error ? null : { enables: [], disables: [], keys: [], state: "unreadable" };
  const diff = diffSettings(a.value ?? {}, b.value ?? {});
  const state = b.missing ? "inner-missing" : a.missing ? "outer-missing" : null;
  if (!state && diff.enables.length === 0 && diff.disables.length === 0 && diff.keys.length === 0) return null;
  return { ...diff, state };
}

/** `a`, `a and b`, `a, b and c`. @param {string[]} items */
const joinAnd = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * A settings difference in words, from the branch's side: "this branch enables x@m and disables
 * y@m, and also changes hooks". No semicolon, so a list of differences can join with one.
 * @param {NonNullable<ReturnType<typeof settingsDiff>>} diff
 */
export function describeSettingsDiff(diff) {
  if (diff.state === "unreadable") return "one side's .claude/settings.json does not parse";
  const parts = [];
  if (diff.enables.length > 0) parts.push(`enables ${joinAnd(diff.enables)}`);
  if (diff.disables.length > 0) parts.push(`disables ${joinAnd(diff.disables)}`);
  const keys = diff.keys.length > 0 ? `changes ${joinAnd(diff.keys)}` : "";
  const where = diff.state === "inner-missing" ? "this branch has no .claude/settings.json" : diff.state === "outer-missing" ? "the outer checkout has no .claude/settings.json" : "";
  const lead = where ? `${where}, so it ` : "";
  if (parts.length > 0) return `${lead || "this branch "}${parts.join(" and ")}${keys ? `, and also ${keys}` : ""}`;
  if (keys) return `${lead || "this branch's .claude/settings.json "}${keys}`;
  return where || "this branch's .claude/settings.json differs";
}

/**
 * Entries of the `.claude/` skill, agent, command and rule folders that one checkout has and the
 * other lacks: `[{ folder, changed: ["+new", "-gone"] }]`, `+` for the branch's own.
 * @param {string} outer @param {string} inner
 */
export function folderDiffs(outer, inner) {
  const diffs = [];
  for (const folder of CLAUDE_FOLDERS) {
    const names = (dir) => {
      try {
        return new Set(readdirSync(join(dir, ".claude", folder)));
      } catch {
        return new Set();
      }
    };
    const [a, b] = [names(outer), names(inner)];
    const changed = [...[...b].filter((name) => !a.has(name)).map((name) => `+${name}`), ...[...a].filter((name) => !b.has(name)).map((name) => `-${name}`)];
    if (changed.length > 0) diffs.push({ folder: `.claude/${folder}`, changed: changed.sort() });
  }
  return diffs;
}

/**
 * What differs between two checkouts' `.claude/`, one string per file or folder:
 * `.claude/settings.json: this branch enables …`, `.claude/skills +new -gone`.
 * @param {string} outer @param {string} inner
 */
export function claudeDirDiffs(outer, inner) {
  const settings = settingsDiff(outer, inner);
  return [
    ...(settings ? [`.claude/settings.json: ${describeSettingsDiff(settings)}`] : []),
    ...folderDiffs(outer, inner).map(({ folder, changed }) => `${folder} ${changed.join(" ")}`),
  ];
}

/** A path with the home folder as `~`. @param {string} path */
export function tildePath(path, home = homedir()) {
  return home && (path === home || path.startsWith(home + sep)) ? `~${path.slice(home.length)}` : path;
}

/** The most characters of difference the SessionStart note names before it cuts. */
export const NOTE_DIFF_CHARS = 400;

/**
 * The SessionStart note for a session in a nested worktree whose `.claude/` differs from the outer
 * checkout's: two lines, the first naming the difference, the second the remedy. "" when the
 * session is in no nested worktree or the two match. The first of `paths` that lies in a nested
 * worktree is the one read (the hook passes its `cwd`, then the project root).
 * @param {Array<string | null | undefined>} paths
 */
export function worktreeSettingsNote(paths) {
  const found = paths.filter((path) => typeof path === "string" && path).map((path) => nestedWorktree(/** @type {string} */ (path))).find(Boolean);
  if (!found) return "";
  const { outer, inner } = found;
  const settings = settingsDiff(outer, inner);
  const folders = folderDiffs(outer, inner);
  if (!settings && folders.length === 0) return "";
  const plugins = settings && (settings.enables.length > 0 || settings.disables.length > 0);
  const what = [
    settings ? describeSettingsDiff(settings) : "",
    ...folders.map(({ folder, changed }) => `${settings ? "" : "this branch's "}${folder} ${changed.join(" ")}`),
  ].filter(Boolean).join("; ");
  const runs = plugins ? "this session runs the outer checkout's set" : "this session runs the outer checkout's .claude/ instead";
  // It shares the rules hook's output budget (docs/spikes.md S10); `kit doctor` lists the rest.
  const shown = what.length > NOTE_DIFF_CHARS ? `${what.slice(0, NOTE_DIFF_CHARS - 1)}… (\`kit doctor\` lists all)` : what;
  return [
    `⚠︎ Worktree settings differ from the checkout this session reads (${tildePath(outer)}): ${shown}; ${runs}.`,
    `Remedy: land this branch's .claude/ on ${tildePath(outer)} (merge it into the branch checked out there), or start the session outside the checkout (a clone, or a worktree elsewhere). Tell the user this first, before any other work.`,
  ].join("\n");
}
