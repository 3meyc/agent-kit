// The repository one `git-commit-session` run commits in: its root and `kit.json` (`setTop`), git
// there, the way out on an error, and the changed files under the caller's paths.
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runGit } from "../lib/git.mjs";
import { kitBrokenStop, readKit } from "../lib/kit-config.mjs";

// Tests point this at stand-ins, so claims and refresh run without the real ledger.
const HOOKS = process.env.GIT_COMMIT_SESSION_HOOKS_DIR || dirname(fileURLToPath(import.meta.url));
export const LEDGER = join(HOOKS, "session-ledger.mjs");

/** Repo root: paths are normalized against it and every git call runs there. */
export let top = process.cwd();
/** That root's `kit.json`, read again whenever `top` moves (`setTop`). */
export let kit = readKit(top);
/** @param {string} dir */
export function setTop(dir) {
  top = dir;
  kit = readKit(top);
  // On the defaults a commit would read no parentFiles, ledger path or commitMessage check (#119).
  if (kit.error) fail(1, kitBrokenStop("", kit));
}

/** @param {string[]} args @param {string} [input] */
export function git(args, input) {
  return runGit(args, { cwd: top, input });
}

export function fail(code, message) {
  console.error(`git-commit-session: ${message}`);
  process.exit(code);
}

export const gitError = (result) =>
  (result.stderr || result.stdout).trim() || `git exited with ${result.status} (a pre-commit hook?)`;

/**
 * `path` with its longest existing part resolved by the OS: git prints the root that way, while the
 * shell's cwd may name it through a symlink (macOS `/var`) or a Windows 8.3 short name
 * (`C:\Users\RUNNER~1`), and `relative` across two spellings of one folder leaves the repository.
 * Names that do not exist (yet, or any more) stay as given.
 * @param {string} path an absolute path
 */
function canonicalPath(path) {
  const parent = dirname(path);
  try {
    return realpathSync.native(path);
  } catch {
    return parent === path ? path : join(canonicalPath(parent), basename(path));
  }
}

/**
 * Claims are repo-relative with `/`, so `./x`, `sub\\x` on Windows, an absolute path or a run from
 * a subdirectory must be turned into that form, or the check would match nothing and pass.
 */
export function normalizePaths(paths) {
  const root = canonicalPath(top);
  const normalized = paths.map((path) => {
    // The last name stays as given: a tracked symlink is committed as itself, not as its target.
    const absolute = resolve(process.cwd(), path);
    const rel = relative(root, join(canonicalPath(dirname(absolute)), basename(absolute))).split(sep).join("/");
    if (!rel || rel.startsWith("../") || rel === ".." || isAbsolute(rel))
      fail(1, `not a path inside the repository: ${path}`);
    return rel;
  });
  return [...new Set(normalized)];
}

/**
 * The changed files under the given paths. A directory is committed file by file, so the claims
 * check has to see those files: `zdir` matches no claim, while `zdir/b.txt` may be another
 * session's. Committing this same list keeps the checked set and the committed set one.
 */
export function changedFiles(paths) {
  return filesOf(statusEntries(paths));
}

/** @typedef {{ code: string, path: string, from?: string }} StatusEntry `from` only on a rename or copy */

/** @param {string[]} paths @returns {StatusEntry[]} */
export function statusEntries(paths) {
  const status = git(["status", "--porcelain", "-z", "--untracked-files=all", "--", ...paths]);
  if (status.status !== 0) fail(1, `git status failed: ${gitError(status)}`);
  const raw = status.stdout.split("\0").filter(Boolean);
  const entries = [];
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw[i].slice(0, 2);
    const path = raw[i].slice(3);
    // `R  new\0old`: a staged rename names its original path as the next entry.
    const from = /[RC]/.test(code) && raw[i + 1] !== undefined ? raw[++i] : undefined;
    entries.push(from === undefined ? { code, path } : { code, path, from });
  }
  return entries;
}

/** @param {StatusEntry[]} entries */
export const filesOf = (entries) => [...new Set(entries.flatMap(({ path, from }) => (from ? [path, from] : [path])))].sort();
