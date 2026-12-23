// The sessions behind a commit of `git-commit-session`: the claims other sessions hold on its paths, the
// refreshed ledger records that go along, the files a session wrote, and whether HEAD is its own to amend.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { placeholderSections } from "./ledger-record.mjs";
import { fail, git, gitError, LEDGER, normalizePaths, statusEntries, top } from "./commit-repo.mjs";

/**
 * One line per session record a commit takes along, saying whether the refresh wrote it now. The
 * record is not in the caller's file list (`session-ledger --record` may have just said there is
 * none), so the commit names it instead of adding a file nobody asked about. A record whose Intent
 * or Next still holds the template's placeholder says so (#87): the caller quotes the line, and the
 * session fills them. Decisions may stay empty: a session may decide nothing.
 * @param {string[]} records
 */
export function recordLines(records) {
  if (records.length === 0) return [];
  const untracked = new Set(statusEntries(records).filter((entry) => entry.code === "??").map((entry) => entry.path));
  return records.map((path) => {
    const state = untracked.has(path) ? "new, written by this commit's refresh" : "updated";
    const text = existsSync(join(top, path)) ? readFileSync(join(top, path), "utf8").replace(/\r\n/g, "\n") : "";
    const unfilled = placeholderSections(text).filter((heading) => heading !== "Decisions");
    const note = unfilled.length
      ? `; ${unfilled.join(", ")} still placeholders: fill them with /handoff and commit the record again`
      : "";
    return `session record: ${path} (${state}${note})`;
  });
}

function checkClaims({ sessions, paths, allowShared }) {
  const allow = allowShared.flatMap((path) => ["--allow-shared", ...normalizePaths([path])]);
  const result = spawnSync(process.execPath, [LEDGER, "--conflicts", ...sessions, ...allow, "--", ...paths], {
    cwd: top,
    encoding: "utf8",
  });
  if (result.status === 2) {
    process.stdout.write(result.stdout);
    fail(
      2,
      `shared path(s) above; this session: ${sessions.map((s) => s.slice(0, 8)).join(", ")}; ` +
        "nothing committed. Ask the user, then re-run with --allow-shared <path>.",
    );
  }
  // Fail closed: a check that could not run must not read as "nothing shared".
  if (result.status !== 0) fail(1, `claims check failed: ${gitError(result)}`);
}

/**
 * Bring the session's record up to date from its live transcript and learn the full session ids.
 * The record committed at the end of a turn was rendered at the previous Stop and lacks that
 * turn's edits; the next Stop would add them and leave the tree dirty after the commit.
 * Every prefix must resolve to a session: readers find its commits by the trailer, so a commit
 * without one would silently drop out of the ledger.
 * @returns {{ id: string, record: string | null }[]}
 */
function refreshRecords(sessions) {
  const result = spawnSync(process.execPath, [LEDGER, "--refresh", ...sessions], { cwd: top, encoding: "utf8" });
  if (result.status !== 0) fail(1, `record refresh failed: ${gitError(result)}`);
  const resolved = result.stdout
    .split("\n")
    .map((line) => line.split("\t"))
    .filter(([id]) => id)
    .map(([id, record]) => ({ id, record: record || null }));
  const missing = sessions.filter((prefix) => !resolved.some(({ id }) => id.startsWith(prefix)));
  if (missing.length) fail(1, `no session found for --session ${missing.join(", ")}; nothing committed`);
  return resolved;
}

export function refuseAmend(reason) {
  fail(5, `amend refused: ${reason}; nothing committed. Make a new commit instead.`);
}

/** Checks that need no session id: an amend of published history or of a merge is never safe. */
export function checkAmendableHead() {
  if (git(["rev-parse", "--verify", "-q", "HEAD"]).status !== 0) refuseAmend("there is no commit to amend");
  const parents = git(["rev-list", "--parents", "-n", "1", "HEAD"]).stdout.trim().split(" ");
  if (parents.length > 2) refuseAmend("HEAD is a merge commit");
  const published = git(["branch", "-r", "--contains", "HEAD"]).stdout.trim();
  if (published) refuseAmend(`HEAD is already on ${published.split("\n")[0].trim()}`);
}

/** HEAD must carry one of this session's ids, or the amend would rewrite another session's commit. */
function checkHeadIsOwn(sessions) {
  const trailer = git(["log", "-1", "--format=%(trailers:key=Session-Id,valueonly,separator=%x2C)"]).stdout.trim();
  const ids = trailer ? trailer.split(",") : [];
  if (!sessions.some(({ id }) => ids.includes(id))) {
    refuseAmend(`HEAD's Session-Id is ${ids.join(", ") || "missing"}, not this session's`);
  }
}

/**
 * What this session may commit from its worktree: the paths it wrote (`--files`). Its own record
 * is in `--files` already, as is another session's record it wrote with Edit or Write, and a
 * refreshed one is added after the check.
 */
export function sessionFiles(sessions) {
  const listed = spawnSync(process.execPath, [LEDGER, "--files", ...sessions], { cwd: top, encoding: "utf8" });
  if (listed.status !== 0) fail(1, `session file list failed: ${gitError(listed)}`);
  return new Set(listed.stdout.split("\n").filter(Boolean));
}

/**
 * Claims, record refresh and the amend's ownership check; returns the resolved sessions.
 * `--no-claims` skips the claims check only: a named session still gets its `Session-Id` trailer,
 * or its own `--amend` would later refuse the commit as not its own.
 */
export function prepareSessions(options, paths) {
  if (!options.sessions.length) {
    if (!options.noClaims) console.error("git-commit-session: claims not checked (no session id)");
    return [];
  }
  if (paths.length && !options.noClaims) checkClaims({ ...options, paths });
  const sessions = refreshRecords(options.sessions);
  if (options.amend) checkHeadIsOwn(sessions);
  return sessions;
}
