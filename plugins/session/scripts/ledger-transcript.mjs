// A Claude Code transcript read into a session's facts for `session-ledger`: prompts, answers, files
// touched by tools and by shell commands, commits, flags. A JSONL walk, no model involved. Also where a
// session's transcripts are found on this machine.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { conversationText } from "./ledger-text.mjs";
import { SUMMARIZER_MARKER } from "./ledger-summarize.mjs";
import { isInCheckout, isProcessPath, readTranscriptLines, transcriptCwd, transcriptRoot } from "../lib/hook-utils.mjs";
import { createShellEditTracker, readShellDeletions } from "./ledger-utils.mjs";
import { inLedger, kitWritten } from "../lib/kit-config.mjs";
import { dirtyFilesIn, KIT, PROJECT_SLUG, ROOT, TRANSCRIPT_DIR } from "./ledger-state.mjs";

/**
 * Phrases in a closing message that mark something the next session should know about.
 * Matched case-insensitively against the last assistant messages of the session.
 *
 * These record what the assistant *said*, which is all a phrase match can know. `uncommitted` used
 * to live here and was wrong as often as right — it fired on "nothing is committed" long after the
 * work had been committed. Anything checkable belongs below, against the thing itself.
 */
const FLAG_PATTERNS = [
  ["loose-end", /loose end/i],
  ["deliberate-skip", /deliberately|left out|out of scope/i],
  ["temporary", /temporar/i],
  ["deadline", /week or two|in a week|revisit (in|after)/i],
  ["follow-up", /follow-up|follow up later|todo/i],
];

/** Paths in tool calls are absolute and OS-specific; the record wants them repo-relative. */
function relPath(raw, root = ROOT) {
  const normalized = String(raw).replace(/\\/g, "/");
  const rootNorm = root.replace(/\\/g, "/");
  if (normalized.toLowerCase().startsWith(rootNorm.toLowerCase())) {
    return normalized.slice(rootNorm.length).replace(/^\//, "");
  }
  const home = homedir().replace(/\\/g, "/");
  if (normalized.toLowerCase().startsWith(home.toLowerCase())) return `~${normalized.slice(home.length)}`;
  return normalized;
}

/**
 * A path a session from another checkout wrote, relative to `root` as a POSIX path, or null when it
 * lies outside `root` or in a worktree nested under it. Its folder is compared as a real path too:
 * the session may name it through a symlink (macOS `/var`, a Windows 8.3 name) while `root` comes
 * from git.
 * @param {unknown} raw @param {string} root
 */
function pathInCheckout(raw, root) {
  const file = resolve(String(raw));
  const candidates = [file];
  try {
    candidates.push(join(realpathSync.native(dirname(file)), basename(file)));
  } catch {
    // Its folder is gone: only the path as written can match.
  }
  const inside = candidates.find((path) => isInCheckout(path, root) && relative(root, path) !== "");
  return inside === undefined ? null : relative(root, inside).split("\\").join("/");
}

/**
 * Scratch files belong to the session, not to the project; the record is for the latter.
 *
 * Hook output is excluded for the same reason. A backfill writes dozens of ledger records, and
 * attributing them to the session turns its file list into a log of the recorder recording itself. What the session actually changed is the
 * *input* — a hook, a rule, a command — and `PROCESS_PATHS` still flags that as `process-change`.
 */
function isNoisePath(path) {
  // kitWritten: an untracked `.codegraph/` changes while a script runs, so `(shell, by mtime)`
  // would claim it; a file the repo tracks there is the project's and stays attributable.
  return /scratchpad|\/tool-results\//.test(path) || inLedger(path, KIT) || (kitWritten(path, KIT, true) && !isTracked(path));
}

/** Whether git tracks `path` in this checkout (one `ls-files` call, made only for a kit-written path). */
function isTracked(path) {
  return spawnSync("git", ["ls-files", "--error-unmatch", "--", path], { cwd: ROOT, encoding: "utf8" }).status === 0;
}

/**
 * AskUserQuestion answers arrive as `"question"="answer"` pairs inside a sentence.
 * A rejected question has no pair and is reported as unanswered.
 * @param {string} text
 */
function parseAnswers(text) {
  const pairs = [];
  for (const match of text.matchAll(/"([^"]{3,}?)"="([^"]*?)"(?=, "|\. |\.$|$)/g)) {
    pairs.push({ question: match[1], answer: match[2] });
  }
  return pairs;
}

/**
 * A history-changing git command in command position (start, or after `&&`, `;`, `||`, `|`, `(`,
 * or a newline) and before any heredoc. A heredoc body that merely mentions `git commit` — an agent
 * prompt, a doc — is not a commit, and its output must not be read for a commit hash.
 * @param {string} command
 */
function isCommitCommand(command) {
  const beforeHeredoc = command.split(/<<-?\s*['"]?\w/)[0];
  return /(?:^|[;&|(\n])\s*git (commit|rebase --continue|cherry-pick --continue|merge)\b/.test(beforeHeredoc);
}

/**
 * @param {string} transcriptPath
 * @param {string} [root] The checkout the session ran in: this one, or for `--refresh` and
 *   `--transcript` the worktree `transcriptRoot` names, so its turns and paths read as it saw them.
 * @param {{ foreign?: boolean }} [options] `foreign`: the session ran in another checkout (another
 *   repository, or a tree this one is not) and wrote files in `root` by absolute path. Its turns are
 *   all read, but only its Edit/Write paths inside `root` count: its shell commands ran elsewhere,
 *   so neither the paths they name nor their run windows say anything about this tree.
 * @returns {ReturnType<typeof emptyRecord> | null}
 */
export function parseTranscript(transcriptPath, root = ROOT, { foreign = false } = {}) {
  const state = {
    root,
    foreign,
    record: emptyRecord(basename(transcriptPath, ".jsonl")),
    toolUseById: new Map(),
    commitCalls: new Set(),
    closingTexts: [],
    /** @type {Map<string, { count: number, lastAt: string, via: "edit" | "shell" | "mtime" }>} */
    edited: new Map(),
    shell: createShellEditTracker(),
    // The summarizer's own `claude -p` session: never a record.
    summarizer: false,
    /** A line with this session's own id was read: copied lines after it are no fork prefix. */
    ownLineSeen: false,
  };

  // A foreign session's sub-agents ran beside it, so its own tree decides which of their files count.
  const linesRoot = foreign ? (transcriptCwd(transcriptPath) ?? root) : root;
  for (const line of readTranscriptLines(transcriptPath, linesRoot)) {
    const entry = parseTranscriptLine(line);
    if (entry) readEntry(state, entry);
    if (state.summarizer) return null;
  }

  if (state.record.prompts.length === 0) return null;
  if (!foreign) mergeShellEdits(state, transcriptPath);
  return finishRecord(state);
}

function parseTranscriptLine(line) {
  if (!line) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function readEntry(state, entry) {
  const { record } = state;
  // A side chat opens as a copy of its parent's transcript under a new id, and the copied lines
  // keep the parent's sessionId: that history is the parent's work, so the fork must not claim it.
  // Sub-agent lines carry their parent's id, which is this file's, and stay. The ids of those
  // copied lines, before this session's first own line, are the conversation it continues (#107).
  if (entry.sessionId && entry.sessionId !== record.id) {
    if (!state.ownLineSeen) record.continues.add(entry.sessionId);
    return;
  }
  if (entry.sessionId) state.ownLineSeen = true;
  noteEntryTime(record, entry);
  // A turn run from another tree is that tree's work, recorded by the hook that runs there. A
  // session that enters a worktree and later leaves it (or removes it) would otherwise have this
  // checkout's hook rewrite the worktree's merged record: the last branch seen, paths prefixed
  // with `.claude/worktrees/<name>/`, and flags lost because those paths match no rule.
  if (!state.foreign && typeof entry.cwd === "string" && !isInCheckout(entry.cwd, state.root)) return;
  noteEntryBranch(record, entry);
  if (entry.isCompactSummary) record.compactions += 1;
  readMessage(state, entry);
}

function noteEntryTime(record, entry) {
  if (!entry.timestamp) return;
  record.started ??= entry.timestamp;
  // Sub-agent files are read after the parent's, so the last line read is not the last in time.
  if (!record.ended || entry.timestamp > record.ended) record.ended = entry.timestamp;
}

/** A detached `HEAD` after a named branch is the worktree being removed, not the session's branch. */
function noteEntryBranch(record, entry) {
  if (entry.gitBranch && !entry.isSidechain && (entry.gitBranch !== "HEAD" || !record.branch))
    record.branch = entry.gitBranch;
}

function readMessage(state, entry) {
  const message = entry.message;
  if (!message) return;
  const content = messageBlocks(message);
  if (entry.type === "user") readUserBlocks(state, entry, content);
  else if (entry.type === "assistant") readAssistantBlocks(state, entry, message, content);
}

function messageBlocks(message) {
  if (Array.isArray(message.content)) return message.content;
  return typeof message.content === "string" ? [{ type: "text", text: message.content }] : [];
}

function readUserBlocks(state, entry, content) {
  for (const block of content) {
    // The summarizer's session is no record: stop at its marker, as reading on could throw.
    if (state.summarizer) return;
    if (block.type === "text" && !entry.isMeta && !entry.isSidechain) readPrompt(state, block.text, entry.timestamp);
    else if (block.type === "tool_result") readToolResult(state, block, entry);
  }
}

function readPrompt(state, raw, at) {
  const text = conversationText(raw);
  if (!text || text.startsWith("[Request interrupted")) return;
  if (/^This session is being continued from a previous conversation/.test(text)) {
    state.record.continued = true;
    // The summary names the earlier conversation's transcript file: that session is this one's past.
    const earlier = text.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl/);
    if (earlier && earlier[1] !== state.record.id) state.record.continues.add(earlier[1]);
    return;
  }
  if (text.includes(SUMMARIZER_MARKER)) {
    state.summarizer = true;
    return;
  }
  state.record.prompts.push(text);
  if (at && at > (state.record.lastPromptAt ?? "")) state.record.lastPromptAt = at;
}

function readToolResult(state, block, entry) {
  state.shell.onToolResult(block, entry);
  const toolName = state.toolUseById.get(block.tool_use_id);
  const text = typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "");
  if (toolName === "AskUserQuestion") recordAnswers(state.record, text);
  else if (state.commitCalls.has(block.tool_use_id)) recordCommit(state, block.tool_use_id, text);
}

function recordAnswers(record, text) {
  const answers = parseAnswers(text);
  if (answers.length === 0) record.decisions.push({ question: null, answer: "(question rejected or unanswered)" });
  else record.decisions.push(...answers);
}

/**
 * A plain `git commit` proves itself by the `[branch hash]` line. Whether a path is still this
 * session's work is no longer read from here: git answers it per path.
 */
function recordCommit(state, toolUseId, text) {
  const hash = text.match(/\[[^\]\s]+ (?:\(root-commit\) )?([0-9a-f]{7,40})\]/);
  if (hash) state.record.commits.push(hash[1]);
  state.commitCalls.delete(toolUseId);
}

function readAssistantBlocks(state, entry, message, content) {
  noteModel(state.record, message);
  for (const block of content) {
    if (block.type === "text" && !entry.isSidechain && block.text.trim()) keepClosingText(state, block.text);
    if (block.type === "tool_use") readToolUse(state, block, entry);
  }
}

function noteModel(record, message) {
  if (message.model && !message.model.startsWith("<")) record.models.add(message.model);
}

function keepClosingText(state, text) {
  state.closingTexts.push(text);
  if (state.closingTexts.length > 2) state.closingTexts.shift();
}

function readToolUse(state, block, entry) {
  state.toolUseById.set(block.id, block.name);
  state.record.toolCalls += 1;
  const input = block.input ?? {};
  noteRecap(state.record, block, input, entry);
  noteToolEdit(state, block, input, entry);
  const command = String(input.command ?? "");
  if (state.shell.onToolUse(block, entry) && isCommitCommand(command)) state.commitCalls.add(block.id);
}

/**
 * The desktop app's wrap-up box: the session's own account of what is true and what is left,
 * written every turn. The latest one stands in for an Intent and a Next nobody wrote.
 */
function noteRecap(record, block, input, entry) {
  if (block.name !== "mcp__ccd_turn__wrap_up" || typeof input.recap !== "string" || !input.recap.trim()) return;
  const at = entry.timestamp ?? "";
  if (record.recap && at < record.recap.at) return;
  record.recap = { at, recap: input.recap, ask: typeof input.ask === "string" ? input.ask : null };
}

const EDIT_TOOL_NAMES = new Set(["Edit", "Write", "MultiEdit"]);

function noteToolEdit(state, block, input, entry) {
  if (!EDIT_TOOL_NAMES.has(block.name) || !input.file_path) return;
  const path = state.foreign ? pathInCheckout(input.file_path, state.root) : relPath(input.file_path, state.root);
  if (path === null) return;
  if (/[\\/]memory[\\/]/.test(String(input.file_path))) state.record.memoryFiles.add(basename(path));
  else if (inLedger(path, KIT)) noteLedgerEdit(state.record.ledgerEditedAt, path, entry.timestamp);
  else if (!isNoisePath(path)) countToolEdit(state.edited, path, entry.timestamp);
}

/** A ledger file the session wrote itself: kept out of its edited work, but its own to commit. */
function noteLedgerEdit(ledgerEditedAt, path, timestamp) {
  if (timestamp && timestamp > (ledgerEditedAt.get(path) ?? "")) ledgerEditedAt.set(path, timestamp);
}

function countToolEdit(edited, path, timestamp) {
  const seen = edited.get(path) ?? { count: 0, lastAt: "" };
  // The latest time, not the last read: sub-agent lines follow the parent's.
  const at = timestamp && timestamp > seen.lastAt ? timestamp : seen.lastAt;
  edited.set(path, { count: seen.count + 1, lastAt: at, via: "edit" });
}

/** Shell-made edits join the Edit/Write ones; a tool edit stays the firmer attribution. */
function mergeShellEdits(state, transcriptPath) {
  const { root, edited } = state;
  const deletions = readShellDeletions(transcriptPath);
  for (const [path, meta] of state.shell.resolve({
    dirty: () => dirtyFilesIn(root),
    endedAt: state.record.ended,
    root,
    relativeTo: root,
    deletions,
  })) {
    if (isNoisePath(path)) continue;
    const seen = edited.get(path);
    if (!seen) edited.set(path, { count: 1, lastAt: meta.at, via: meta.via });
    else if (meta.at > seen.lastAt) seen.lastAt = meta.at;
  }
}

function finishRecord(state) {
  const { record, edited, closingTexts } = state;
  record.edited = [...edited.entries()].sort((a, b) => b[1].count - a[1].count).map(([path]) => path);
  record.editedVia = new Map([...edited.entries()].map(([path, meta]) => [path, meta.via]));
  record.editedAt = new Map([...edited.entries()].map(([path, meta]) => [path, meta.lastAt]));
  record.closing = closingTexts.at(-1) ?? "";
  const flagSource = closingTexts.join("\n");
  record.phraseFlags = FLAG_PATTERNS.filter(([, pattern]) => pattern.test(flagSource)).map(([name]) => name);
  // Facts that stay true once true. Whether work is still uncommitted changes with every commit, so
  // readers compute it from git instead (`ledger-claims.mjs`).
  if (record.edited.some((path) => isProcessPath(path))) record.flags.push("process-change");
  if (record.continued) record.flags.unshift("continued");
  // A prompt after the last recap answered its question: no open item at commit time (#111).
  if (record.recap && record.lastPromptAt && record.lastPromptAt > record.recap.at) record.recap.answered = true;
  return record;
}

function emptyRecord(id) {
  return {
    id,
    started: null,
    ended: null,
    branch: null,
    continued: false,
    /** @type {Set<string>} earlier sessions this conversation continues (a fork's copied lines, a continuation summary); never rendered */
    continues: new Set(),
    compactions: 0,
    prompts: [],
    decisions: [],
    edited: [],
    /** @type {Map<string, "edit" | "shell" | "mtime">} */
    editedVia: new Map(),
    /** @type {Map<string, string>} last edit time of every edited path; stored with `## Files` */
    editedAt: new Map(),
    /** @type {Map<string, string>} ledger files written with Edit/Write and when; for `--files` only, never rendered */
    ledgerEditedAt: new Map(),
    /** Matched against the closing message, so they change every turn; rendered only without a Next. */
    phraseFlags: [],
    memoryFiles: new Set(),
    /** @type {{ at: string, recap: string, ask: string | null, answered?: boolean } | null} the last `wrap_up` call; `answered` once a prompt followed it */
    recap: null,
    /** @type {string | null} timestamp of the newest prompt the user typed */
    lastPromptAt: null,
    commits: [],
    models: new Set(),
    toolCalls: 0,
    closing: "",
    flags: [],
  };
}

/** A one-word prompt with nothing edited is a probe, not a session worth a record. */
export function isTrivial(record) {
  return record.edited.length === 0 && record.decisions.length === 0 && record.prompts.join(" ").length < 40;
}

/**
 * A session's transcripts: in `dirs`, this checkout's own project folders, else in any project
 * folder on this machine — a session started in another repository that wrote files here by
 * absolute path (#55). Session ids are unique, so a prefix names one session wherever its folder
 * is. This checkout's folder family (its own and its worktrees') is not searched again: a worktree
 * session found there would read as foreign and hide its records here.
 * @param {string} prefix @param {string[]} dirs
 * @returns {{ paths: string[], foreign: boolean }}
 */
export function sessionTranscripts(prefix, dirs) {
  const own = listTranscripts(dirs).filter((path) => basename(path).startsWith(prefix));
  if (own.length > 0) return { paths: own, foreign: false };
  const family = (name) => name === PROJECT_SLUG || name.startsWith(`${PROJECT_SLUG}--claude-worktrees-`);
  const elsewhere = projectFolders()
    .filter((dir) => !family(basename(dir)))
    .flatMap((dir) =>
      readdirSync(dir)
        .filter((name) => name.startsWith(prefix) && name.endsWith(".jsonl"))
        .map((name) => join(dir, name)),
    );
  return { paths: elsewhere, foreign: elsewhere.length > 0 };
}

/**
 * Every Claude Code project folder on this machine: under `~/.claude/projects`, where this script
 * reads its own, and under `CLAUDE_CONFIG_DIR/projects` when that is set.
 */
function projectFolders() {
  const bases = new Set([join(homedir(), ".claude", "projects")]);
  if (process.env.CLAUDE_CONFIG_DIR) bases.add(join(resolve(process.env.CLAUDE_CONFIG_DIR), "projects"));
  return [...bases]
    .filter((base) => existsSync(base))
    .flatMap((base) =>
      readdirSync(base, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(base, entry.name)),
    );
}

/** @param {string} transcriptPath @param {{ foreign?: boolean }} [options] */
export function parseQuietly(transcriptPath, options = {}) {
  try {
    return parseTranscript(transcriptPath, ROOT, options);
  } catch (error) {
    if (process.env.LEDGER_DEBUG) console.error(error);
    return null;
  }
}

/**
 * The tree a transcript is parsed against. One in this checkout's own folder is this checkout's
 * session, even where it moved into a worktree (that tree records its own turns); one in a
 * worktree's folder is that worktree's, whose record lands here when its branch does.
 * @param {string} transcriptPath
 */
export function rootOf(transcriptPath) {
  return basename(dirname(transcriptPath)) === PROJECT_SLUG ? ROOT : transcriptRoot(transcriptPath, ROOT);
}

export function listTranscripts(dirs = [TRANSCRIPT_DIR]) {
  return dirs
    .filter((dir) => existsSync(dir))
    .flatMap((dir) =>
      readdirSync(dir)
        .filter((name) => name.endsWith(".jsonl"))
        .map((name) => join(dir, name)),
    )
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
}
