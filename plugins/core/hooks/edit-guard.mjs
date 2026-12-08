/**
 * PreToolUse hook `edit-guard` (Edit, Write, MultiEdit, NotebookEdit): refuse an edit that would
 * fix the kit inside a project, or hand-edit a generated file.
 *
 * 1. A path a kit plugin owns in the project (its `kit-owned.json` `files`, its agents and skills as
 *    project copies, their former names): a project copy shadows the kit and drifts from it, so the
 *    change goes to the kit's own repo (`docs/changing.md` in agent-kit). Plugins the repo itself
 *    provides (a kit's own repo) are skipped, as `kit doctor` skips them. A `<file>#<key>` entry
 *    names one key in a file the project shares with the kit, so it never refuses the whole file.
 * 2. A file a `kit.json` `regenerate` rule matches: it is rebuilt by the rule's command, which the
 *    refusal names.
 *
 * File-scoped and fast: one `git rev-parse` for the edited file's checkout, then reads of
 * `kit.json` and the plugins' `kit-owned.json`. Never spawns `ps`. Any failure lets the edit
 * through with one stderr line. `kit.json` `hooks.off: ["edit-guard"]` switches it off.
 */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDirectRun, readHookInput } from "../lib/hook-utils.mjs";
import { checkoutRoot, hookOff, readKit } from "../lib/kit-config.mjs";
import { matchesAny } from "../lib/globs.mjs";
import { enabledForProject, ownMarketplace, ownedBy, pluginRoots } from "../src/kit-owned.mjs";
import { readPluginState } from "../src/update-check.mjs";

export const HOOK_ID = "edit-guard";

/** The edited file as an absolute path, or null. @param {Record<string, any>} input */
export function editedPath(input) {
  const raw = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path;
  if (typeof raw !== "string" || raw === "") return null;
  return isAbsolute(raw) ? raw : resolve(input?.cwd ?? process.cwd(), raw);
}

/**
 * The path with its nearest existing folder resolved to its real path (a file being created may
 * sit in folders that do not exist yet), so it compares with git's `--show-toplevel`.
 * @param {string} path
 */
export function realish(path) {
  let dir = dirname(path);
  const rest = [basename(path)];
  while (!existsSync(dir) && dirname(dir) !== dir) {
    rest.unshift(basename(dir));
    dir = dirname(dir);
  }
  try {
    return join(realpathSync.native(dir), ...rest);
  } catch {
    return path;
  }
}

/** The nearest existing folder at or above `path`'s folder. @param {string} path */
function existingDir(path) {
  let dir = dirname(path);
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

/** A refusal as PreToolUse JSON output. @param {string} reason */
export function deny(reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}

/**
 * Which kit plugin owns a repo-relative path, as `{ plugin, id, owned, note }`, or null. An owned
 * entry matches itself and, as a folder, everything under it.
 * @param {string} rel @param {Array<{ root: string, name: string, id?: string }>} plugins
 */
export function ownerOf(rel, plugins) {
  for (const plugin of plugins) {
    for (const { path, note } of ownedBy(plugin).files) {
      if (path.includes("#")) continue;
      if (rel === path || rel.startsWith(`${path}/`)) return { plugin: plugin.name, id: plugin.id ?? null, owned: path, note };
    }
  }
  return null;
}

/**
 * The refusal for one edit payload, or null to let it through.
 * @param {Record<string, any>} input
 * @param {{ root?: string | null, config?: import("../lib/kit-config.mjs").Kit, plugins?: Array<{ root: string, name: string, id?: string, source?: string }> }} [deps]
 */
export function run(input, deps = {}) {
  const file = editedPath(input);
  if (!file) return null;
  const root = deps.root !== undefined ? deps.root : checkoutRoot(existingDir(file));
  if (!root) return null;
  const config = deps.config ?? readKit(root);
  if (hookOff(HOOK_ID, config)) return null;
  const rel = relative(root, realish(file)).split("\\").join("/");
  if (rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;

  for (const rule of config.regenerate ?? []) {
    if (matchesAny(rel, rule.match)) {
      return deny(
        `${HOOK_ID}: ${rel} is a generated file: kit.json regenerate rebuilds it with \`${rule.command}\`. ` +
          `Change its source and run that command instead of editing it by hand. (kit.json hooks.off "${HOOK_ID}" switches this guard off.)`,
      );
    }
  }

  const own = ownMarketplace(root)?.plugins ?? new Map();
  const plugins = (deps.plugins ?? enabledForProject(root, pluginRoots(root, readPluginState(), []))).filter((plugin) => !own.has(plugin.name));
  const owner = ownerOf(rel, plugins);
  if (!owner) return null;
  const label = owner.id ?? owner.plugin;
  const why = owner.note ? ` (${owner.note})` : "";
  return deny(
    `${HOOK_ID}: ${rel} is supplied by the kit plugin ${label}${why}; a project copy shadows the kit and drifts from it. ` +
      `Make the change in the kit's own repo (\`kit-repo ${owner.plugin}\` prints it), try it here with \`kit dev\`, and land it there; ` +
      `if the kit did not do what this project needs, open a kit-gap issue in that repo. (kit.json hooks.off "${HOOK_ID}" switches this guard off.)`,
  );
}

if (isDirectRun(import.meta.url)) {
  try {
    const output = run(await readHookInput());
    if (output) process.stdout.write(JSON.stringify(output));
  } catch (error) {
    console.error(`${HOOK_ID}: ${error instanceof Error ? error.message : error}`);
  }
}
