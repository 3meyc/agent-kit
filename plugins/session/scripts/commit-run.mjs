// Making the commit for `git-commit-session`: `git commit --only` on exactly the paths, waiting out
// another process's index lock, and leaving no intent-to-add entry behind on a failure.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fail, git, gitError, top } from "./commit-repo.mjs";

const LOCK_WAIT_MS = Number(process.env.COMMIT_LOCK_WAIT_MS) || 3000;
const LOCK_POLL_MS = 100;

function lockPath() {
  return resolve(top, git(["rev-parse", "--git-path", "index.lock"]).stdout.trim());
}

/** The script has nothing else to do while it waits, so `Atomics.wait` sleeps the thread between polls. */
function waitForLock() {
  const lock = lockPath();
  const until = Date.now() + LOCK_WAIT_MS;
  while (existsSync(lock) && Date.now() < until)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_POLL_MS);
  return !existsSync(lock);
}

const isLockError = (result) => result.status !== 0 && /index\.lock/.test(result.stderr);

/**
 * Untracked files under the given paths, directories included; `--only` rejects a pathspec git
 * does not know, and a directory would otherwise commit only its tracked files.
 */
function unknownFiles(paths) {
  const listed = git(["ls-files", "-z", "--others", "--exclude-standard", "--", ...paths]);
  return listed.stdout.split("\0").filter(Boolean);
}

/**
 * @param {string[]} paths @param {string | null} message null keeps HEAD's (amend only)
 * @param {Set<string>} added @param {string[]} trailers @param {boolean} amend
 */
export function attempt(paths, message, added, trailers, amend) {
  const unknown = unknownFiles(paths).filter((path) => !added.has(path));
  if (unknown.length) {
    const result = git(["add", "-N", "--", ...unknown]);
    if (result.status !== 0) return result;
    for (const path of unknown) added.add(path);
  }
  const text = message === null ? ["--no-edit"] : ["-F", "-", ...trailerArgs(trailers)];
  return git(["commit", "--only", ...(amend ? ["--amend"] : []), ...text, "--", ...paths], message ?? undefined);
}

export const trailerArgs = (trailers) => trailers.flatMap((trailer) => ["--trailer", trailer]);

/** Two tries, waiting out another process's index lock before each; null when the lock never freed. */
function attemptWithRetry(run) {
  let result = null;
  for (let tries = 0; tries < 2; tries += 1) {
    if (!waitForLock()) continue;
    result = run();
    if (!isLockError(result)) break;
  }
  return result;
}

/**
 * Commits through `run`, or exits with the reason; the intent-to-add entries `run` records in
 * `added` never outlive a failure.
 */
export function commitWithRetry(run, added = new Set()) {
  const result = attemptWithRetry(run);
  if (result?.status === 0) {
    console.log(`committed ${git(["log", "-1", "--format=%h %s"]).stdout.trim()}`);
    return;
  }
  // Left behind, a later `git add -u` or `commit -a` would take the files along.
  if (added.size) git(["rm", "--cached", "-q", "--", ...added]);
  if (result === null || isLockError(result)) {
    fail(3, `${lockPath()} is still held by another git process; nothing committed, lock left in place`);
  }
  fail(1, gitError(result));
}
