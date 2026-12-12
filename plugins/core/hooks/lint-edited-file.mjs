/**
 * PostToolUse hook `lint-edited-file`: lint the file an Edit/Write/MultiEdit call just changed.
 *
 * The commands come from `kit.json` `lintOnEdit`, one rule or a list of rules:
 *
 *   "lintOnEdit": { "command": "pnpm exec eslint --no-warn-ignored {file}", "match": ["*.ts", "*.svelte"] }
 *   "lintOnEdit": [
 *     { "command": "pnpm exec eslint --no-warn-ignored {file}", "match": ["src/**"] },
 *     { "command": "pnpm run i18n:check", "match": ["src/locales/*.json"] }
 *   ]
 *
 * `{file}` is replaced by the repo-relative path, quoted; without it the path is appended. `match`
 * holds globs over the repo-relative path (a pattern without `/` matches the basename anywhere);
 * left out, the rule takes every edited file inside the repo. Every rule that matches runs, in the
 * listed order, and a failing one does not stop the next. No `lintOnEdit`: the hook does nothing.
 *
 * A failing rule after an edit reaches the agent as context next to the tool result, not as a
 * blocking error: the file may be in the state between two edits (an import renamed before its
 * use, props changed in the next file), which the next edit removes. The failure is noted for the
 * session, and an edit after which that rule passes clears the note. When the agent ends its turn
 * (`lint-edited-file.mjs stop`, the Stop hook) every noted rule runs again on the final state; one
 * that still fails exits 2, so the agent goes on and fixes it. A second stop with no edit between
 * ends the turn: the failure was shown, and blocking again would loop.
 *
 * Each command runs from the root of the checkout that holds the edited file, through the shell,
 * with the hook's own timeout as the only limit. That checkout, not the session's project, gives the
 * root: in a worktree nested under the main checkout (`.claude/worktrees/…`) the session's project
 * is the outer checkout, and paths relative to it never match the globs. The notes live in the
 * plugin's data folder (`lint-on-edit/<session id>/`), else the system temp folder.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { EDIT_TOOLS, isDirectRun, readHookInput, repoRelativePath } from "../lib/hook-utils.mjs";
import { checkoutRoot, hookOff, lintOnEdit, readKit, rootFor } from "../lib/kit-config.mjs";
import { matchesAny, withFile } from "../src/lint-match.mjs";

export const HOOK_ID = "lint-edited-file";
const MAX_OUTPUT = 4000;

/**
 * The checkout the edited file belongs to; without a file path, the one holding the payload's cwd.
 * @param {Record<string, any>} input
 */
export function lintRootFor(input) {
  const edited = editedAbsolutePath(input);
  return (edited && checkoutRoot(dirname(edited))) || rootFor(input?.cwd ?? process.cwd());
}

/** The edited file as an absolute path, or null. @param {Record<string, any>} input */
function editedAbsolutePath(input) {
  const filePath = input?.tool_input?.file_path;
  if (typeof filePath !== "string" || filePath === "") return null;
  return isAbsolute(filePath) ? filePath : resolve(input?.cwd ?? process.cwd(), filePath);
}

/** The real path (symlinks resolved, Windows 8.3 short names expanded as git does), else `path`. @param {string} path */
function realOrSame(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * The shell commands to run for this payload, in rule order; empty when there is nothing to lint.
 * @param {Record<string, any>} input @param {import("../lib/kit-config.mjs").Kit | Record<string, any>} config @param {string} root
 * @returns {Array<{ file: string, command: string }>}
 */
export function lintCommandsFor(input, config, root) {
  if (hookOff(HOOK_ID, config)) return [];
  if (!EDIT_TOOLS.has(input?.tool_name ?? "")) return [];
  const rules = lintOnEdit(config);
  if (rules.length === 0) return [];
  const edited = editedAbsolutePath(input);
  if (edited === null) return [];
  // git prints the resolved top level (/private/var on macOS) while the payload may hold a symlinked path.
  const file = repoRelativePath(realOrSame(edited), root, realOrSame(root));
  if (file === null || !existsSync(resolve(root, file))) return [];
  return rules.filter((rule) => matchesAny(file, rule.match)).map((rule) => ({ file, command: withFile(rule.command, file) }));
}

/** Run one lint command; the failure text, or null when it passed. @param {{ file: string, command: string }} target @param {string} root */
function runLint(target, root) {
  const result = spawnSync(target.command, { cwd: root, encoding: "utf8", shell: true });
  if (result.status === 0) return null;
  let output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  if (result.error) output = `${output}\n${result.error.message}`.trim();
  if (output.length > MAX_OUTPUT) output = `${output.slice(0, MAX_OUTPUT)}\n… (${output.length - MAX_OUTPUT} more characters)`;
  return `lint failed for ${target.file} (\`${target.command}\`):\n${output}`;
}

/** The marker a blocking stop leaves; any edit removes it. */
const BLOCKED = ".blocked";

/**
 * The folder of this session's noted failures. @param {Record<string, any>} input
 * @param {string} [base] the plugin's data folder, else the system temp folder
 */
export function notesDir(input, base = process.env.CLAUDE_PLUGIN_DATA || join(tmpdir(), "agent-kit")) {
  const session = String(input?.session_id || "no-session").replace(/[^\w.-]/g, "_");
  return join(base, "lint-on-edit", session);
}

/** One note per rule and file, so parallel edits never write the same file. @param {string} root @param {string} command */
const noteName = (root, command) => `${createHash("sha1").update(`${root}\n${command}`).digest("hex").slice(0, 16)}.json`;

/** The context a failure after an edit adds next to the tool result. Pure. @param {string[]} failures */
export function betweenEditsText(failures) {
  return [
    ...failures,
    "",
    `${HOOK_ID}: this is the file right after this edit, which may be a state between two edits; if a following edit completes the change, carry on. These rules run again when you end the turn, and a failure still there stops the turn.`,
  ].join("\n\n");
}

/** PostToolUse: lint the edited file, note what fails and clear what passes. @param {Record<string, any>} input */
export async function main(input, { dir = notesDir(input) } = {}) {
  let failures;
  try {
    const root = lintRootFor(input);
    const targets = lintCommandsFor(input, readKit(root), root);
    if (EDIT_TOOLS.has(input?.tool_name ?? "")) rmSync(join(dir, BLOCKED), { force: true });
    failures = [];
    for (const target of targets) {
      const failure = runLint(target, root);
      const note = join(dir, noteName(root, target.command));
      if (failure === null) rmSync(note, { force: true });
      else {
        failures.push(failure);
        mkdirSync(dir, { recursive: true });
        writeFileSync(note, JSON.stringify({ root, ...target }));
      }
    }
  } catch (error) {
    // A hook fault (a bad `match` glob, say) is one stderr line, never a stack trace on every edit.
    console.error(`${HOOK_ID}: ${error instanceof Error ? error.message : error}`);
    return;
  }
  if (failures.length === 0) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: betweenEditsText(failures) } }));
}

/**
 * Stop: run every noted rule again on the final state; exit 2 with what still fails, once per run
 * of edits. A rule whose file is gone, or whose checkout now lists the hook in `hooks.off`, is dropped.
 * @param {Record<string, any>} input
 */
export async function stop(input, { dir = notesDir(input) } = {}) {
  let failures;
  try {
    if (!existsSync(dir)) return;
    failures = [];
    for (const name of readdirSync(dir).filter((entry) => entry.endsWith(".json"))) {
      const note = join(dir, name);
      const { root, file, command } = JSON.parse(readFileSync(note, "utf8"));
      const failure = existsSync(resolve(root, file)) && !hookOff(HOOK_ID, readKit(root)) ? runLint({ file, command }, root) : null;
      if (failure === null) rmSync(note, { force: true });
      else failures.push(failure);
    }
    // Shown once already and nothing edited since: let the turn end.
    if (failures.length === 0 || existsSync(join(dir, BLOCKED))) return void rmSync(dir, { recursive: true, force: true });
    writeFileSync(join(dir, BLOCKED), "");
  } catch (error) {
    console.error(`${HOOK_ID}: ${error instanceof Error ? error.message : error}`);
    return;
  }
  console.error(`${HOOK_ID}: lint still fails on the final state of files edited this turn:\n\n${failures.join("\n\n")}\n\nFix them, or say why they stay; ending the turn again without an edit lets it end.`);
  process.exit(2);
}

if (isDirectRun(import.meta.url)) {
  const input = await readHookInput();
  await (process.argv[2] === "stop" ? stop(input) : main(input));
}
