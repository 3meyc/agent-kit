// `git-commit-session`'s arguments: parsing them, refusing the ones it does not take, and the flag
// combinations that are wrong before anything is read.
import { fail } from "./commit-repo.mjs";

const VALUE_FLAGS = ["--session", "--allow-shared", "--allow-parent-file", "--message-file", "--body-file", "--trailer"];
const SWITCHES = ["--no-claims", "--worktree", "--amend", "--close-ledger", "--push", "--help", "-h"];

/** Why an argument before `--` is refused: the reader would otherwise guess the caller's intent. */
function unknownArgumentProblem(arg) {
  if (/^(-m|--message)(=|$)/.test(arg) || /^-m./.test(arg)) {
    return `unknown flag ${arg}: write the message to a file and pass --message-file <file>`;
  }
  const valueFlag = VALUE_FLAGS.find((flag) => arg.startsWith(`${flag}=`));
  if (valueFlag) return `unknown flag ${arg}: pass ${valueFlag} and its value as two arguments`;
  if (!arg.startsWith("-")) return `unexpected argument ${arg}: paths go after --`;
  return `unknown flag ${arg}`;
}

/**
 * The first argument before `--` the script does not take, or null. An ignored `-m "msg"` once left
 * the message to stdin, an open pipe with no writer in an agent's shell, and the commit hung.
 */
function argumentProblem(options) {
  for (let i = 0; i < options.length; i += 1) {
    const arg = options[i];
    if (SWITCHES.includes(arg)) continue;
    if (!VALUE_FLAGS.includes(arg)) return unknownArgumentProblem(arg);
    if (i + 1 >= options.length) return `${arg} needs a value`;
    i += 1;
  }
  return null;
}

export function parseArgs(argv) {
  const separator = argv.indexOf("--");
  const options = separator === -1 ? argv : argv.slice(0, separator);
  const valuesOf = (flag) => options.filter((_, i) => options[i - 1] === flag);
  const sessions = valuesOf("--session");
  return {
    problem: argumentProblem(options),
    paths: separator === -1 ? [] : argv.slice(separator + 1),
    // `--resume` keeps the session id, so one id covers a resumed session. A fork (`--fork-session`,
    // a desktop side chat) has its own id and record; the ledger's fork rules attribute its edits.
    sessions: sessions.length ? sessions : [process.env.CLAUDE_CODE_SESSION_ID].filter(Boolean),
    allowShared: valuesOf("--allow-shared"),
    allowParentFile: valuesOf("--allow-parent-file"),
    noClaims: options.includes("--no-claims"),
    worktree: options.includes("--worktree"),
    amend: options.includes("--amend"),
    closeLedger: options.includes("--close-ledger"),
    push: options.includes("--push"),
    messageFile: valuesOf("--message-file")[0],
    bodyFile: valuesOf("--body-file")[0],
    trailers: valuesOf("--trailer"),
    // Only before the separator: after it, `-h` is a path.
    help: options.includes("--help") || options.includes("-h"),
  };
}

const hasSession = (options) => options.sessions.length > 0;

/** Flag combinations that are wrong before anything is read: [broken?, usage message]. */
const USAGE_RULES = [
  [
    (o) => o.closeLedger && (o.paths.length > 0 || o.worktree || o.amend || o.allowShared.length > 0),
    "--close-ledger takes no paths and no --worktree, --amend or --allow-shared: it commits the main checkout's records",
  ],
  [(o) => o.push && !o.closeLedger, "--push is only for --close-ledger; push a session's commit with git-push-session"],
  [(o) => o.worktree && o.paths.length > 0, "--worktree takes no paths: it commits everything changed"],
  [(o, reword) => !o.worktree && !o.closeLedger && o.paths.length === 0 && !reword, "no paths; pass them after --"],
  [(o) => o.amend && !hasSession(o), "--amend needs --session: only this session's own commit may be amended"],
  [
    (o) => o.trailers.length > 0 && (o.closeLedger || (o.amend && !o.messageFile)),
    "--trailer has nothing to add to: --close-ledger writes none, and a kept amend message keeps HEAD's",
  ],
  [(o) => o.worktree && !hasSession(o), "--worktree needs --session to check the files"],
  [
    (o) => o.bodyFile && (o.messageFile || !o.worktree),
    "--body-file is for concluding a merge with --worktree, and not with --message-file, which replaces the whole message",
  ],
];

export function checkUsage(options, reword) {
  const broken = USAGE_RULES.find(([isBroken]) => isBroken(options, reword));
  if (broken) fail(1, broken[1]);
}
