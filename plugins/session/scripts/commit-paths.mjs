// Which changed files a commit of `git-commit-session` takes: the named paths or the whole worktree,
// without the files the kit's hooks write, and refusing what this session did not write.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { escapeRegExp, kitWritten } from "../lib/kit-config.mjs";
import { doneMarks } from "./ledger-record.mjs";
import { fail, filesOf, git, kit, LEDGER, normalizePaths, statusEntries, top } from "./commit-repo.mjs";
import { sessionFiles } from "./commit-sessions.mjs";

/** @typedef {import("./commit-repo.mjs").StatusEntry} StatusEntry */

/**
 * The changed files this session did not write. Two edits are its own although `--files` cannot
 * show them: a staged rename, when either side is a path it wrote or both sides are under the SDLC
 * folder (the `/sdlc:finish` archive `git mv`s an item's untouched files too), and another
 * session's record whose only change is this session's own `(done <date> <id8>)` mark
 * (`--done … --as`). Pure, so it can be tested; `ownMark(path)` reads the record.
 * @param {StatusEntry[]} entries @param {Set<string>} mine @param {(path: string) => boolean} ownMark
 * @param {{ sdlc?: string, ledger?: string }} [paths] `kit.json` `paths`; defaults as in the schema
 */
export function unattributedFiles(entries, mine, ownMark, { sdlc = "docs/sdlc", ledger = ".claude/ledger" } = {}) {
  const unexpected = [];
  const record = ledgerRecordPattern(ledger);
  for (const { code, path, from } of entries) {
    if (from !== undefined && code.includes("R")) {
      const archived = path.startsWith(`${sdlc}/`) && from.startsWith(`${sdlc}/`);
      if (!(mine.has(path) || mine.has(from) || archived)) unexpected.push(path, from);
      continue;
    }
    const marked = !/[^ M]/.test(code) && record.test(path) && ownMark(path);
    for (const file of from === undefined ? [path] : [path, from])
      if (!mine.has(file) && !marked) unexpected.push(file);
  }
  return [...new Set(unexpected)].sort();
}

/** Whether the record's only change since HEAD is a `(done …)` mark signed by one of these sessions. */
function isOwnDoneMark(path, sessions) {
  const before = git(["show", `HEAD:${path}`]);
  if (before.status !== 0 || !existsSync(join(top, path))) return false;
  const ids = doneMarks(before.stdout, readFileSync(join(top, path), "utf8"));
  return Boolean(ids?.every((id8) => sessions.some((session) => id8 === session.slice(0, 8))));
}

/** @param {StatusEntry[]} entries @param {string[]} sessions */
function checkWorktreeFiles(entries, sessions) {
  const unexpected = unattributedFiles(
    entries,
    sessionFiles(sessions),
    (path) => isOwnDoneMark(path, sessions),
    kit.paths,
  );
  if (unexpected.length) {
    fail(
      4,
      `changed in this worktree but not by this session: ${unexpected.join(", ")}; nothing committed. ` +
        "Commit them by name without --worktree, or undo them.",
    );
  }
}

/** Where to look for changes: the whole worktree, the named paths, or nowhere for a reword. */
function pathScope(options) {
  if (options.worktree) return ["."];
  return options.paths.length ? normalizePaths(options.paths) : [];
}

/**
 * Paths deleted in the index whose file is still on disk, usually an ignored file untracked with
 * `git rm --cached`. `--only` commits each path as the working tree has it, so it would keep the
 * file tracked; a temporary index could commit the deletion, but deleting the file is the user's call.
 * @param {StatusEntry[]} entries
 */
function cachedDeletionsOnDisk(entries) {
  const kept = entries.filter(({ code, path }) => code[0] === "D" && existsSync(join(top, path)));
  return [...new Set(kept.map(({ path }) => path))].sort();
}

/**
 * Leave out the files the kit's hooks write (`kitWritten`: the ledger index, `.codegraph/`) unless
 * the caller named that very file: `--worktree` or a folder would otherwise sweep them in, and
 * `--worktree` refuse them as another session's. Pure. @param {StatusEntry[]} entries
 * @param {string[]} named the normalized paths the caller passed @param {{ paths: { ledger: string } }} config
 */
export function withoutKitWritten(entries, named, config) {
  const exact = new Set(named);
  const untracked = (code) => code === "??";
  return entries.filter(
    ({ code, path, from }) => exact.has(path) || !(kitWritten(path, config, untracked(code)) && (from === undefined || kitWritten(from, config, false))),
  );
}

/** The changed files to commit: the named paths, or everything changed in this session's worktree. */
export function collectPaths(options, reword) {
  const scope = pathScope(options);
  const all = scope.length ? statusEntries(scope) : [];
  const entries = withoutKitWritten(all, options.worktree ? [] : scope, kit);
  const paths = filesOf(entries);
  // Never silent: a project that tracks the index or .codegraph/.gitignore must learn how to commit it.
  const kept = new Set(paths);
  const dropped = filesOf(all).filter((path) => !kept.has(path));
  // An index someone edited since the last Stop is not the hook's output: say so (T5).
  const index = `${kit.paths.ledger}/INDEX.md`;
  const indexEdited = dropped.includes(index) && spawnSync(process.execPath, [LEDGER, "--index", "--check"], { cwd: top, encoding: "utf8" }).status !== 0;
  const kitOnes = dropped.filter((path) => !(indexEdited && path === index));
  const note = [
    kitOnes.length ? `left out (kit-written): ${kitOnes.join(", ")}; name the file to commit it` : "",
    indexEdited ? `left out: ${index} (edited: name it to commit it)` : "",
  ].filter(Boolean).join("; ");
  if (paths.length === 0) {
    if (!reword) fail(1, `nothing changed under: ${options.paths.join(" ") || "this worktree"}${note ? `; ${note}` : ""}`);
    return paths;
  }
  if (note) console.log(note);
  const keptOnDisk = cachedDeletionsOnDisk(entries);
  if (keptOnDisk.length) {
    fail(
      8,
      `staged as deleted but still on disk: ${keptOnDisk.join(", ")}; --only would commit them from disk and drop ` +
        "the deletion. Delete them from disk (or move them out of the repository), then run this again; nothing committed.",
    );
  }
  if (options.worktree) checkWorktreeFiles(entries, options.sessions);
  return paths;
}

/**
 * A record lives in the ledger folder or, once `session-ledger --archive` moved it, in `archive/`.
 * @param {string} ledger repo-relative ledger folder
 */
export function ledgerRecordPattern(ledger) {
  return new RegExp(`^${escapeRegExp(ledger)}/(?:archive/)?[^/]+\\.md$`);
}
