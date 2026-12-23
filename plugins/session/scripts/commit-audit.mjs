// The project's `commands.commitAudit` on a commit `git-commit-session` just made: whether it holds code,
// the command with the committed paths in it, and its output cut to the last lines.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { kit, top } from "./commit-repo.mjs";

/** Paths that are never code: the ledger and plain documentation. A commit of only these skips the audit. */
const DOC_FILE = /\.(?:md|mdx|markdown|txt|rst|adoc)$/i;
export const AUDIT_TIMEOUT_MS = 120_000;
const MAX_AUDIT_LINES = 20;

/**
 * Whether a commit holds code, so `commands.commitAudit` has something to look at: any committed
 * path outside the ledger folder that is not a plain documentation file. Pure, so it can be tested.
 * @param {string[]} paths repo-relative @param {string} [ledger] `kit.json` `paths.ledger`
 */
export function holdsCode(paths, ledger = ".claude/ledger") {
  return paths.some((path) => !path.startsWith(`${ledger}/`) && !DOC_FILE.test(path));
}

/**
 * The last `max` non-empty lines of an audit's output, with a count of what was cut. Pure.
 * @param {string} output @param {number} [max]
 */
export function auditTail(output, max = MAX_AUDIT_LINES) {
  const lines = String(output).split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length <= max) return lines;
  return [`… ${lines.length - max} earlier line(s) cut`, ...lines.slice(-max)];
}

/** One shell word for a path: POSIX single quotes, or double quotes on Windows. Pure. @param {string} path */
export function quotePath(path, platform = process.platform) {
  if (/^[A-Za-z0-9_./:@%+=-]+$/.test(path)) return path;
  return platform === "win32" ? `"${path}"` : `'${path.replaceAll("'", `'\\''`)}'`;
}

/**
 * `commands.commitAudit` with `{files}` replaced by the committed paths, each quoted and separated
 * by spaces. A command without the placeholder is returned as it is. Pure.
 * @param {string} command @param {string[]} paths @param {string} [platform]
 */
export function auditCommand(command, paths, platform = process.platform) {
  if (!command.includes("{files}")) return command;
  return command.replaceAll("{files}", paths.map((path) => quotePath(path, platform)).join(" "));
}

/**
 * The project's `kit.json` `commands.commitAudit` on the commit just made, from the repository
 * root, through the shell (it is the project's own command line). The committed paths reach it two
 * ways, for an audit that should report only findings in them (the working tree may hold other
 * sessions' changes): `{files}` in the command is replaced by them, quoted, and `KIT_COMMIT_PATHS`
 * holds them one per line. Reported under a `commit-audit:` line, never in the exit code. Skipped
 * when the project sets no such command or the commit holds no code.
 * @param {string[]} paths the committed paths
 */
export function auditCommit(paths) {
  const configured = kit.commands.commitAudit;
  if (!configured || !holdsCode(paths, kit.paths.ledger)) return;
  const command = auditCommand(configured, paths);
  const started = Date.now();
  const run = spawnSync(command, {
    cwd: top,
    shell: true,
    encoding: "utf8",
    timeout: AUDIT_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, KIT_COMMIT_PATHS: paths.join("\n") },
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (run.error) {
    const why = run.error.code === "ETIMEDOUT" ? `timed out after ${AUDIT_TIMEOUT_MS / 1000} s` : run.error.message;
    console.log(`commit-audit: ${configured} did not finish (${why}); this commit was not audited`);
    return;
  }
  // The shell's "command not found": the tool is not installed on this machine. sh says 127;
  // cmd.exe, which `shell: true` runs on Windows, exits 1 or 9009, so there a failed run asks
  // `where` whether the command's first word exists at all.
  if (run.status === 127 || (process.platform === "win32" && run.status !== 0 && missingOnWindows(command))) {
    console.log(`commit-audit: ${configured} is not installed here; this commit was not audited`);
    return;
  }
  console.log(`commit-audit: ${configured} (exit ${run.status}, ${seconds} s)`);
  for (const line of auditTail(`${run.stdout ?? ""}${run.stderr ?? ""}`)) console.log(`  ${line}`);
}

/**
 * Whether a command line's program is missing on Windows: its first word (unquoted) is neither an
 * existing path nor found by `where`. Asked only after a failed run, so a present tool costs nothing.
 * @param {string} command
 */
function missingOnWindows(command) {
  const first = command.trim().match(/^"([^"]+)"|^(\S+)/);
  const program = first?.[1] ?? first?.[2];
  if (!program) return false;
  if (/[\\/]/.test(program)) return !existsSync(resolve(top, program));
  return spawnSync("where", [program], { encoding: "utf8" }).status !== 0;
}
