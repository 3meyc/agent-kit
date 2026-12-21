/**
 * Whether this checkout's session is a sub-session (a child whose parent lands its branch) or the
 * main session, as far as git can tell. The agent's own check is the desktop app's `get_session`
 * (Child or top-level in `references/closing.md`); scripts cannot call it, so they read what git records:
 *
 *   1. `branch.<branch>.kitRole` (`child` or `main`), written by `worktree-flow role <child|main>`;
 *   2. else `branch.<branch>.kitBase`, the base `worktree-flow base`/`adopt` recorded: another
 *      session's `claude/…` branch means a child, which lands into its parent's branch;
 *   3. else main.
 *
 * Main is the safe default: a step scoped to the main session then runs, as it did before scopes.
 */
import { spawnSync } from "node:child_process";
import { matchesAny } from "../lib/globs.mjs";

/** The git config key of a branch's recorded role. @param {string} branch */
export const ROLE_KEY = (branch) => `branch.${branch}.kitRole`;
/** The git config key of a branch's recorded base, shared with `worktree-flow`. @param {string} branch */
export const BASE_KEY = (branch) => `branch.${branch}.kitBase`;
/**
 * The git config key, one value per glob, of the parent-owned paths the user let this branch's
 * session edit (`worktree-flow allow <glob>`). @param {string} branch
 */
export const ALLOW_KEY = (branch) => `branch.${branch}.kitParentAllow`;

/**
 * The role from the recorded facts. Pure.
 * @param {{ recorded?: string | null, base?: string | null }} facts
 * @returns {{ role: "child" | "main", source: "recorded" | "base" | "default" }}
 */
export function roleOf({ recorded = null, base = null }) {
  if (recorded === "child" || recorded === "main") return { role: recorded, source: "recorded" };
  if (base && base.startsWith("claude/")) return { role: "child", source: "base" };
  return { role: "main", source: "default" };
}

function gitOut(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * The role of the session working in `cwd`. Never throws; outside git or on a detached HEAD it is
 * main. @param {string} cwd
 */
export function sessionRole(cwd) {
  try {
    const branch = gitOut(["symbolic-ref", "--quiet", "--short", "HEAD"], cwd);
    if (!branch) return { role: /** @type {const} */ ("main"), source: /** @type {const} */ ("default"), branch: null, base: null };
    const facts = { recorded: gitOut(["config", "--get", ROLE_KEY(branch)], cwd), base: gitOut(["config", "--get", BASE_KEY(branch)], cwd) };
    return { ...roleOf(facts), branch, base: facts.base };
  } catch {
    return { role: /** @type {const} */ ("main"), source: /** @type {const} */ ("default"), branch: null, base: null };
  }
}

/** The globs the user let `branch`'s session edit among the parent-owned paths (ALLOW_KEY). @param {string} cwd @param {string | null} branch */
export function allowedParentGlobs(cwd, branch) {
  if (!branch) return [];
  return (gitOut(["config", "--get-all", ALLOW_KEY(branch)], cwd) ?? "").split("\n").filter(Boolean);
}

/**
 * The parent-owned paths among `paths` (`parentOwned`) that neither a named path in `allowedPaths`
 * nor a glob in `allowedGlobs` lets through: what a sub-session may not edit or commit (#90). Pure.
 * @param {string[]} paths @param {{ parentFiles: string[], paths: { sdlc: string } }} kit
 * @param {{ allowedPaths?: string[], allowedGlobs?: string[] }} [allowed]
 */
export function refusedParentFiles(paths, kit, { allowedPaths = [], allowedGlobs = [] } = {}) {
  const globs = folderGlobs(allowedGlobs);
  return parentOwned(paths, kit).filter((path) => !allowedPaths.includes(path) && !(globs.length > 0 && matchesAny(path, globs)));
}

/** Whether the session in `cwd` is a sub-session. @param {string} cwd */
export function isChildSession(cwd) {
  return sessionRole(cwd).role === "child";
}

/**
 * The paths only the main session edits: `kit.json` `parentFiles` (roadmaps, a changelog, release
 * notes), and every top-level `<paths.sdlc>/*.md` (an index or backlog beside the item folders,
 * never a file inside one). An empty `parentFiles` owns nothing: unlike a `match` list, where empty
 * means every path, `matchesAny` is asked only when there is a glob to match. Pure.
 * @param {string[]} paths @param {{ parentFiles: string[], paths: { sdlc: string } }} kit
 */
export function parentOwned(paths, kit) {
  const top = new Set(topLevelSdlc(paths, kit));
  const globs = folderGlobs(kit.parentFiles);
  const listed = (path) => globs.length > 0 && matchesAny(path, globs);
  return paths.filter((path) => top.has(path) || listed(path));
}

/**
 * Globs with a folder written as `shared/` taken as everything under it (`shared/**`): as written
 * it matched only a path equal to `shared/`, which no file is, so it protected nothing (K4.3). Pure.
 * @param {string[]} globs
 */
export function folderGlobs(globs) {
  return globs.map((glob) => (glob.endsWith("/") ? `${glob}**` : glob));
}

/**
 * The top-level `<paths.sdlc>/*.md` files among `paths` (the backlog, an index beside the item
 * folders): a sub-session's commit of one is refused, not only flagged, since a child that ignored
 * the `parent-files:` line still wrote the backlog. Pure.
 * @param {string[]} paths @param {{ paths: { sdlc: string } }} kit
 */
export function topLevelSdlc(paths, kit) {
  const sdlc = `${kit.paths.sdlc}/`;
  return paths.filter((path) => path.startsWith(sdlc) && path.endsWith(".md") && !path.slice(sdlc.length).includes("/"));
}

/**
 * The line a sub-session's commit prints when it holds parent-owned files, which only the user's
 * word lets through (`--allow-parent-file`, `worktree-flow allow`), or none. Pure.
 * @param {string[]} owned
 */
export function parentFilesLine(owned) {
  if (owned.length === 0) return null;
  return (
    `parent-files: ${owned.join(", ")} belong to the main session and went in on the user's word; ` +
    "name them in this record's ## Next for the parent, which sees them at /close-siblings"
  );
}
