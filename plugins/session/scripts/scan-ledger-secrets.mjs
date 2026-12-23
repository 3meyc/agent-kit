/**
 * Pre-commit backstop for the ledger's secret redaction: run it from a project's pre-commit hook,
 * or by hand, over the staged ledger records (`kit.json` `paths.ledger`, default `.claude/ledger/`).
 *
 *   node <plugin>/scripts/scan-ledger-secrets.mjs [<path>...]
 *   scan-ledger-secrets [<path>...]             # the same, from a Claude Code session (plugin `bin/`)
 *   agent-kit ledger-scan-secrets [<path>...]   # the same, from a git hook (this repo as a dev dependency)
 *
 * Without paths it scans the staged files in the ledger folder.
 *
 * Both ledger writers redact before writing, so this should never fire. It exists for what they do
 * not see: a record edited by hand, a writer that regressed. It reads the
 * **staged** blob, not the working copy — the index is what the commit will push — and fails with
 * the path and kind of each match, never the match itself, so the log does not leak it either.
 */
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { LARGE_OUTPUT, gitRaw, runGit } from "../lib/git.mjs";
import { isDirectRun } from "../lib/hook-utils.mjs";
import { kitBrokenStop, readKit, rootFor } from "../lib/kit-config.mjs";
import { findSecrets } from "./ledger-text.mjs";

/**
 * A named path as git's index names it: repo-relative with `/`. An absolute path inside the repo
 * is made relative to the root (both resolved, so a symlinked temp folder still matches).
 * @param {string} root @param {string} path
 */
function repoPath(root, path) {
  if (!isAbsolute(path)) return path.replace(/\\/g, "/");
  const real = (/** @type {string} */ p) => (existsSync(p) ? realpathSync(p) : p);
  const inside = relative(real(root), real(path));
  return (inside.startsWith("..") || isAbsolute(inside) ? path : inside).replace(/\\/g, "/");
}

/** The largest staged record it reads whole: the kit's limit for large git reads (64 MiB). */
export const SCAN_LIMIT = LARGE_OUTPUT.maxBuffer;

/**
 * The staged copy as `{ text }`; `{ text: "" }` when it is deleted or not staged, since nothing of
 * it will be committed; `{ refuse }` when it is staged but cannot be read whole. A record it cannot
 * read is never passed unread (#129): the commit stops and says why.
 * @param {string} root @param {string} path @param {number} limit
 * @returns {{ text: string } | { refuse: string }}
 */
function stagedText(root, path, limit) {
  const spec = `:${repoPath(root, path)}`;
  const size = runGit(["cat-file", "-s", spec], { cwd: root });
  // Not in the index under this name: fine when the file is gone too (a deletion commits no text),
  // never when it is on disk, since an unresolved name would pass a staged record unread.
  if (size.status !== 0) return existsSync(resolve(root, path)) ? { refuse: "not in the index under this path, so nothing of it was scanned; name it relative to the repo root, as git does" } : { text: "" };
  const bytes = Number(size.stdout.trim());
  if (bytes > limit) return { refuse: `too large to scan (${bytes} bytes, over the ${limit}-byte limit); split the record or take it out of the commit` };
  const shown = runGit(["show", spec], { cwd: root, maxBuffer: bytes + 1024 });
  // `error` too: output cut off at the buffer limit may still come with exit 0.
  if (shown.error || shown.status !== 0) return { refuse: `staged copy could not be read (${shown.error?.message ?? `git exit ${shown.status}`})` };
  return { text: shown.stdout };
}

/**
 * The staged (added, copied, modified, renamed) files in the ledger folder; null when git cannot
 * list them, which stops the commit rather than scanning nothing.
 * @param {string} root
 */
function stagedLedgerFiles(root) {
  try {
    const ledger = readKit(root).paths.ledger;
    return gitRaw(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z", "--", ledger], root, LARGE_OUTPUT)?.split("\0").filter(Boolean) ?? null;
  } catch {
    return null;
  }
}

/**
 * `<path>: <kind>` for each secret-shaped match in the staged copy of each path, and
 * `<path>: <reason>` for each staged copy it could not read; without paths, the staged files in
 * the ledger folder (`kit.json` `paths.ledger`).
 * @param {string} root @param {string[]} paths @param {number} limit
 */
function scanStaged(root, paths, limit) {
  const hits = [];
  const unread = [];
  const listed = paths.length > 0 ? paths : stagedLedgerFiles(root);
  if (listed === null) return { hits, unread: ["(ledger folder): git could not list its staged files, so nothing was scanned"] };
  for (const path of listed) {
    const staged = stagedText(root, path, limit);
    if ("refuse" in staged) unread.push(`${path}: ${staged.refuse}`);
    else for (const { kind } of findSecrets(staged.text)) hits.push(`${path}: ${kind}`);
  }
  return { hits, unread };
}

/**
 * Exit code 1, and the hits and the records it could not read on stderr, when there are any.
 * Tests lower `limit` and catch the lines with `warn`.
 * @param {string[]} paths @param {string} [root]
 * @param {{ limit?: number, warn?: (line: string) => void }} [options]
 */
export function main(paths, root = rootFor(process.cwd()), { limit = SCAN_LIMIT, warn = console.error } = {}) {
  // Without named paths it must know the ledger folder: a scan of the default one could pass a
  // secret in the project's own, so it refuses the commit instead (#119).
  const kit = readKit(root);
  if (paths.length === 0 && kit.error) {
    warn(kitBrokenStop("scan-ledger-secrets", kit));
    return 1;
  }
  const { hits, unread } = scanStaged(root, paths, limit);
  if (hits.length > 0) {
    warn("Secret-shaped text in staged ledger files — redact it before committing:");
    for (const hit of hits) warn(`  ${hit}`);
  }
  if (unread.length > 0) {
    warn("Staged ledger files the secret scan could not read, so the commit stops:");
    for (const line of unread) warn(`  ${line}`);
  }
  return hits.length + unread.length > 0 ? 1 : 0;
}

if (isDirectRun(import.meta.url)) process.exitCode = main(process.argv.slice(2));
