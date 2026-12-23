// GENERATED from shared/git.mjs by scripts/vendor-shared.mjs. Edit shared/git.mjs and run `npm run vendor`.
// Running git from the kit's scripts: one place that spawns it, and the three shapes a caller reads
// back. None of them throws: a git that fails, or is missing, is a value the caller handles.
// Options go to `spawnSync` as they are (`input`, `env`, `timeout`, `maxBuffer`), so a caller that
// needs a time limit or a larger buffer says so itself.
import { spawnSync } from "node:child_process";

/** For logs and listings of a whole repo: `spawnSync` cuts a command off at 1 MiB of output by default. */
export const LARGE_OUTPUT = { maxBuffer: 64 * 1024 * 1024 };

/**
 * The finished git process, as `spawnSync` returns it.
 * @param {string[]} args @param {import("node:child_process").SpawnSyncOptions} [options]
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
export function runGit(args, options = {}) {
  return spawnSync("git", args, { encoding: "utf8", ...options });
}

/**
 * Whether git succeeded, its exit code, and both streams trimmed.
 * @param {string[]} args @param {string} [cwd]
 */
export function gitResult(args, cwd) {
  const result = runGit(args, { cwd });
  return {
    ok: result.status === 0,
    status: result.status,
    out: (result.stdout ?? "").trim(),
    err: (result.stderr ?? "").trim(),
  };
}

/**
 * Stdout as git wrote it, or null when git fails: for `-z` lists and file contents.
 * @param {string[]} args @param {string} [cwd] @param {object} [options]
 * @returns {string | null}
 */
export function gitRaw(args, cwd, options = {}) {
  const result = runGit(args, { cwd, ...options });
  return result.status === 0 ? result.stdout : null;
}

/**
 * Trimmed stdout, or null when git fails.
 * @param {string[]} args @param {string} [cwd] @param {object} [options]
 * @returns {string | null}
 */
export function gitOut(args, cwd, options = {}) {
  return gitRaw(args, cwd, options)?.trim() ?? null;
}
