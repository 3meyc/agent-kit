/**
 * PreToolUse duty `shell-guard`: the shell calls that need the user's yes, and the one that needs a
 * word to the agent. The owner's decision of 2026-12-19:
 *
 * 1. **Ask** (permission decision `ask`, never `deny`) before a kill by pattern — `pkill`,
 *    `killall`, `taskkill /IM`, PowerShell `Stop-Process -Name`, a `kill` fed by `pgrep`/`pidof`,
 *    `Get-Process <name> | Stop-Process`, also inside `bash -c "…"` — since a pattern also hits other
 *    worktrees' and sessions' processes (core rule Shell 6), and before a force push (`git push
 *    --force`, `-f`, `--force-with-lease`, `--force-if-includes`, a `+refspec`), which rewrites a
 *    remote branch. The user answers in Claude Code's own permission prompt.
 * 2. **Note** (`additionalContext`, the call runs) when a one-liner writes a file git does not ignore inside the
 *    working tree itself — a redirect, `tee`, `sed -i`, `perl -i`, `Set-Content`/`Out-File`, a write
 *    call in `node -e`/`python -c` (`shellWriteTargets(...).edits`): such an edit shows the user no
 *    diff, so the note names Edit and Write (#101). A tool that owns its output (`prettier
 *    --write`, `pnpm add`, a script) is not named, and nothing outside the tree, under `.git/` or
 *    ignored by git (a generated report) is.
 *
 * One switch: `shell-guard` in `kit.json` `hooks.off` turns off both. Claude Code combines
 * PreToolUse decisions as deny > defer > ask > allow, and so does the dispatcher across its duties,
 * so RTK's rewrite of the same call still applies under the ask. How an `ask` from a hook behaves in
 * `bypassPermissions` mode or a non-interactive `-p` run is not stated in the hooks reference and
 * not verified here.
 *
 * Runs in-process from the dispatcher `shell-pre.mjs`, which prints the returned output.
 */
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { SHELL_TOOLS } from "../lib/hook-utils.mjs";
import { checkoutRoot, hookOff } from "../lib/kit-config.mjs";
import { commandName, shellCommandWords, shellWriteTargets } from "../lib/shell-edits.mjs";

export const HOOK_ID = "shell-guard";

const KILL_BY_NAME = new Set(["pkill", "killall"]);
const PS_STOP = new Set(["stop-process", "spps"]);

/**
 * Why the command kills processes by pattern, or null. Pure.
 * @param {string[]} words one simple command, unwrapped @param {boolean} powershell
 */
export function killByPattern(words, powershell) {
  const name = commandName(words[0]);
  const args = words.slice(1);
  if (KILL_BY_NAME.has(name)) return `\`${name}\``;
  // Git Bash turns `/IM` into a path, so it is written `//IM` there.
  if (name === "taskkill" && args.some((arg) => /^(?:\/{1,2}|-)im$/i.test(arg))) return "`taskkill /IM`";
  if ((PS_STOP.has(name) || (powershell && name === "kill")) && args.some((arg) => /^-(?:n|na|nam|name|processname)(?::|$)/i.test(arg))) {
    return "`Stop-Process -Name`";
  }
  return null;
}

/** git's own options before the subcommand that take a value. */
const GIT_VALUE_OPTIONS = /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/;

/**
 * Whether the command is a force push. Pure.
 * @param {string[]} words one simple command, unwrapped
 */
export function forcePush(words) {
  if (commandName(words[0]) !== "git") return false;
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) i += GIT_VALUE_OPTIONS.test(words[i]) ? 2 : 1;
  if (words[i] !== "push") return false;
  const args = words.slice(i + 1);
  for (let j = 0; j < args.length; j += 1) {
    const arg = args[j];
    if (arg === "--") continue;
    // A push option's or repo's value is no refspec: `-o +ci.skip`.
    if (/^(-o|--push-option|--repo|--receive-pack|--exec)$/.test(arg)) {
      j += 1;
      continue;
    }
    if (/^--force(?:-with-lease(?:=.*)?|-if-includes)?$/.test(arg)) return true;
    // A short-option cluster: `-f`, `-uf`; `-o` takes the rest of the cluster as its value.
    if (/^-[a-zA-Z]+$/.test(arg) && /^-[^o]*f/.test(arg)) return true;
    if (!arg.startsWith("-") && arg.startsWith("+")) return true;
  }
  return false;
}

/**
 * The repo-relative POSIX paths among `edits` that lie in the checkout `root`, outside `.git/`. Pure.
 * @param {string[]} edits absolute paths @param {string} root
 */
export function repoEdits(edits, root) {
  const paths = [];
  for (const path of edits) {
    const rel = relative(root, path);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
    const posix = rel.split(sep).join("/");
    if (posix === ".git" || posix.startsWith(".git/") || posix.split("/").includes("node_modules")) continue;
    paths.push(posix);
  }
  return paths;
}

/**
 * `paths` without the ones git ignores in `root`: a generated report (`oxlint > report.json`) is
 * not a repository file whose diff the user would review. One `git check-ignore` call, made only
 * when there is something to name; git missing or failing keeps every path.
 * @param {string[]} paths repo-relative @param {string} root @param {typeof spawnSync} [spawn]
 */
export function notIgnored(paths, root, spawn = spawnSync) {
  if (paths.length === 0) return paths;
  const result = spawn("git", ["check-ignore", "-z", "--stdin"], { cwd: root, input: `${paths.join("\0")}\0`, encoding: "utf8" });
  // 0: some ignored, 1: none ignored; anything else is an error.
  if (result.error || (result.status !== 0 && result.status !== 1)) return paths;
  const ignored = new Set(String(result.stdout ?? "").split("\0").filter(Boolean));
  return paths.filter((path) => !ignored.has(path));
}

const MAX_NAMED = 3;
const INNER_SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
/** A name lookup feeding a kill: `$(pgrep …)`, `` `pidof …` ``, `pgrep … | xargs kill`. */
const PID_LOOKUP = /\$\(\s*(?:pgrep|pidof)\b|`\s*(?:pgrep|pidof)\b|\b(?:pgrep|pidof)\b[^;&|]*\|\s*xargs\s+(?:-\S+\s+)*kill\b/;

/**
 * The reasons to ask about one command line: each simple command, the string a `bash -c` runs
 * (one level down), and a `kill` fed by a name lookup (`kill $(pgrep -f vite)`, `pgrep x | xargs
 * kill`, PowerShell `Get-Process node | Stop-Process`). Pure.
 * @param {string} command @param {boolean} powershell @param {number} [depth]
 * @returns {string[]}
 */
export function askReasons(command, powershell, depth = 0) {
  const asks = [];
  const killReason = (what) => `${what} kills every process whose name matches, other worktrees' and sessions' too; stop the one you started by its PID instead`;
  for (const words of shellCommandWords(command, { powershell })) {
    const kill = killByPattern(words, powershell);
    if (kill) asks.push(killReason(kill));
    if (forcePush(words)) asks.push("a force push rewrites the remote branch's history");
    const name = commandName(words[0]);
    // `-c`, also clustered (`-lc`, `-ec`): the next word is the script.
    const at = words.findIndex((word, i) => i > 0 && /^-[a-zA-Z]*c$/.test(word));
    if (depth === 0 && INNER_SHELLS.has(name) && at > 0 && words[at + 1]) asks.push(...askReasons(words[at + 1], false, 1));
    if (name === "kill" && PID_LOOKUP.test(command)) asks.push(killReason("`kill` of what `pgrep` or `pidof` matched"));
    if (!kill && (PS_STOP.has(name) || (powershell && name === "kill")) && /\b(?:get-process|gps)\b/i.test(command) && !words.some((word) => /^-(?:id|inputobject)(?::|$)/i.test(word))) {
      asks.push(killReason("`Stop-Process` fed by `Get-Process`"));
    }
  }
  return asks;
}

/** The real path, as `checkoutRoot` gives the root, else `path`. @param {string} path */
function realOrSame(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * The hook output for one shell call, or null.
 * @param {{ tool_name?: string, tool_input?: { command?: unknown }, cwd?: string }} input
 * @param {import("../lib/kit-config.mjs").Kit} config
 * @returns {Record<string, unknown> | null}
 */
export function run(input, config) {
  if (hookOff(HOOK_ID, config)) return null;
  if (!SHELL_TOOLS.has(input?.tool_name ?? "")) return null;
  const command = input.tool_input?.command;
  if (typeof command !== "string" || command.trim() === "") return null;
  const powershell = input.tool_name === "PowerShell";
  const asks = askReasons(command, powershell);
  // The root is a real path, so the targets must be too (a symlinked cwd, macOS /var).
  const cwd = realOrSame(typeof input.cwd === "string" ? input.cwd : process.cwd());
  const root = checkoutRoot(cwd);
  const edits = root ? notIgnored(repoEdits(shellWriteTargets(command, { cwd, powershell }).edits, root), root) : [];
  if (asks.length === 0 && edits.length === 0) return null;
  /** @type {Record<string, unknown>} */
  const output = { hookEventName: "PreToolUse" };
  if (asks.length > 0) {
    output.permissionDecision = "ask";
    output.permissionDecisionReason = `${HOOK_ID}: ${[...new Set(asks)].join("; ")}.`;
  }
  if (edits.length > 0) {
    const named = edits.slice(0, MAX_NAMED).map((path) => `\`${path}\``).join(", ");
    const more = edits.length > MAX_NAMED ? ` and ${edits.length - MAX_NAMED} more` : "";
    output.additionalContext = `${HOOK_ID}: this command writes ${named}${more} from the shell, which shows the user no diff. Edit repository files with Edit or Write; a mechanical replacement across many files may stay in the shell.`;
  }
  return { hookSpecificOutput: output };
}
