/**
 * PreToolUse duty `secret-scan`: run gitleaks before an agent's `git commit` and `git push`, and
 * refuse the call (permission decision `deny`) when it finds a secret, naming each finding (#99).
 *
 * - `git commit`: the staged changes (`gitleaks git --pre-commit --staged`) of the checkout holding
 *   the call's cwd. Not yet staged when the hook runs, so not scanned here: a file the same command
 *   stages (`git add x && git commit`, `git commit -a`, `git commit <paths>`), and another checkout
 *   (`git -C other commit`). The push scan is the net for the first three.
 * - `git push`: every commit of `HEAD` no remote has yet (`--log-opts "HEAD --not --remotes"`), what
 *   a push of the current branch sends. A push of another branch, `--all` or `--tags` sends commits
 *   this does not read; every local branch is not scanned, since a secret in an unrelated branch
 *   would then refuse this push. Both scans read the checkout holding the call's cwd, so `git -C
 *   other push` is not scanned for `other`.
 *
 * Secrets are redacted in the reason. A false positive goes in `.gitleaksignore` or gets a
 * `gitleaks:allow` comment, as gitleaks documents. Without gitleaks on PATH the duty does nothing;
 * session start's tools note names it as missing. A scan that fails or times out lets the call run
 * with one context line saying it was not scanned. `secret-scan` in `kit.json` `hooks.off` turns it
 * off. Unlike the other shell duties, this one refuses: a pushed secret cannot be taken back.
 *
 * Runs in-process from the dispatcher `shell-pre.mjs`, which prints the returned output.
 */
import { spawnSync } from "node:child_process";
import { SHELL_TOOLS } from "../lib/hook-utils.mjs";
import { checkoutRoot, hookOff } from "../lib/kit-config.mjs";
import { commandName, shellCommandWords } from "../lib/shell-edits.mjs";

export const HOOK_ID = "secret-scan";
const TIMEOUT_MS = 20_000;
const MAX_NAMED = 5;
const GIT_VALUE_OPTIONS = /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/;

/**
 * Which of `commit` and `push` the command runs, in order, once each. Pure.
 * @param {string} command @param {boolean} [powershell]
 * @returns {Array<"commit" | "push">}
 */
export function gitActions(command, powershell = false) {
  const found = [];
  for (const words of shellCommandWords(command, { powershell })) {
    if (commandName(words[0]) !== "git") continue;
    let i = 1;
    while (i < words.length && words[i].startsWith("-")) i += GIT_VALUE_OPTIONS.test(words[i]) ? 2 : 1;
    const sub = words[i];
    if ((sub === "commit" || sub === "push") && !found.includes(sub)) found.push(sub);
  }
  return found;
}

/** The gitleaks arguments for one action. @param {"commit" | "push"} action */
export function gitleaksArgs(action) {
  const scope = action === "commit" ? ["--pre-commit", "--staged"] : ["--log-opts", "HEAD --not --remotes"];
  return ["git", ...scope, "--redact", "--no-banner", "--log-level", "error", "--report-format", "json", "--report-path", "-", "--exit-code", "1", "."];
}

/**
 * One line per finding of a gitleaks JSON report. Pure.
 * @param {string} report
 * @returns {string[]}
 */
export function findingLines(report) {
  let findings;
  try {
    findings = JSON.parse(report);
  } catch {
    return [];
  }
  if (!Array.isArray(findings)) return [];
  return findings.map((item) => {
    const commit = typeof item.Commit === "string" && item.Commit ? ` in commit ${item.Commit.slice(0, 8)}` : "";
    return `${item.RuleID ?? "secret"} at ${item.File ?? "?"}:${item.StartLine ?? "?"}${commit}`;
  });
}

/**
 * The hook output for one shell call, or null.
 * @param {{ tool_name?: string, tool_input?: { command?: unknown }, cwd?: string }} input
 * @param {import("../lib/kit-config.mjs").Kit} config
 * @param {{ spawn?: typeof spawnSync }} [deps]
 * @returns {Record<string, unknown> | null}
 */
export function run(input, config, { spawn = spawnSync } = {}) {
  if (hookOff(HOOK_ID, config)) return null;
  if (!SHELL_TOOLS.has(input?.tool_name ?? "")) return null;
  const command = input.tool_input?.command;
  if (typeof command !== "string") return null;
  const actions = gitActions(command, input.tool_name === "PowerShell");
  if (actions.length === 0) return null;
  const root = checkoutRoot(typeof input.cwd === "string" ? input.cwd : process.cwd());
  if (!root) return null;
  const found = [];
  const unscanned = [];
  // One budget for every scan of the call, so a commit and a push together stay well inside the
  // dispatcher's 60 s hook timeout, past which every duty's answer, a refusal included, is lost.
  const deadline = Date.now() + TIMEOUT_MS;
  for (const action of actions) {
    const left = deadline - Date.now();
    if (left < 1000) {
      unscanned.push(`${action} (no time left)`);
      continue;
    }
    const result = spawn("gitleaks", gitleaksArgs(action), { cwd: root, encoding: "utf8", timeout: left, maxBuffer: 16 * 1024 * 1024 });
    if (result.error && /** @type {NodeJS.ErrnoException} */ (result.error).code === "ENOENT") return null;
    if (result.status === 0) continue;
    const lines = result.status === 1 ? findingLines(String(result.stdout ?? "")) : [];
    if (lines.length > 0) found.push(...lines.map((line) => [action, line]));
    else unscanned.push(`${action} (${result.error?.message ?? (String(result.stderr ?? "").trim().split(/\r?\n/)[0] || `exit ${result.status}`)})`);
  }
  if (found.length > 0) {
    const named = found.slice(0, MAX_NAMED).map(([action, line]) => `${line} (${action})`).join("; ");
    const more = found.length > MAX_NAMED ? `; and ${found.length - MAX_NAMED} more` : "";
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `${HOOK_ID}: gitleaks found ${found.length} possible secret(s) in what this would send: ${named}${more}. Take the secret out (for a push, out of the commit too), or mark a false positive in .gitleaksignore or with a gitleaks:allow comment; tell the user what was found.`,
      },
    };
  }
  if (unscanned.length > 0) {
    return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: `${HOOK_ID}: gitleaks could not scan ${unscanned.join(", ")}; this call goes unscanned.` } };
  }
  return null;
}
