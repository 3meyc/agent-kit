// GENERATED from shared/kit-config.mjs by scripts/vendor-shared.mjs. Edit shared/kit-config.mjs and run `npm run vendor`.
// The project's `kit.json` as every kit plugin reads it: schema defaults filled in, the `hooks.off`
// test, and the checkout a hook or a command works on. Node built-ins only. Never throws: a missing
// or broken kit.json means "defaults", because a hook that throws must not block the tool call it
// runs beside.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { gitTopByWalk, projectRoot } from "./hook-utils.mjs";

/** The file name at the repo root. */
export const KIT_FILE = "kit.json";

/** The `commands` keys schema v1 defines, in the order tools list them. A `checks` suite may not reuse one. */
export const KIT_COMMANDS = Object.freeze(["install", "dev", "check", "lint", "test", "build", "commit", "land", "commitAudit", "commitMessage", "evolutionRender"]);

/** The efforts a started session may get (`closeOut.sessionEffort`), as the desktop app's start call takes them. */
export const SESSION_EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);

/** Defaults for the fields the plugins read; they match `schema/kit.schema.json`. */
export const KIT_DEFAULTS = Object.freeze({
  baseBranch: "dev",
  itemPrefix: null,
  commitSubject: null,
  ledger: false,
  ledgerAutoClose: Object.freeze({ questionDays: 7 }),
  paths: Object.freeze({
    docs: "docs",
    decisions: "docs/decisions",
    sdlc: "docs/sdlc",
    glossary: "docs/glossary.md",
    recipes: "docs/recipes",
    ledger: ".claude/ledger",
    evolution: "docs/evolution",
    uiScopes: "docs/ui-scopes.md",
    dist: "dist",
    smokeDist: "smoke-dist",
  }),
  commands: Object.freeze({}),
  lintOnEdit: Object.freeze([]),
  lintOnEditStop: "failed",
  checks: Object.freeze({}),
  preflight: Object.freeze({}),
  parentFiles: Object.freeze([]),
  ciProof: Object.freeze({}),
  regenerate: Object.freeze([]),
  hooks: Object.freeze({ off: Object.freeze([]) }),
  docsParity: Object.freeze({ ignore: Object.freeze([]) }),
  closeOut: Object.freeze({ feedback: true, branchCi: false, tracker: "auto", sessionModel: "opus", sessionEffort: "high" }),
  devServer: null,
});

/**
 * The top of the git checkout containing `dir`, or null outside git. A linked worktree is its own
 * checkout: its records, its `kit.json` and its dirty files are not the main checkout's.
 * @param {unknown} dir
 */
export function checkoutRoot(dir) {
  if (typeof dir !== "string" || dir === "" || !existsSync(dir)) return null;
  // The file system answers in-process; git only where it cannot (no `.git` found, GIT_DIR set).
  const walked = gitTopByWalk(dir);
  if (walked) return walked;
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8" });
  return top.status === 0 && top.stdout.trim() ? resolve(top.stdout.trim()) : null;
}

/**
 * The checkout a hook or a command works on: the one containing `cwd` (a hook payload's `cwd`, or
 * the process's), else `projectRoot()`. The payload comes first because the app may start a
 * worktree session's hooks with `CLAUDE_PROJECT_DIR` naming the main checkout.
 * @param {unknown} [cwd]
 */
export function rootFor(cwd = process.cwd()) {
  return checkoutRoot(cwd) || projectRoot();
}

/**
 * A repo-relative path from `kit.json` that is safe to join to the root: forward slashes, not
 * absolute, no `..` segment (the schema's `relPath`). Anything else falls back to the default.
 * @param {unknown} value @param {string} fallback
 */
function relPath(value, fallback) {
  if (typeof value !== "string" || value === "" || isAbsolute(value) || value.includes("\\")) return fallback;
  if (value.split("/").includes("..")) return fallback;
  return value.replace(/\/+$/, "");
}

/** String items of a list, or an empty list. @param {unknown} list */
function strings(list) {
  return Array.isArray(list) ? list.filter((item) => typeof item === "string" && item !== "") : [];
}

/**
 * `ciProof` as `{ job name: pattern }`, the passing line each named job must print for `forge-ci
 * proof` (#92); an entry whose pattern is not a non-empty string is dropped. The pattern is kept as
 * written: an invalid one is reported by name where it is used, never dropped quietly. Pure.
 * @param {unknown} value @returns {Record<string, string>}
 */
export function ciProofLines(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([job, pattern]) => job !== "" && typeof pattern === "string" && pattern !== ""));
}

/**
 * `lintOnEdit` as a list of `{ command, match }` rules, empty when there is none. The file may hold
 * one rule object or a list of them; a rule without a usable command is dropped. `match` holds
 * globs over the repo-relative path; empty means every file. Takes a raw or a read kit.
 * @param {unknown} kit
 * `generated` keeps the `{ import, declaration }` pairs with both strings set.
 * @returns {Array<{ command: string, match: string[], generated: Array<{ import: string, declaration: string }> }>}
 */
export function lintOnEdit(kit) {
  const entry = /** @type {any} */ (kit)?.lintOnEdit;
  const rules = Array.isArray(entry) ? entry : entry && typeof entry === "object" ? [entry] : [];
  const pairs = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((pair) => typeof pair?.import === "string" && pair.import !== "" && typeof pair?.declaration === "string" && pair.declaration !== "")
      .map((pair) => ({ import: pair.import, declaration: pair.declaration }));
  return rules
    .filter((rule) => rule && typeof rule === "object" && typeof rule.command === "string" && rule.command.trim() !== "")
    .map((rule) => ({ command: rule.command, match: strings(rule.match), generated: pairs(rule.generated) }));
}

/**
 * `checks`: named suites of commands for `/core:check <name>`, each a non-empty list of command
 * lines. Takes a raw or a read kit.
 * @param {unknown} kit
 * @returns {Record<string, string[]>}
 */
export function checkSuites(kit) {
  const entry = /** @type {any} */ (kit)?.checks;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return {};
  return Object.fromEntries(
    Object.entries(entry)
      .map(([name, list]) => [name, strings(list).filter((command) => command.trim() !== "")])
      .filter(([, list]) => list.length > 0),
  );
}

/**
 * `preflight`: optional steps whose skips the session plugin counts, as
 * `{ id: { description, command, match, remindAfter, scope } }`. A step without a description is
 * dropped; `scope` is `main` (the main session only) or `any`. Takes a raw or a read kit.
 * @param {unknown} kit
 * @returns {Record<string, { description: string, command: string | null, match: string[], remindAfter: number, scope: "any" | "main" }>}
 */
export function preflightSteps(kit) {
  const entry = /** @type {any} */ (kit)?.preflight;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return {};
  const steps = {};
  for (const [id, step] of Object.entries(entry)) {
    if (!step || typeof step !== "object" || typeof step.description !== "string" || step.description === "") continue;
    steps[id] = {
      description: step.description,
      command: typeof step.command === "string" && step.command.trim() !== "" ? step.command : null,
      match: strings(step.match),
      remindAfter: Number.isInteger(step.remindAfter) && step.remindAfter >= 1 ? step.remindAfter : 1,
      scope: step.scope === "main" ? "main" : "any",
    };
  }
  return steps;
}

/**
 * `regenerate`: generated files a merge conflict is resolved for by running a command, as
 * `[{ match, command }]`. A rule without globs or a command is dropped. Takes a raw or a read kit.
 * @param {unknown} kit
 * @returns {Array<{ match: string[], command: string }>}
 */
export function regenerateRules(kit) {
  const entry = /** @type {any} */ (kit)?.regenerate;
  if (!Array.isArray(entry)) return [];
  return entry
    .filter((rule) => rule && typeof rule === "object" && typeof rule.command === "string" && rule.command.trim() !== "")
    .map((rule) => ({ match: strings(rule.match), command: rule.command }))
    .filter((rule) => rule.match.length > 0);
}

/**
 * @typedef {{ found: boolean, error: string | null, project: string | null, baseBranch: string,
 *   itemPrefix: string | null, commitSubject: string | null, ledger: boolean, ledgerAutoClose: { questionDays: number },
 *   paths: Record<string, string>,
 *   commands: Record<string, string>, lintOnEdit: ReturnType<typeof lintOnEdit>, lintOnEditStop: "failed" | "all",
 *   checks: Record<string, string[]>, preflight: ReturnType<typeof preflightSteps>,
 *   parentFiles: string[], ciProof: Record<string, string>, regenerate: ReturnType<typeof regenerateRules>,
 *   hooks: { off: string[] }, docsParity: { ignore: string[] }, closeOut: { feedback: boolean, branchCi: boolean, tracker: "auto" | "backlog", sessionModel: string, sessionEffort: string }, devServer: { port?: number } | null, raw: Record<string, any> | null }} Kit
 */

/**
 * A parsed `kit.json` object merged over `KIT_DEFAULTS`. Wrong-typed values fall back to the
 * default; empty commands are dropped. `raw` keeps the parsed object (null when there is none).
 * @param {Record<string, any> | null} raw @param {string | null} [error]
 * @returns {Kit}
 */
export function normalizeKit(raw, error = null) {
  const kit = raw ?? {};
  const paths = Object.fromEntries(
    Object.entries(KIT_DEFAULTS.paths).map(([key, fallback]) => [key, relPath(kit.paths?.[key], fallback)]),
  );
  const commands = Object.fromEntries(
    Object.entries(kit.commands && typeof kit.commands === "object" ? kit.commands : {}).filter(
      ([, value]) => typeof value === "string" && value.trim() !== "",
    ),
  );
  const off = Array.isArray(kit.hooks?.off) ? kit.hooks.off.filter((id) => typeof id === "string") : [];
  return {
    found: raw !== null,
    error,
    project: typeof kit.project === "string" ? kit.project : null,
    baseBranch: typeof kit.baseBranch === "string" && kit.baseBranch ? kit.baseBranch : KIT_DEFAULTS.baseBranch,
    forge: kit.forge === "github" || kit.forge === "gitlab" ? kit.forge : null,
    itemPrefix: typeof kit.itemPrefix === "string" && kit.itemPrefix ? kit.itemPrefix : null,
    commitSubject: typeof kit.commitSubject === "string" && kit.commitSubject.trim() ? kit.commitSubject.trim() : null,
    ledger: kit.ledger === true,
    ledgerAutoClose: {
      questionDays:
        Number.isInteger(kit.ledgerAutoClose?.questionDays) && kit.ledgerAutoClose.questionDays >= 1
          ? kit.ledgerAutoClose.questionDays
          : KIT_DEFAULTS.ledgerAutoClose.questionDays,
    },
    paths,
    commands,
    lintOnEdit: lintOnEdit(kit),
    lintOnEditStop: kit.lintOnEditStop === "all" ? "all" : "failed",
    checks: checkSuites(kit),
    preflight: preflightSteps(kit),
    parentFiles: strings(kit.parentFiles),
    ciProof: ciProofLines(kit.ciProof),
    regenerate: regenerateRules(kit),
    hooks: { off },
    docsParity: { ignore: strings(kit.docsParity?.ignore) },
    closeOut: {
      feedback: kit.closeOut?.feedback !== false,
      branchCi: kit.closeOut?.branchCi === true,
      tracker: kit.closeOut?.tracker === "backlog" ? "backlog" : "auto",
      sessionModel: typeof kit.closeOut?.sessionModel === "string" && kit.closeOut.sessionModel.trim() ? kit.closeOut.sessionModel.trim() : KIT_DEFAULTS.closeOut.sessionModel,
      sessionEffort: SESSION_EFFORTS.includes(kit.closeOut?.sessionEffort) ? kit.closeOut.sessionEffort : KIT_DEFAULTS.closeOut.sessionEffort,
    },
    devServer: kit.devServer && typeof kit.devServer === "object" ? kit.devServer : null,
    // The parsed file as written, for a caller that must tell "set" from "defaulted".
    raw,
  };
}

/**
 * `kit.json` at `root`, read and merged over `KIT_DEFAULTS`. A missing file gives the defaults with
 * `found: false`; a broken one does too, with `error` set, so a hook can stay quiet and a command
 * can say why.
 * @param {string} root
 * @returns {Kit}
 */
export function readKit(root) {
  const file = join(root, KIT_FILE);
  if (!existsSync(file)) return normalizeKit(null);
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("not a JSON object");
    return normalizeKit(raw);
  } catch (cause) {
    return normalizeKit(null, `${KIT_FILE} does not parse (${cause instanceof Error ? cause.message : cause})`);
  }
}

/**
 * The line a kit hook prints into the session while `kit.json` does not parse (#119), or "" when
 * it parses or is missing. A hook cannot stop the session, so it runs on the defaults and says so:
 * what the defaults leave out is named, since a guard that reads none of the project's settings
 * lets through what they would have caught. Pure.
 * @param {{ error?: string | null } | null | undefined} kit
 */
export function kitBrokenHookLine(kit) {
  if (!kit?.error) return "";
  return `⚠︎ ${kit.error}. Until it is fixed, the kit's hooks run on defaults and read none of hooks.off, parentFiles, regenerate rules, the ledger or lint on edit, so nothing those guard is guarded; kit commands that need it stop. Tell the user; \`kit doctor\` shows where.`;
}

/**
 * The named stop of a kit command that cannot do its job on the defaults while `kit.json` does
 * not parse (#119), or "" when it parses or is missing. The caller prints it and exits non-zero.
 * Pure. @param {string} who the command's name, "" when the caller prefixes its own
 * @param {{ error?: string | null } | null | undefined} kit
 */
export function kitBrokenStop(who, kit) {
  return kit?.error ? `${who ? `${who}: ` : ""}${kit.error}: fix it first, this command does not run on defaults (\`kit doctor\` shows where).` : "";
}

/**
 * The one line a kit command prints when it goes on with the defaults while `kit.json` does not
 * parse (#119), or "" when it parses or is missing. Pure.
 * @param {string} who @param {{ error?: string | null } | null | undefined} kit @param {string} what what ran on the defaults
 */
export function kitDefaultsLine(who, kit, what) {
  return kit?.error ? `${who}: ${kit.error}; ran on the defaults (${what}).` : "";
}

/**
 * Whether a project switched this hook off (`kit.json` `hooks.off`). Plugins cannot be switched off
 * hook by hook (docs/spikes.md S5), so every kit hook asks this first and exits 0 when listed.
 * @param {string} id The hook's stable id, as the plugin README names it.
 * @param {{ hooks?: { off?: unknown } } | null | undefined} kit A read or a raw kit.
 */
export function hookOff(id, kit) {
  const off = kit?.hooks?.off;
  return Array.isArray(off) && off.includes(id);
}

/**
 * Whether a ledger hook should run: the project keeps a ledger and did not switch the hook off.
 * @param {string} id @param {{ ledger?: unknown, hooks?: { off?: unknown } } | null | undefined} kit
 */
export function ledgerHookOn(id, kit) {
  return kit?.ledger === true && !hookOff(id, kit);
}

/** `commands.<name>` as a non-empty string, or null. @param {unknown} kit @param {string} name */
export function kitCommand(kit, name) {
  const value = /** @type {any} */ (kit)?.commands?.[name];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** The ledger folder, absolute. @param {string} root @param {{ paths: { ledger: string } }} kit */
export function ledgerDir(root, kit) {
  return join(root, ...kit.paths.ledger.split("/"));
}

/**
 * Whether a repo-relative POSIX path lies in the ledger folder (records, `INDEX.md`, `archive/`).
 * @param {string} path @param {{ paths: { ledger: string } }} kit
 */
export function inLedger(path, kit) {
  return path === kit.paths.ledger || path.startsWith(`${kit.paths.ledger}/`);
}

/**
 * Whether a repo-relative POSIX path is a file the kit's own hooks write into a checkout, which no
 * session wrote and none commits, claims or must commit before landing (#93, #105):
 *
 * 1. `<paths.ledger>/INDEX.md`: the `ledger-stop` hook rewrites it from the records at every Stop,
 *    in every worktree; it is rebuilt, never merged.
 * 2. an untracked file CodeGraph writes in `.codegraph/` (`CODEGRAPH_FILES`): `worktree-setup`
 *    builds a worktree-local index there, and the `codegraph-sync` hook keeps it current;
 *    CodeGraph's own `.gitignore` shows as untracked in a repo that neither tracks nor ignores the
 *    folder. Named file by file, not the folder: anything else there, a file the repo tracks or
 *    one a person put there, is work like any other (K2).
 *
 * Every other file a kit hook writes lives outside the work tree (the git folder, the plugin's
 * data folder, the transcript's folder). Pure.
 * @param {string} path @param {{ paths: { ledger: string } }} kit
 * @param {boolean} untracked whether git does not track the path (`??` in `git status`)
 */
export function kitWritten(path, kit, untracked) {
  if (path === `${kit.paths.ledger}/INDEX.md`) return true;
  return untracked === true && CODEGRAPH_FILES.includes(path);
}

/**
 * The files CodeGraph writes in `.codegraph/`, as seen in indexed checkouts on 2026-12-21: its
 * `.gitignore` (ignoring all but itself), the database with its SQLite side files, and the
 * daemon's log, pid files and socket.
 */
export const CODEGRAPH_FILES = [
  ".codegraph/.gitignore",
  ".codegraph/codegraph.db",
  ".codegraph/codegraph.db-shm",
  ".codegraph/codegraph.db-wal",
  ".codegraph/daemon.log",
  ".codegraph/daemon.pid",
  ".codegraph/daemon.sock",
  ".codegraph/writer.pid",
];

/** A string for use inside a RegExp source. @param {string} text */
export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
