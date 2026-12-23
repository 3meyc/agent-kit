// The one run of `session-ledger`: the checkout it works on, that checkout's `kit.json` and ledger
// folder, and the git facts read once per process. `init` sets it before anything reads it; the other
// `session-ledger` modules import these names and see what `init` set, since an import is a live view.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative } from "node:path";
import { listRecords, parseFrontMatter, resolveRecordPath } from "./ledger-record.mjs";
import { gitDirtyFiles } from "../lib/hook-utils.mjs";
import { readCommitFacts } from "./ledger-utils.mjs";
import { ledgerDir, readKit } from "../lib/kit-config.mjs";

// The checkout this run works on and what its `kit.json` says, set once by `init` before anything
// reads them. A plugin's scripts live in the plugin cache, so the root comes from the hook payload's
// `cwd` (or the shell's), never from this file's location: a worktree session's hook then works on
// the worktree, its ledger and its turns, as the source projects' hand-off to a worktree copy did.
export let ROOT = "";
export let KIT = readKit(".");
export let LEDGER_DIR = "";
/** The ledger folder as a repo-relative POSIX path, for messages. */
export let LEDGER_REL = "";
// Claude Code names a project's transcript folder after the slug of its working directory: every
// non-alphanumeric character becomes `-`, so `…/.claude/worktrees/x` is `…--claude-worktrees-x`.
export let PROJECT_SLUG = "";
export let TRANSCRIPT_DIR = "";

/** @param {string} root */
export function init(root) {
  ROOT = root;
  KIT = readKit(root);
  LEDGER_DIR = ledgerDir(root, KIT);
  LEDGER_REL = KIT.paths.ledger;
  PROJECT_SLUG = root.replace(/[^A-Za-z0-9]/g, "-");
  TRANSCRIPT_DIR = join(homedir(), ".claude", "projects", PROJECT_SLUG);
}

/** `git status` once per process, and only when a transcript needs it (globs or opaque commands). */
let dirtyCache = null;
export function dirtyFiles() {
  dirtyCache ??= gitDirtyFiles(ROOT);
  return dirtyCache;
}

/** Another tree's dirty files; a removed worktree has none, and its work is in git by now. */
export function dirtyFilesIn(root) {
  if (root === ROOT) return dirtyFiles();
  return existsSync(root) ? gitDirtyFiles(root) : new Set();
}

/**
 * Records are named by day + id so they sort chronologically in any file browser. A session whose
 * record was archived keeps writing there: one file per session, in either folder, never both.
 */
export function recordPath(record) {
  const name = `${record.started.slice(0, 10)}-${record.id.slice(0, 8)}.md`;
  return resolveRecordPath(LEDGER_DIR, name) ?? join(LEDGER_DIR, name);
}

/** A record's repo-relative POSIX path, as `--files`, `--record` and `--refresh` print it. */
export function recordRel(path) {
  return relative(ROOT, path).split("\\").join("/");
}

/** The records of the sessions whose id starts with `prefix`, newest first, in either folder. */
export function recordsFor(prefix) {
  return listRecords(LEDGER_DIR, { archive: true }).filter(({ name }) => name.slice(11).startsWith(prefix));
}

/**
 * Several sessions' Stop hooks can finish within the same second. A rename is atomic on every
 * platform Node supports, so a reader never sees a half-written file.
 */
export function writeFileAtomic(path, content) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, path);
}

/** @param {string} path */
export function readFrontMatter(path) {
  // A Windows clone with `core.autocrlf` checks records out with CRLF; the index must not lose them.
  return parseFrontMatter(readFileSync(path, "utf8").replace(/\r\n/g, "\n"), basename(path));
}

/** One `git log` pass per process (`readCommitFacts`), and only when a reader needs it. */
let commitFacts = null;
export const facts = () => (commitFacts ??= readCommitFacts(ROOT));
/** Newest commit time of a path, in seconds; the window's start when none falls inside it. */
export const lastCommitSec = (path) => facts().lastCommit.get(path) ?? facts().sinceSec;
