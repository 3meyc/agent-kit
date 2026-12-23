// `worktree-flow remove`: delete a clean worktree whose commits are all in its base, never losing a
// ledger line the base lacks.
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { gitOut, gitResult as git } from "../lib/git.mjs";
import { CODEGRAPH_FILES } from "../lib/kit-config.mjs";
import { collect, fail, uncommittedNote, usage } from "./worktree-facts.mjs";

/** A ledger line without the `(done <stamp>) ` mark `session-ledger --done` puts after its item number. */
const undone = (line) => line.replace(/^(\s*(?:[-*]|\d+\.)\s+)\(done [^)]*\)\s*/, "$1");

/**
 * The lines of a worktree's ledger record that the base's copy lacks: none when the base holds
 * every line as written, or as an item it has since marked done. Blank lines and trailing spaces
 * do not count. Pure. @param {string} record @param {string | null} baseCopy @returns {string[]}
 */
export function missingFromBase(record, baseCopy) {
  const lines = (text) => text.replace(/\r\n/g, "\n").split("\n").map((line) => line.trimEnd()).filter(Boolean);
  const held = new Set(baseCopy === null ? [] : lines(baseCopy).flatMap((line) => [line, undone(line)]));
  return lines(record).filter((line) => !held.has(line));
}

/**
 * Each uncommitted ledger record of a worktree, against the copy `holder` (the branch it landed
 * in) has: the lines the base lacks. A deleted record loses nothing.
 * @param {{ path: string, ledgerEntries: Array<{ code: string, path: string }> }} tree @param {string} holder
 */
function ledgerAgainstBase(tree, holder) {
  return tree.ledgerEntries.map((entry) => {
    if (entry.code.includes("D")) return { path: entry.path, missing: [] };
    const file = join(tree.path, entry.path);
    const record = existsSync(file) ? readFileSync(file, "utf8") : "";
    const shown = git(["show", `${holder}:${entry.path}`], tree.path);
    return { path: entry.path, missing: missingFromBase(record, shown.ok ? shown.out : null) };
  });
}

/**
 * One folder however it is spelled: git prints real, long paths, while a caller may name a worktree
 * through a symlink, a Windows 8.3 short name (`C:\Users\RUNNER~1`) or another letter case.
 * @param {string} path
 */
function pathKey(path) {
  const full = existsSync(path) ? realpathSync.native(path) : resolve(path);
  return process.platform === "win32" ? full.toLowerCase() : full;
}

/**
 * Why git would refuse to remove the worktree at `path` even once the kit's files are gone, or "":
 * it is locked, it holds a submodule, or `.codegraph/` holds an ignored file CodeGraph does not
 * write, which turns untracked when CodeGraph's `.gitignore` goes. Asked before anything is
 * cleared, so a refused removal clears nothing (K2.3). @param {string} path @param {string} cwd
 */
function removalBlocker(path, cwd) {
  const listed = gitOut(["worktree", "list", "--porcelain"], cwd) ?? "";
  const block = listed.split(/\n\s*\n/).find((lines) => lines.split("\n").some((line) => line.startsWith("worktree ") && pathKey(line.slice(9)) === pathKey(path)));
  if (block && /^locked\b/m.test(block)) return "it is locked (git worktree unlock first)";
  // git refuses a worktree holding a populated gitlink (mode 160000 with a .git in its folder),
  // whether or not a .gitmodules names it; a gitlink not checked out is an empty folder (N4).
  const staged = (gitOut(["ls-files", "--stage", "-z"], path) ?? "").split("\0").filter((line) => line.startsWith("160000 "));
  const populated = staged.map((line) => line.split("\t")[1]).filter((link) => link && existsSync(join(path, link, ".git")));
  if (populated.length) return `it holds a submodule or nested repository (${populated.join(", ")}), which git does not remove`;
  const ignored = (gitOut(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ".codegraph"], path) ?? "").split("\0").filter(Boolean);
  const foreign = ignored.filter((file) => !CODEGRAPH_FILES.includes(file));
  if (foreign.length) return `.codegraph/ holds files CodeGraph does not write: ${foreign.join(", ")}`;
  return "";
}

/**
 * Clear the files the kit's hooks wrote into a worktree, so `git worktree remove` needs no --force:
 * CodeGraph's named files (`CODEGRAPH_FILES`, untracked or ignored) and then `.codegraph/` itself
 * when that leaves it empty; the hook's ledger index, restored from HEAD or deleted when untracked.
 * Nothing else is touched. Pushes each path it clears into `cleared`, and returns it. @param {string} path
 * @param {Array<{ code: string, path: string }>} entries `kitEntries` from `dirtyCounts` @param {string[]} [cleared]
 */
function clearKitWritten(path, entries, cleared = []) {
  for (const file of CODEGRAPH_FILES) {
    const abs = join(path, file);
    const tracked = gitOut(["ls-files", "--", file], path);
    if (existsSync(abs) && !tracked) {
      rmSync(abs, { force: true });
      cleared.push(file);
    }
  }
  const folder = join(path, ".codegraph");
  if (existsSync(folder) && readdirSync(folder).length === 0) rmSync(folder, { recursive: true, force: true });
  for (const entry of entries.filter((e) => !e.path.startsWith(".codegraph/"))) {
    if (entry.code === "??") rmSync(join(path, entry.path), { force: true });
    else {
      const restored = git(["checkout", "HEAD", "--", entry.path], path);
      if (!restored.ok) throw new Error(restored.err);
    }
    cleared.push(entry.path);
  }
  return cleared;
}

export function cmdRemove({ args, flags, cwd }) {
  usage(args, "remove <worktree path | branch>");
  const wanted = pathKey(resolve(cwd, args[0]));
  const target = collect(cwd).find((tree) => tree.branch === args[0] || pathKey(tree.path) === wanted);
  if (!target) fail(`no worktree at or on "${args[0]}"`);
  // Named, with the way out, as land names them (R3).
  const blocking = target.dirty > 0 ? `; uncommitted: ${uncommittedNote({ ...target, ledgerEntries: [] })}` : "";
  if (!target.removable) fail(`refusing to remove ${target.path}: ${target.verdict}${blocking}`);
  const dropLedger = target.dirtyLedger > 0;
  // The branch the work landed in, as the verdict names it: its copy of a record decides whether dropping it loses anything.
  const holder = target.landedIn && (!target.base || target.ahead !== 0) ? target.landedIn : target.base;
  const records = dropLedger ? ledgerAgainstBase(target, holder) : [];
  const lacking = records.filter((record) => record.missing.length > 0);
  if (lacking.length > 0 && !flags.has("--drop-ledger")) {
    const shown = lacking.map((record) => `${record.path}, lines ${holder} lacks:\n${record.missing.slice(0, 5).map((line) => `  ${line}`).join("\n")}${record.missing.length > 5 ? `\n  … ${record.missing.length - 5} more` : ""}`);
    fail(`${target.path} holds uncommitted ledger record(s) with lines ${holder} lacks; commit them there, or pass --drop-ledger to lose them:\n${shown.join("\n")}`);
  }
  // The kit's own files go first, so git's check still stands for anything else, written since
  // `collect()` or held in a submodule: only a dropped ledger record takes --force (J3).
  const blocker = removalBlocker(target.path, cwd);
  if (blocker) fail(`refusing to remove ${target.path}: ${blocker}; nothing cleared`);
  // Filled as it goes, so a failure midway still names what was already cleared (N4).
  const cleared = [];
  try {
    clearKitWritten(target.path, target.kitEntries, cleared);
  } catch (error) {
    const done = cleared.length ? `; cleared before it stopped: ${cleared.join(", ")}` : "; nothing cleared";
    fail(`could not clear the kit's own files in ${target.path}: ${error instanceof Error ? error.message : error}${done}`);
  }
  if (cleared.length) console.log(`cleared: ${cleared.join(", ")} (written by the kit's hooks)`);
  const removed = git(["worktree", "remove", ...(dropLedger ? ["--force"] : []), target.path], cwd);
  if (!removed.ok) fail(removed.err);
  for (const record of records) {
    console.log(record.missing.length ? `dropped ${record.path}: ${record.missing.length} line(s) ${holder} lacks, on --drop-ledger` : `dropped ${record.path}: ${holder} holds every line of it`);
  }
  if (!target.branch) return console.log(`removed ${target.path}`);
  // Every commit of the branch is in its base (removable says so), so deleting it loses nothing.
  const dropped = git(["branch", "-D", target.branch], cwd);
  return console.log(
    `removed ${target.path}${dropped.ok ? ` and branch ${target.branch}` : `; branch ${target.branch} kept: ${dropped.err}`}`,
  );
}
