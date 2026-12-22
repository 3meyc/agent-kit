/**
 * UserPromptSubmit hook `codegraph-prompt`: hand the prompt to CodeGraph's own Claude Code hook,
 * `codegraph prompt-hook`, which adds CodeGraph context to a prompt about code structure.
 *
 * CodeGraph is a machine install and opt-in per repository (`codegraph init`). Without a
 * `.codegraph/` folder at or above the working folder, or without the `codegraph` CLI, this
 * returns at once and says nothing. While a settings file still holds a `codegraph prompt-hook`
 * entry (the user's own, written by hand or by an installer), this hook stands aside, so the
 * context is never added twice. Never blocks the prompt; a failure is one stderr line.
 *
 * CodeGraph runs in the session's working folder (its worktree check compares its own process
 * folder with the index root), and its answer is shaped by `codegraph-answer.mjs`: the full
 * source block only when the prompt names a matched symbol or file exactly, else one pointer line.
 *
 * The prompt CodeGraph sees is the user's own text: blocks the host wraps around it (a
 * `<system-reminder>` with the desktop app's worktree note, IDE selections, event notices) are
 * cut first, since their words matched unrelated symbols and pulled in pages of their source.
 *
 * Being the one hook that runs on every prompt, it also prints `kitBrokenHookLine` first while the
 * project's `kit.json` does not parse (#119), with or without CodeGraph.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDirectRun, readHookInput } from "../lib/hook-utils.mjs";
import { hookOff, kitBrokenHookLine, readKit, rootFor } from "../lib/kit-config.mjs";
import { sameWorktree, shapeAnswer } from "./codegraph-answer.mjs";
import { ownHookPresent, settingsFiles } from "./own-hooks.mjs";

export const HOOK_ID = "codegraph-prompt";
export const OWN_HOOK = /(?:^|[\s"'/\\])codegraph(?:\.cmd)?["']?\s+prompt-hook\b/;
const isWindows = process.platform === "win32";
const TIMEOUT_MS = 15_000;

/** Tags of blocks the host (CLI, desktop app, IDE) adds to a prompt; never the user's own words. */
export const HOST_BLOCKS = [
  "system-reminder",
  "ide_selection",
  "ide_opened_file",
  "ide_diagnostics",
  "side-sessions-event",
  "ci-monitor-event",
  "task-notification",
  "local-command-stdout",
  "local-command-stderr",
  "local-command-caveat",
  "command-name",
  "command-message",
];
const HOST_BLOCK = new RegExp(`<(${HOST_BLOCKS.join("|")})(?:\\s[^>]*)?>[\\s\\S]*?</\\1\\s*>`, "g");

/**
 * The user's own text of a prompt: every closed host block (`HOST_BLOCKS`) cut, the rest trimmed.
 * An opening tag with no closing one is left as written, since it may be the user's own text.
 * @param {string} prompt
 */
export function userText(prompt) {
  return prompt.replace(HOST_BLOCK, "").trim();
}

/**
 * The nearest folder at or above `dir` that holds a `.codegraph/` index, or null.
 * @param {unknown} dir @param {(path: string) => boolean} [exists]
 */
export function indexedRoot(dir, exists = existsSync) {
  if (typeof dir !== "string" || dir === "") return null;
  for (let current = resolve(dir); ; current = dirname(current)) {
    if (exists(join(current, ".codegraph"))) return current;
    if (dirname(current) === current) return null;
  }
}

/**
 * Run `codegraph prompt-hook` in `cwd` with `payload` on stdin; `.cmd` shims need a shell on Windows.
 * @param {string} payload @param {string} cwd
 */
function runCodegraph(payload, cwd) {
  const options = { input: payload, cwd, encoding: /** @type {const} */ ("utf8"), timeout: TIMEOUT_MS };
  return isWindows
    ? spawnSync("codegraph prompt-hook", { ...options, shell: true })
    : spawnSync("codegraph", ["prompt-hook"], options);
}

/**
 * CodeGraph's answer for this prompt (text for the hook's stdout), or "" when there is none.
 * @param {{ prompt?: unknown, cwd?: string }} input
 * @param {import("../lib/kit-config.mjs").Kit} config
 * @param {{ spawn?: (payload: string, cwd: string) => import("node:child_process").SpawnSyncReturns<string>, files?: string[], exists?: (path: string) => boolean, realpath?: (path: string) => string }} [deps]
 */
export function run(input, config, { spawn = runCodegraph, files, exists = existsSync, realpath } = {}) {
  if (hookOff(HOOK_ID, config)) return "";
  if (typeof input?.prompt !== "string") return "";
  const prompt = userText(input.prompt);
  if (prompt === "") return "";
  const cwd = input.cwd ?? process.cwd();
  const root = indexedRoot(cwd, exists);
  if (!root) return "";
  if (ownHookPresent(OWN_HOOK, files ?? settingsFiles(rootFor(cwd)))) return "";
  const result = spawn(JSON.stringify({ ...input, prompt }), resolve(cwd));
  if (result.error && /** @type {NodeJS.ErrnoException} */ (result.error).code === "ENOENT") return "";
  if (result.error) throw result.error;
  const stderr = String(result.stderr ?? "");
  if (result.status !== 0) {
    if (/not recognized|not found/i.test(stderr)) return "";
    throw new Error(stderr.trim().split(/\r?\n/)[0] || `codegraph prompt-hook exited ${result.status}`);
  }
  const same = sameWorktree(cwd, root, { exists, ...(realpath && { realpath }) });
  return shapeAnswer(String(result.stdout ?? ""), prompt, { sameWorktree: same });
}

if (isDirectRun(import.meta.url)) {
  const input = await readHookInput();
  const config = readKit(rootFor(input?.cwd));
  // Every prompt while kit.json does not parse, CodeGraph or not: the session-start line came
  // before a break made mid-session, and no other hook can say it on a turn of its own (#119).
  const broken = kitBrokenHookLine(config);
  let out = "";
  try {
    out = run(input, config);
  } catch (error) {
    console.error(`${HOOK_ID}: ${error instanceof Error ? error.message : error}`);
  }
  const text = [broken, out].filter(Boolean).join("\n\n");
  if (text) process.stdout.write(text);
}
