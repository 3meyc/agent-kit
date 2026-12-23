// The ledger's `INDEX.md` for `session-ledger`: built from the records, never edited or merged by hand,
// and the stamp that tells the generator's own text from someone's edit.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { latestEdits, openPaths } from "./ledger-claims.mjs";
import { listRecords } from "./ledger-record.mjs";
import { gitDirs } from "../lib/hook-utils.mjs";
import { dirtyFiles, lastCommitSec, LEDGER_DIR, LEDGER_REL, readFrontMatter, ROOT, writeFileAtomic } from "./ledger-state.mjs";

const INDEX_ROWS_MAX = 40;

const RECENT_SESSIONS_FOR_FILES = 6;

/**
 * The index's closing count line: the live records past the rows shown, and the archived ones;
 * empty when there is neither.
 * @param {number} older @param {number} archived
 */
function indexCountLine(older, archived) {
  const where = [
    older > 0 ? `${older} older records in this folder` : "",
    archived > 0
      ? `${archived} in archive/ (moved by \`session-ledger --archive\`; links by live path still resolve)`
      : "",
  ].filter(Boolean);
  return where.length ? `… ${where.join(", ")}.` : "";
}

export function renderIndex() {
  const { text, count } = buildIndex();
  writeFileAtomic(join(LEDGER_DIR, "INDEX.md"), text);
  stampIndex(text);
  return count;
}

/**
 * Where the hash of the index this checkout's generator last wrote is kept: the worktree's own git
 * folder, so no branch carries it and each worktree has its own. Null outside git.
 */
function indexStampFile() {
  const gitDir = gitDirs(ROOT)?.gitDir;
  return gitDir ? join(gitDir, "agent-kit", "ledger-index.sha256") : null;
}

/** The hash of the index text with CRLF read as LF, as `comparableIndex` reads it: a Windows checkout of the same text matches (T4). */
const sha256 = (text) => createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");

/** Record the hash of the index just written. Best effort: without it, `--check` falls back to the generator's output alone. */
function stampIndex(text) {
  const file = indexStampFile();
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${sha256(text)}\n`);
  } catch {
    // A read-only git folder: the stamp only spares a refused landing.
  }
}

/**
 * Whether INDEX.md is the generator's: what it writes now (`comparableIndex`), or, stale since, the
 * very text it last wrote here, untouched, as its stamp records (R1: a record edited after the
 * Stop, a title among them, leaves the index stale but no one's edit). A hand edit matches neither.
 * @returns {"now" | "stamp" | null}
 */
export function indexIsGenerated() {
  const file = join(LEDGER_DIR, "INDEX.md");
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  if (comparableIndex(text) === comparableIndex(buildIndex().text)) return "now";
  const stamp = readStamp(indexStampFile());
  return stamp && stamp === sha256(text) ? "stamp" : null;
}

/**
 * The stamp, or null when there is none or it cannot be read (no permission, a folder in its
 * place): an unreadable stamp is no stamp, never a crash that stops every commit's refresh (T1).
 * @param {string | null} file
 */
function readStamp(file) {
  try {
    return file ? readFileSync(file, "utf8").trim() || null : null;
  } catch {
    return null;
  }
}

/**
 * The index as `--check` compares it: the `uncommitted` flag dropped from each row's Flags cell,
 * since it alone is computed from git when the index is written, and a commit after the last Stop
 * changes it without anyone editing the file. Everything else comes from the records. Pure.
 * @param {string} text
 */
export function comparableIndex(text) {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      // Data rows only, which open with a date: the header and the separator stay as written (R3).
      if (!/^\| \d{4}-\d{2}-\d{2} \|.*\|$/.test(line)) return line;
      const cells = line.split(" | ");
      const last = cells.length - 1;
      cells[last] = cells[last].replace(/\|$/, "").split(" ").filter((word) => word && word !== "uncommitted").join(" ");
      return `${cells.join(" | ")}|`;
    })
    .join("\n");
}

/** The index text the generator writes now, and how many live records it lists. */
function buildIndex() {
  const all = listRecords(LEDGER_DIR, { archive: true });
  const records = all
    .filter((r) => !r.archived)
    .map(({ path }) => readFrontMatter(path))
    .filter(Boolean)
    .sort((a, b) => b.file.localeCompare(a.file));
  const archived = all.filter((r) => r.archived).length;

  const recentFiles = new Map();
  for (const record of records.slice(0, RECENT_SESSIONS_FOR_FILES)) {
    for (const path of record.editedPaths) recentFiles.set(path, (recentFiles.get(path) ?? 0) + 1);
  }
  const sharedRecently = [...recentFiles.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);

  const lines = [
    "# Session ledger",
    "",
    "Generated by the agent-kit `session` plugin (Stop hook `ledger-stop`). One record per Claude Code session;",
    "newest first. Read a record before touching the same files or reopening the same topic.",
    "A record's front matter and `## Files` list (each path with its last edit time) are computed; the session",
    "writes `title:`, `## Intent`, `## Decisions`, `## Next` and, at close-out, an optional `## Working together`,",
    "the hook preserves them. Nothing a commit",
    "changes is stored: commits come from `Session-Id` trailers and `uncommitted` from git, when read.",
    "Flags: `loose-end`, `deliberate-skip`, `temporary`, `deadline`, `follow-up` (only while a record has no",
    "`## Next`), `uncommitted` (computed), `continued`,",
    "`process-change` (edited hooks, commands, agents, skills, rules or MCP config),",
    "`secret-redacted` (something shaped like a key was replaced with `[redacted]` before writing).",
    "Committing in a shared working tree: `session-ledger --files <session-id>` lists",
    "the dirty files this session edited that no commit took since, through Edit/Write or shell commands",
    "(`(shell)` = the command named the path, `(shell, by mtime)` = written while a script or glob ran) —",
    "commit those with `git-commit-session` (or `/git commit`), never `git add -A`.",
    "",
    "| Date | Session | Prompt | Edits | Flags |",
    "| --- | --- | --- | ---: | --- |",
  ];
  const latest = latestEdits(records.map((r) => r.editedAt));
  const latestEdit = (path) => latest.get(path) ?? null;
  for (const r of records.slice(0, INDEX_ROWS_MAX)) {
    const prompt = r.label.replace(/\|/g, "\\|");
    lines.push(
      `| ${r.date} | [${r.id.slice(0, 8)}](${r.file}) | ${prompt} | ${r.editedCount} | ${flagsWhenRead(r, latestEdit).join(" ")} |`,
    );
  }
  const footer = indexCountLine(records.length - INDEX_ROWS_MAX, archived);
  if (footer) lines.push("", footer);
  if (sharedRecently.length) {
    lines.push("", `## Touched by more than one of the last ${RECENT_SESSIONS_FOR_FILES} sessions`, "");
    for (const [path, n] of sharedRecently) lines.push(`- ${path} (${n})`);
  }
  lines.push("");
  return { text: lines.join("\n"), count: records.length };
}

/**
 * A settled record's open paths; an older record keeps the `uncommitted` flag it stored.
 * @param {(path: string) => number | null} latestEdit newest edit per path over the records read together
 */
function flagsWhenRead(meta, latestEdit) {
  if (!meta.editedAt.size) return meta.flags;
  const files = [...meta.editedAt].map(([path, at]) => ({ path, at }));
  return openPaths(files, lastCommitSec, dirtyFiles(), latestEdit).length ? [...meta.flags, "uncommitted"] : meta.flags;
}

/**
 * `--index`: write `INDEX.md` again from the records on disk and nothing else, so `worktree-flow
 * regenerate` can settle a merge that conflicts on it: the index is computed, never merged (#93).
 */
export function runIndex(args) {
  if (!existsSync(LEDGER_DIR)) {
    console.error(`session-ledger --index: no ledger folder at ${LEDGER_REL}; nothing written`);
    process.exitCode = 1;
    return;
  }
  if (args.includes("--check")) {
    // Writes nothing: exit 0 when INDEX.md is the generator's (`indexIsGenerated`). Not even git's
    // own index file: the status reads behind the `uncommitted` flag take no optional lock (T6).
    process.env.GIT_OPTIONAL_LOCKS = "0";
    const how = indexIsGenerated();
    const said = { now: "is what the generator writes now", stamp: "is what the generator last wrote, untouched since" }[how];
    console.log(`session-ledger --index --check: ${LEDGER_REL}/INDEX.md ${said ?? "is not the generator's: someone edited it since the last Stop"}`);
    if (!how) process.exitCode = 1;
    return;
  }
  console.log(`session-ledger --index: ${LEDGER_REL}/INDEX.md written from ${renderIndex()} record(s)`);
}
