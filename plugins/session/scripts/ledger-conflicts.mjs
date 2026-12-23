// `session-ledger --conflicts`: which paths another session still claims, with this checkout's git facts
// behind the rules of `ledger-claims.mjs`.
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { collectClaims, familyTest, formatShared, landedElsewhere, parseCommitLog, sharedPaths } from "./ledger-claims.mjs";
import { listRecords } from "./ledger-record.mjs";
import { gitRaw, LARGE_OUTPUT } from "../lib/git.mjs";
import { gitDirtyFiles, parseWorktrees, transcriptDirs, transcriptRoot } from "../lib/hook-utils.mjs";
import { readHosts } from "./ledger-utils.mjs";
import { dirtyFiles, facts, KIT, lastCommitSec, LEDGER_DIR, readFrontMatter, ROOT, TRANSCRIPT_DIR } from "./ledger-state.mjs";
import { listTranscripts, parseQuietly, sessionTranscripts } from "./ledger-transcript.mjs";
import { ownHost } from "./ledger-write.mjs";

/**
 * Which of `paths` another session still claims (`collectClaims` has the rules). Prints one line per
 * shared path and sets exit code 2; exit 1 when git gave no status to check against. The calling
 * session's host and the sessions it hosts in this worktree claim nothing (`familyTest`): the
 * calling session looks up its own host first, so the note exists even before its first Stop.
 * @param {string[]} ownPrefixes @param {string[]} paths @param {Set<string>} allowed
 */
export function printConflicts(ownPrefixes, paths, allowed) {
  const dirty = dirtyFiles();
  // A commit has something dirty to take; an empty set means `git status` failed, and reading that
  // as "nothing shared" would let the commit through unchecked.
  if (dirty.size === 0) {
    console.error("session-ledger --conflicts: git status returned no changes; cannot check claims");
    process.exitCode = 1;
    return;
  }
  const records = [];
  for (const { name, path: file } of listRecords(LEDGER_DIR, { archive: true })) {
    const meta = readFrontMatter(file);
    if (!meta?.id) continue;
    records.push({ ...meta, day: name.slice(0, 10), mtimeMs: statSync(file).mtimeMs });
  }
  const parsed = new Map();
  const parse = (path, foreign = false) => {
    if (!parsed.has(path)) parsed.set(path, parseQuietly(path, { foreign }));
    return parsed.get(path);
  };
  const listed = (path, foreign = false) => ({
    id: basename(path, ".jsonl"),
    path,
    mtimeMs: statSync(path).mtimeMs,
    editedAt: () => parse(path, foreign)?.editedAt ?? null,
  });
  const transcripts = listTranscripts().map((path) => listed(path));
  /** @type {{ continues: Set<string>, branch: string | null }[]} */
  const ownRecords = [];
  // A committing session from another checkout: its edits here are what a later edit is judged by.
  for (const prefix of ownPrefixes) {
    const { paths: own, foreign } = sessionTranscripts(prefix, [TRANSCRIPT_DIR]);
    if (foreign) transcripts.push(...own.map((path) => listed(path, true)));
    for (const path of own) {
      const record = parse(path, foreign);
      if (record) ownRecords.push(record);
    }
    ownHost(prefix);
  }
  const claims = collectClaims({
    own: paths,
    ownPrefixes,
    now: Date.now(),
    transcripts,
    records,
    lastCommitSec,
    landed: landedTest(),
    dirty,
    family: familyTest(ownPrefixes, readHosts(ROOT), continuedHere(ownRecords, records, transcripts, parse)),
  });
  const shared = sharedPaths(paths, claims, dirty, allowed);
  for (const line of formatShared(shared)) console.log(line);
  if (shared.length) process.exitCode = 2;
}

/**
 * The earlier sessions the committing one continues (#107) that ran on its own branch: a fork,
 * rewind or continuation of the same conversation in this tree. An earlier session on another
 * branch worked elsewhere, so its claim stays. Its branch comes from its record, else its transcript;
 * one with neither known is taken as the same conversation's.
 * @param {{ continues: Set<string>, branch: string | null }[]} ownRecords the committing session's parsed transcripts
 * @param {{ id: string, branch?: string }[]} records @param {{ id: string, path: string }[]} transcripts
 * @param {(path: string) => { branch: string | null } | null} parse
 */
function continuedHere(ownRecords, records, transcripts, parse) {
  const here = new Set();
  for (const own of ownRecords) {
    const branch = own.branch ?? (gitText(["rev-parse", "--abbrev-ref", "HEAD"])?.trim() || null);
    for (const id of own.continues) {
      const listed = transcripts.find((transcript) => transcript.id === id);
      const earlierBranch =
        records.find((record) => record.id === id)?.branch ?? (listed ? parse(listed.path)?.branch : null) ?? null;
      if (earlierBranch === null || branch === null || earlierBranch === branch) here.add(id);
    }
  }
  return here;
}

/** Git output, or null when the command fails. */
const gitText = (args) => gitRaw(args, ROOT, LARGE_OUTPUT);

/**
 * `landedElsewhere` with this checkout's git facts: its branch, the sessions with a commit outside
 * both `HEAD` and the base branch (one log of the `Session-Id` trailers on every ref but those),
 * the worktrees and their branches, each session's tree from its transcript, and each tree's dirty
 * files. Work that landed in the base branch after this branch was cut from it is landed too: its
 * session's edits sit in another tree, which the dirty test still reads (#83). Read on the first
 * record that gets that far; a git failure keeps every claim, since dropping one on a missing fact
 * would let a shared path through unasked.
 */
function landedTest() {
  let git;
  const load = () => {
    // The base branch, local and as last fetched; a ref that does not exist would fail the log.
    const bases = [`refs/heads/${KIT.baseBranch}`, `refs/remotes/origin/${KIT.baseBranch}`].filter(
      (ref) => gitText(["rev-parse", "--verify", "--quiet", ref]) !== null,
    );
    const outside = gitText([
      "log",
      "--all",
      "--not",
      "HEAD",
      ...bases,
      "--format=%x00%h 0%x09%(trailers:key=Session-Id,valueonly,separator=%x2C)",
    ]);
    const porcelain = gitText(["worktree", "list", "--porcelain"]);
    if (outside === null || porcelain === null) return null;
    const worktrees = parseWorktrees(porcelain).filter((tree) => tree.path);
    const trees = new Set(worktrees.map((tree) => treeKey(tree.path)));
    const byBranch = new Map(worktrees.filter((tree) => tree.branch).map((tree) => [tree.branch, tree.path]));
    // The main checkout's project folder holds every worktree session's transcripts beside its own.
    const main = worktrees.find((tree) => tree.main)?.path ?? ROOT;
    const transcripts = transcriptsById(transcriptDirs(main));
    const treeOf = new Map();
    const dirtyByTree = new Map();
    const stateOf = new Map();
    return {
      // #116: a session with no `Session-Id` commit, or whose branch was squash-merged, is judged
      // by its branch.
      branchState: (branch) => {
        if (!stateOf.has(branch)) {
          const ref = `refs/heads/${branch}`;
          const into = ["HEAD", ...bases];
          let state = "open";
          if (gitText(["rev-parse", "--verify", "--quiet", ref]) === null) state = "gone";
          else if (into.some((target) => gitText(["merge-base", "--is-ancestor", ref, target]) !== null)) state = "merged";
          else if (into.some((target) => contentIn(ref, target))) state = "contained";
          stateOf.set(branch, state);
        }
        return stateOf.get(branch);
      },
      currentBranch: gitText(["rev-parse", "--abbrev-ref", "HEAD"])?.trim() || null,
      hasCommits: (id) => facts().commitsBySession.has(id),
      unmerged: new Set(parseCommitLog(outside).commitsBySession.keys()),
      sessionTree: (id) => {
        if (!treeOf.has(id)) {
          const transcript = transcripts.get(id);
          treeOf.set(id, transcript ? transcriptRoot(transcript, main) : null);
        }
        return treeOf.get(id);
      },
      branchTree: (branch) => byBranch.get(branch) ?? null,
      dirtyIn: (tree) => {
        const key = treeKey(tree);
        if (!dirtyByTree.has(key)) {
          // A tree that is no longer a worktree holds nothing; a status that fails says nothing.
          const dirty = trees.has(key) ? gitDirtyFiles(tree, { nullOnError: true }) : new Set();
          dirtyByTree.set(key, dirty);
        }
        return dirtyByTree.get(key);
      },
    };
  };
  return (record, path) => {
    if (git === undefined) git = load();
    return git !== null && landedElsewhere(record, path, git);
  };
}

/**
 * Whether `ref`'s content is already in `target`: merging it would leave `target`'s tree as it is,
 * as after a squash merge, whose commits share no hash with the branch's. A conflict, or a git older
 * than 2.38 without `merge-tree --write-tree`, answers no, which keeps the claim. The merge writes
 * only tree objects, never a ref or the working tree.
 * @param {string} ref @param {string} target
 */
function contentIn(ref, target) {
  const merged = gitText(["merge-tree", "--write-tree", target, ref])?.split("\n")[0].trim();
  const own = gitText(["rev-parse", `${target}^{tree}`])?.trim();
  return Boolean(merged && own && merged === own);
}

/**
 * One spelling per tree. Git for Windows prints `C:/…` where `join` gives `C:\…`, and git prints
 * the real path where a transcript's `cwd` may go through a symlink.
 * @param {string} path
 */
function treeKey(path) {
  const full = existsSync(path) ? realpathSync.native(path) : resolve(path);
  return process.platform === "win32" ? full.toLowerCase() : full;
}

/** Transcript path by session id, unsorted: `listTranscripts` stats every file to order them. */
function transcriptsById(dirs) {
  const byId = new Map();
  for (const dir of dirs) {
    for (const name of readdirSync(dir)) {
      if (name.endsWith(".jsonl")) byId.set(basename(name, ".jsonl"), join(dir, name));
    }
  }
  return byId;
}
