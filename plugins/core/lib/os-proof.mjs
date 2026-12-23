// GENERATED from shared/os-proof.mjs by scripts/vendor-shared.mjs. Edit shared/os-proof.mjs and run `npm run vendor`.
// Which operating systems a commit is proven on, and by what (F24). The machine a developer works
// on is the runner for its own OS: when the project's own check passes there on a clean tree, that
// run is recorded as the proof for the tree, outside git's tracked files (the git common dir, so
// every worktree of the checkout sees it). Hosted CI proves the OSes kit.json `osProof.ci` names.
// `kit release`, `kit proof` and `forge-ci proof` print one line per OS in `osProof.want` saying
// where its proof comes from, or that it is unproven. Node built-ins only.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { kitWritten } from "./kit-config.mjs";

/** The OS names `osProof` takes, as projects and CI matrices call them. */
export const OS_NAMES = Object.freeze(["linux", "macos", "windows"]);

/** The OS name for a Node `process.platform`. Pure. @param {string} platform */
export function osName(platform = process.platform) {
  return platform === "darwin" ? "macos" : platform === "win32" ? "windows" : platform;
}

/**
 * kit.json `osProof`, checked: `want` (the OSes a commit must be proven on) and `ci` (the ones
 * hosted CI covers). Null when the project sets none. Pure.
 * @param {{ raw?: Record<string, any> | null }} kit
 * @returns {{ want: string[], ci: string[], problems: string[] } | null}
 */
export function osProofConfig(kit) {
  const value = kit?.raw?.osProof;
  if (value === undefined) return null;
  const problems = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return { want: [], ci: [], problems: ["kit.json osProof is not an object"] };
  const list = (key) => {
    const items = value[key] ?? [];
    if (!Array.isArray(items)) {
      problems.push(`osProof.${key} is not a list`);
      return [];
    }
    for (const item of items) if (!OS_NAMES.includes(item)) problems.push(`osProof.${key} names ${JSON.stringify(item)}, not one of ${OS_NAMES.join(", ")}`);
    return [...new Set(items.filter((item) => OS_NAMES.includes(item)))];
  };
  const want = list("want");
  const ci = list("ci");
  for (const os of ci) if (!want.includes(os)) problems.push(`osProof.ci names ${os}, which osProof.want lacks`);
  return { want, ci, problems };
}

/** git in `cwd`: trimmed stdout, or null on a failure. @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? (result.stdout ?? "").trim() : null;
}

/** Where local proofs live: `<git common dir>/agent-kit/os-proof`, untracked, shared by worktrees. */
export function proofStore(root) {
  const common = git(root, ["rev-parse", "--git-common-dir"]);
  if (!common) return null;
  return join(isAbsolute(common) ? common : resolve(root, common), "agent-kit", "os-proof");
}

/** The tree id of `ref`'s commit, and the commit. @param {string} root @param {string} ref */
export function commitTree(root, ref) {
  const commit = git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const tree = commit ? git(root, ["rev-parse", `${commit}^{tree}`]) : null;
  return commit && tree ? { commit, tree } : null;
}

/**
 * Files that keep the working tree from being HEAD's tree, from `git status --porcelain -z
 * --untracked-files=all`; files the kit's own hooks write are left out. Pure.
 * @param {string} porcelainZ @param {Parameters<typeof kitWritten>[1]} kit
 */
export function dirtyPaths(porcelainZ, kit) {
  const entries = porcelainZ.split("\0").filter(Boolean);
  const dirty = [];
  for (let i = 0; i < entries.length; i += 1) {
    const status = entries[i].slice(0, 2);
    const path = entries[i].slice(3);
    if (/[RC]/.test(status)) i += 1;
    if ((status === "??" || status === " M") && kitWritten(path, kit, status === "??")) continue;
    dirty.push(path);
  }
  return dirty;
}

/** The working tree's state: HEAD's commit and tree, and what differs from them. */
export function treeState(root, kit) {
  const head = commitTree(root, "HEAD");
  const status = spawnSync("git", ["status", "--porcelain", "-z", "--untracked-files=all"], { cwd: root, encoding: "utf8" });
  if (!head || status.status !== 0) return null;
  return { ...head, dirty: dirtyPaths(status.stdout ?? "", kit) };
}

/** Whether `command` is the project's own check (`commands.check`, or `release.check`). Pure. */
export function isProjectCheck(command, kit) {
  const same = (a) => typeof a === "string" && a.trim().replace(/\s+/g, " ") === String(command).trim().replace(/\s+/g, " ");
  return same(kit?.commands?.check) || same(kit?.raw?.release?.check);
}

/**
 * Record a passing run of the project's check as this machine's proof for `state`'s tree.
 * @param {string} root
 * @param {{ commit: string, tree: string }} state
 * @param {{ command: string, at?: Date, platform?: string }} run
 * @returns {{ file: string } | { error: string }}
 */
export function recordLocalProof(root, state, run) {
  const store = proofStore(root);
  if (!store) return { error: "not a git checkout" };
  const os = osName(run.platform);
  const record = { commit: state.commit, tree: state.tree, os, command: run.command, at: (run.at ?? new Date()).toISOString(), node: process.version };
  const file = join(store, `${state.tree}-${os}.json`);
  try {
    mkdirSync(store, { recursive: true });
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  return { file };
}

/**
 * The local proofs recorded for `ref`'s tree, one per OS. A proof is the tree's, so a fast-forward,
 * or a merge commit with the same files, keeps it.
 * @returns {Record<string, { commit: string, tree: string, os: string, command: string, at: string }>}
 */
export function localProofs(root, ref) {
  const store = proofStore(root);
  const head = commitTree(root, ref);
  if (!store || !head) return {};
  const found = {};
  // Read by name: the store keeps one file per tree and OS, and only this tree's count.
  for (const os of OS_NAMES) {
    const file = join(store, `${head.tree}-${os}.json`);
    if (!existsSync(file)) continue;
    try {
      const record = JSON.parse(readFileSync(file, "utf8"));
      if (record && record.tree === head.tree && record.os === os) found[os] = record;
    } catch {
      // A broken record proves nothing; the OS reads as unproven.
    }
  }
  return found;
}

/**
 * The hosted CI state of a commit from its runs (newest run per workflow): green, red, running,
 * none or unread. Pure.
 * @param {{ runs: Array<{ name: string, workflow?: string | null, state: string }>, error: string | null }} read
 */
export function ciState(read) {
  if (read.error) return "unread";
  const newest = new Map();
  for (const run of read.runs) if (!newest.has(run.workflow ?? run.name)) newest.set(run.workflow ?? run.name, run);
  const runs = [...newest.values()];
  if (runs.length === 0) return "none";
  if (runs.some((run) => run.state === "running")) return "running";
  return runs.every((run) => run.state === "success" || run.state === "skipped") ? "green" : "red";
}

/** A record's time, `YYYY-MM-DD HH:MM` in local time. Pure. @param {string} iso */
export function when(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * One line per OS in `config.want`: where its proof comes from, or that it is unproven. `here` is
 * this machine's OS; `checkNow` says the caller runs the check on this machine next (a release), so
 * this machine's OS is proven by that run. Pure.
 * @param {{ want: string[], ci: string[] }} config
 * @param {{ here: string, ci: string, local: ReturnType<typeof localProofs>, checkNow?: boolean }} facts
 * @returns {Array<{ os: string, proven: boolean, pending: boolean, line: string }>}
 */
export function osProofLines(config, { here, ci, local, checkNow = false }) {
  // The commit's CI runs as a whole: a red run may be another OS's leg, so the word says "run".
  const ciWord = { green: "the commit's run is green", red: "the commit's run is not green", running: "the commit's run is still running", none: "no run for this commit yet", unread: "the commit's runs could not be read" }[ci] ?? ci;
  return config.want.map((os) => {
    const record = local[os];
    const mine = os === here ? "this machine" : `a ${os} machine of this checkout`;
    const localText = record ? `local check on ${mine}: \`${record.command}\` passed on ${record.commit.slice(0, 7)} (${when(record.at)})` : null;
    if (config.ci.includes(os)) {
      const hosted = `hosted CI, ${ciWord}`;
      // An OS hosted CI covers is proven by that run; a local pass beside it never hides a red run.
      const proven = ci === "green";
      const pending = !proven && (ci === "running" || (os === here && checkNow));
      const mark = proven ? "✓" : pending ? "●" : "✗";
      return { os, proven, pending, line: `${mark} ${os}: ${hosted}${localText ? `; ${localText}` : ""}` };
    }
    if (record) return { os, proven: true, pending: false, line: `✓ ${os}: ${localText} (hosted CI does not cover ${os})` };
    if (os === here && checkNow) return { os, proven: false, pending: true, line: `● ${os}: this machine is its runner; the check this command runs here is its proof (hosted CI does not cover ${os})` };
    const how = os === here ? "run the project's check here (the check runner's kit-step, or `kit proof --run`, records it)" : `run the project's check on a ${os} machine`;
    return { os, proven: false, pending: false, line: `✗ unproven on ${os}: hosted CI does not cover it and no passing local check of this tree is recorded; ${how}` };
  });
}
