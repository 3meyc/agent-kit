/**
 * PreToolUse duty `rtk-rewrite`: hand a shell call to RTK's own Claude Code hook,
 * `rtk hook claude`, and pass its answer on.
 *
 * RTK rewrites a command it has a filter for (`git status` → `rtk git status`) so its output
 * reaches the agent compressed. It answers `permissionDecision: "allow"` only for a command the
 * user's own permission rules already allow, so the rewrite never widens what runs unasked.
 *
 * RTK is a machine install. Without the `rtk` binary this returns at once and says nothing. RTK's
 * installer (`rtk init -g`) writes the same hook into `~/.claude/settings.json`, with the matcher
 * `Bash` only, so PowerShell calls skip it; the kit's entry matches both shells. While a settings
 * file still holds an `rtk hook claude` entry, this duty stands aside, so RTK never runs twice.
 *
 * When RTK leaves a piped command raw (`pnpm exec vitest run 2>&1 | tail -20`: RTK rewrites a
 * producer inside a pipe only for a few safe consumers), and the pipe only trims the output
 * (`tail`, `head`, `grep`, `rg`, `cut`, `less`), this duty asks `rtk rewrite` about the first
 * stage alone. If RTK would rewrite that, the call still runs as written, and the agent gets
 * one context line naming the bare form to run next time (#103). One extra `rtk` spawn, only for a
 * raw command with a pipe. Skipped for a git stage in a `.claude/worktrees/` checkout, where RTK
 * leaves git alone on purpose (rtk-ai/rtk#3864), so the hint would be wrong.
 *
 * Runs in-process from the dispatcher `shell-pre.mjs`, which prints the returned output.
 */
import { spawnSync } from "node:child_process";
import { sep } from "node:path";
import { SHELL_TOOLS } from "../lib/hook-utils.mjs";
import { hookOff, rootFor } from "../lib/kit-config.mjs";
import { commandName, shellCommandWords } from "../lib/shell-edits.mjs";
import { ownHookPresent, settingsFiles } from "./own-hooks.mjs";

export const HOOK_ID = "rtk-rewrite";
export const OWN_HOOK = /(?:^|[\s"'/\\])rtk(?:\.exe)?["']?\s+hook\s+claude\b/;
const TIMEOUT_MS = 10_000;

/**
 * The text before the first pipe of a command that runs outside quotes, `$(…)`, backticks and
 * braces, with a trailing `2>&1` cut, and the first word after that pipe; null without such a pipe,
 * or with a here-doc. `||` is no pipe; `|&` is one. Pure.
 * @param {string} command
 * @returns {{ stage: string, consumer: string } | null}
 */
export function firstPipeStage(command) {
  if (/<<-?\s*['"]?\w/.test(command)) return null;
  let quote = null;
  let depth = 0;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\\") i += 1;
    else if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "|" && depth === 0) {
      // `>|` is a clobbering redirect, not a pipe.
      if (command[i - 1] === ">") continue;
      if (command[i + 1] === "|") {
        i += 1;
        continue;
      }
      const stage = command.slice(0, i).replace(/\s*2>&1\s*$/, "").trim();
      const consumer = command.slice(i + (command[i + 1] === "&" ? 2 : 1)).trim().split(/\s+/)[0] ?? "";
      return stage && consumer ? { stage, consumer } : null;
    }
  }
  return null;
}

/**
 * Consumers that only cut or filter what they read, where running the producer bare loses nothing
 * the agent needs. A pipe into anything else (`git apply`, `xargs`, `jq`, `wc -l`) is the command's
 * meaning, and running it bare would break it.
 */
const TRIMMING_CONSUMERS = new Set(["tail", "head", "grep", "egrep", "fgrep", "rg", "cut", "less", "more"]);

/** Whether `cwd` lies in a linked worktree under `.claude/worktrees/`. @param {string} cwd */
const inClaudeWorktree = (cwd) => `${cwd}${sep}`.replaceAll("\\", "/").includes("/.claude/worktrees/");

/**
 * The hint for a raw piped command whose first stage RTK would rewrite run bare, or null. Pure but
 * for `spawn`.
 * @param {string} command @param {string} cwd @param {typeof spawnSync} spawn
 * @returns {string | null}
 */
export function pipeHint(command, cwd, spawn) {
  const split = firstPipeStage(command);
  if (!split || !TRIMMING_CONSUMERS.has(commandName(split.consumer))) return null;
  if (inClaudeWorktree(cwd) && shellCommandWords(split.stage).some((words) => commandName(words[0]) === "git")) return null;
  const result = spawn("rtk", ["rewrite", "--", split.stage], { encoding: "utf8", timeout: TIMEOUT_MS });
  // 0: rewritten and allowed, 3: rewritten, approval left to the host; anything else is no rewrite.
  if (result.error || (result.status !== 0 && result.status !== 3)) return null;
  const rewritten = String(result.stdout ?? "").trim();
  if (!rewritten || rewritten === split.stage) return null;
  return `${HOOK_ID}: RTK left this command raw because of \`| ${split.consumer}\`. Run bare, \`${split.stage}\` reaches RTK as \`${rewritten}\`: next time run it without the pipe.`;
}

/**
 * RTK's hook output for this shell call, or null when RTK has nothing to say or does not run here.
 * @param {{ tool_name?: string, tool_input?: { command?: unknown }, cwd?: string }} input
 * @param {import("../lib/kit-config.mjs").Kit} config
 * @param {{ spawn?: typeof spawnSync, files?: string[] }} [deps]
 * @returns {Record<string, unknown> | null}
 */
export function run(input, config, { spawn = spawnSync, files } = {}) {
  if (hookOff(HOOK_ID, config)) return null;
  if (!SHELL_TOOLS.has(input?.tool_name ?? "")) return null;
  if (typeof input.tool_input?.command !== "string" || input.tool_input.command.trim() === "") return null;
  if (ownHookPresent(OWN_HOOK, files ?? settingsFiles(rootFor(input.cwd)))) return null;
  const result = spawn("rtk", ["hook", "claude"], { input: JSON.stringify(input), encoding: "utf8", timeout: TIMEOUT_MS });
  if (result.error && /** @type {NodeJS.ErrnoException} */ (result.error).code === "ENOENT") return null;
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(String(result.stderr ?? "").trim().split(/\r?\n/)[0] || `rtk hook claude exited ${result.status}`);
  }
  const out = String(result.stdout ?? "").trim();
  if (out) return JSON.parse(out);
  const hint = pipeHint(input.tool_input.command, typeof input.cwd === "string" ? input.cwd : process.cwd(), spawn);
  return hint ? { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: hint } } : null;
}
