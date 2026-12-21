/**
 * PreToolUse hook `parent-files-guard` (Edit, Write, MultiEdit, NotebookEdit): in a sub-session,
 * refuse an edit to a path only the main session edits (`kit.json` `parentFiles`, a top-level
 * `<paths.sdlc>/*.md` file), naming the branch the parent lands this one on (#90).
 *
 * Siblings build on shared files (a UI layer, a changelog); one that changes them under the others
 * leaves each tested against a different version, and the faults show only on the merged tree. A
 * brief's "do not edit" is prose; this stops the edit before the child builds on it, and the parent
 * makes the change for every child to merge. `worktree-flow allow <path or glob>` lets a path
 * through for this branch on the user's word, and `worktree-flow role main` tells a top-level
 * session stacked on a `claude/…` base that it is no child.
 *
 * It stops accidents, not intent: the session can run `worktree-flow allow` itself, and a shell
 * write (`sed -i`, a script) never reaches this hook; `git-commit-session` refuses that commit
 * instead (exit 10).
 *
 * Cost: one process per edit. The checkout is found by walking up to its `.git` and `kit.json` is
 * read from there, with no git call; only a parent-owned path asks git for this branch's role and
 * allowances. Any failure lets the edit through with one stderr line. `kit.json`
 * `hooks.off: ["parent-files-guard"]` switches it off.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDirectRun, readHookInput } from "../lib/hook-utils.mjs";
import { hookOff, readKit } from "../lib/kit-config.mjs";
import { allowedParentGlobs, refusedParentFiles, sessionRole } from "./session-role.mjs";

export const HOOK_ID = "parent-files-guard";

/** The nearest existing folder at or above `path`'s folder. @param {string} path */
function existingDir(path) {
  let dir = dirname(path);
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

/** Whether a `.git` file is a worktree's pointer, as git reads one: its first line opens with `gitdir:` (R3). @param {string} file */
function gitdirFile(file) {
  try {
    return readFileSync(file, "utf8").split("\n", 1)[0].startsWith("gitdir:");
  } catch {
    return false;
  }
}

/**
 * The checkout holding `dir`: the nearest folder at or above it whose `.git` is a worktree's file or
 * a folder holding `HEAD`, as git itself decides; a stray empty `.git` folder is walked past (N6).
 * @param {string} dir
 */
function checkoutOf(dir) {
  for (let at = dir; ; at = dirname(at)) {
    const git = join(at, ".git");
    if (existsSync(git) && (statSync(git).isFile() ? gitdirFile(git) : existsSync(join(git, "HEAD")))) return at;
    if (dirname(at) === at) return null;
  }
}

/**
 * `path` as the file system holds it: an existing file realpathed itself, so `changelog.md` on a
 * case-insensitive disk reads as `CHANGELOG.md` and a symlink as the file it names (K4); a new one
 * through its nearest existing folder. @param {string} path
 */
function onDisk(path) {
  try {
    if (existsSync(path)) return realpathSync.native(path);
    const dir = existingDir(path);
    return join(realpathSync.native(dir), relative(dir, path));
  } catch {
    return path;
  }
}

/**
 * The refusal for one edit payload, or null to let it through.
 * @param {Record<string, any>} input
 * @param {{ role?: (root: string) => { role: string, branch: string | null, base: string | null }, allowed?: (root: string, branch: string | null) => string[] }} [deps]
 */
export function run(input, deps = {}) {
  const raw = input?.tool_input?.file_path ?? input?.tool_input?.notebook_path;
  if (typeof raw !== "string" || raw === "") return null;
  const file = isAbsolute(raw) ? raw : resolve(input?.cwd ?? process.cwd(), raw);
  const found = checkoutOf(existingDir(file));
  if (!found) return null;
  const root = onDisk(found);
  const kit = readKit(root);
  if (hookOff(HOOK_ID, kit)) return null;
  const rel = relative(root, onDisk(file)).split("\\").join("/");
  if (rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;
  if (refusedParentFiles([rel], kit).length === 0) return null;
  const { role, branch, base } = (deps.role ?? sessionRole)(root);
  if (role !== "child") return null;
  const allowedGlobs = (deps.allowed ?? allowedParentGlobs)(root, branch);
  if (refusedParentFiles([rel], kit, { allowedGlobs }).length === 0) return null;
  const parent = base ? `the session that lands this branch on ${base}` : "the parent session";
  const reason =
    `${HOOK_ID}: ${rel} is one only the main session edits (kit.json parentFiles, or a top-level ${kit.paths.sdlc}/*.md), and this is a sub-session. ` +
    `Its siblings build on it, so ${parent} makes the change and every child merges it: list it in this record's ## Next as ` +
    `\`for the parent: ${rel}: <edit>\` and carry on without it. Only if the user tells you to edit it here, record that with ` +
    `\`worktree-flow allow ${rel}\` and try again. If this session is not a sub-session at all (a top-level one on a claude/… base), ` +
    `record that with \`worktree-flow role main\`. (kit.json hooks.off "${HOOK_ID}" switches this guard off.)`;
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}

if (isDirectRun(import.meta.url)) {
  try {
    const output = run(await readHookInput());
    if (output) process.stdout.write(JSON.stringify(output));
  } catch (error) {
    console.error(`${HOOK_ID}: ${error instanceof Error ? error.message : error}`);
  }
}
