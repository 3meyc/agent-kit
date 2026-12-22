// `kit tools`: install the machine tools the kit's hooks use (rtk, CodeGraph, Fallow, ripgrep) at the
// pins in ../tools.json, set them up, and clear what earlier installs left behind.
//
// Every tool is optional: each hook that uses one skips quietly without it. So `kit tools` asks
// before each install, Y by default (`--yes` answers for all), and in a shell with no terminal it
// only prints the plan. A tool with a `minimum` (ripgrep) is fine at any version from it up, so a
// package manager's newer copy is kept, never cleaned up. Where a tool has a GitHub release asset
// for this OS (rtk, ripgrep), the asset is
// downloaded, its sha256 checked against the release's checksums file, unpacked with `tar` (bsdtar
// reads zip on Windows 10+ and macOS) and put on PATH; otherwise its package command runs
// (`npm install -g`); a copy another manager (Homebrew) put where npm writes the bin is cleared
// first, since npm stops with EEXIST rather than replace it. After installing it clears `.old`/`.bak` files beside each tool, uninstalls
// copies off the pin that a package manager owns once a pinned copy is on PATH, and checks that
// the shell now runs the pinned copy, and turns off rtk's "No hook installed" warning while core's
// rtk-rewrite hook runs RTK's hook. Last it offers `codegraph init` for the current repo
// (indexing is the user's call: asked even under --yes, unless --index).
import { execFileSync, execSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve as resolvePath, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { HOOK_ID as RTK_HOOK_ID } from "../hooks/rtk-rewrite.mjs";
import { gitDirs } from "../lib/hook-utils.mjs";
import { hookOff, kitDefaultsLine, readKit } from "../lib/kit-config.mjs";
import { runInstalls } from "./installs.mjs";
import { launcherPlan, onPath, writeLauncher } from "./launcher.mjs";
import { defaultCacheFile } from "./update-check.mjs";

export const TOOLS_FILE = fileURLToPath(new URL("../tools.json", import.meta.url));
export const TOOLS_COMMAND = "kit tools";
/** The name `--only` takes for the `kit` launcher (launcher.mjs), which is no pinned tool. */
const LAUNCHER = "kit";

/**
 * @typedef {{ repo: string; tag: string; checksums: string; binary: string; assets: Record<string, string> }} ReleaseSpec
 * @typedef {{ pin: string; minimum?: string; command: string[]; why: string; release?: ReleaseSpec; install?: string; package?: string; manual?: string; knownIssues?: string[] }} ToolSpec
 * @typedef {{ found: boolean; version: string | null }} Probe
 * @typedef {{ name: string; action: "keep" | "release" | "install" | "manual"; now: string; pin: string; minimum?: string; detail: string }} ToolStep
 */

/** @returns {Record<string, ToolSpec>} */
export function readTools(file = TOOLS_FILE) {
  return JSON.parse(readFileSync(file, "utf8")).tools;
}

/** `~` or `~/…` to the home folder. @param {string} path */
export function expandHome(path) {
  if (path === "~") return homedir();
  return path.startsWith("~/") || path.startsWith(`~${sep}`) ? join(homedir(), path.slice(2)) : path;
}

/** Dotted versions compared numerically; missing parts count as zero. Pure. @param {string} a @param {string} b */
export function compareVersions(a, b) {
  const left = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Whether a copy at `version` will do: exactly the pin, or with a `minimum`, that or later. Pure.
 * @param {ToolSpec} spec @param {string | null} version
 */
export function meetsPin(spec, version) {
  if (!version) return false;
  return spec.minimum ? compareVersions(version, spec.minimum) >= 0 : compareVersions(version, spec.pin) === 0;
}

/**
 * The release asset for a tool's pin on `platform`/`arch`, or null when it has none. Pure.
 * @param {ToolSpec} spec @param {string} [platform] @param {string} [arch]
 */
export function releaseAsset(spec, platform = process.platform, arch = process.arch) {
  const named = spec.release?.assets[`${platform}-${arch}`];
  if (!spec.release || !named) return null;
  const asset = named.replaceAll("{pin}", spec.pin);
  const base = `https://github.com/${spec.release.repo}/releases/download/${spec.release.tag.replaceAll("{pin}", spec.pin)}`;
  return {
    asset,
    url: `${base}/${asset}`,
    checksumsUrl: `${base}/${spec.release.checksums.replaceAll("{pin}", spec.pin).replaceAll("{asset}", asset)}`,
    binary: platform === "win32" ? `${spec.release.binary}.exe` : spec.release.binary,
  };
}

/**
 * A checksums file's sums, by asset name: `sha256  name` lines, and the `certutil -hashfile`
 * form (`SHA256 hash of [file: ]name:` then the hex, its bytes spaced in older Windows), which
 * ripgrep's Windows `.sha256` files carry. Pure. @param {string} text
 */
export function parseChecksums(text) {
  /** @type {Map<string, string>} */
  const sums = new Map();
  for (const match of text.matchAll(/^([0-9a-f]{64})\s+\*?(\S+)\s*$/gim)) sums.set(match[2], match[1].toLowerCase());
  for (const match of text.matchAll(/hash of (?:file: )?(\S+):\s*\r?\n\s*((?:[0-9a-f]{2} ?){32})\s*$/gim)) {
    sums.set(match[1], match[2].replaceAll(" ", "").toLowerCase());
  }
  return sums;
}

/**
 * Every copy of `name` on PATH, in the order the shell tries them. On Windows each entry is tried
 * with each PATHEXT suffix (what cmd and PowerShell run), then the extensionless sh shim npm and
 * pnpm also write. Pure apart from `exists`.
 * @param {string} name
 * @param {{ pathValue?: string; platform?: string; pathExt?: string; exists?: (file: string) => boolean }} [options]
 */
export function findOnPath(name, options = {}) {
  const windows = (options.platform ?? process.platform) === "win32";
  const pathValue = options.pathValue ?? process.env.PATH ?? process.env.Path ?? "";
  const exists = options.exists ?? existsSync;
  const suffixes = windows ? [...(options.pathExt ?? process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean), ""] : [""];
  /** @type {string[]} */
  const found = [];
  const seen = new Set();
  for (const dir of pathValue.split(windows ? ";" : ":").filter(Boolean)) {
    const key = windows ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = windows ? `${dir.replace(/[\\/]+$/, "")}\\${name}` : `${dir.replace(/\/+$/, "")}/${name}`;
    const hit = suffixes.map((suffix) => base + suffix).find((file) => exists(file));
    if (hit) found.push(hit);
  }
  return found;
}

/**
 * The package-manager command that removes the copy of a tool at `binaryPath`, or null for a
 * plain file no package manager owns. The owner is read from `target`, what the path finally
 * points at: with Homebrew's node, npm's links sit in /opt/homebrew/bin beside Homebrew's, and
 * only the target (`lib/node_modules/…` or `Cellar/…`) tells them apart. Pure.
 * @param {string} binaryPath @param {string} name @param {ToolSpec} spec @param {string} [target]
 * @returns {{ command: string; fromHome: boolean } | null}
 */
export function uninstallCommand(binaryPath, name, spec, target = binaryPath) {
  const at = target.replaceAll("\\", "/").toLowerCase();
  const pkg = spec.package ?? name;
  // pnpm's global folder: run from the home folder, so a repo's packageManager pin cannot switch
  // pnpm to a major that keeps its globals elsewhere.
  if (/\/pnpm\//.test(at)) return { command: `pnpm remove -g ${pkg}`, fromHome: true };
  if (/\/appdata\/roaming\/npm\//.test(at) || /\/lib\/node_modules\//.test(at) || /\/\.npm-global\//.test(at)) return { command: `npm uninstall -g ${pkg}`, fromHome: false };
  if (/\/\.cargo\/bin\//.test(at)) return { command: `cargo uninstall ${name}`, fromHome: false };
  if (/^\/opt\/homebrew\//.test(at) || /\/cellar\//.test(at) || /^\/home\/linuxbrew\//.test(at)) return { command: `brew uninstall ${name}`, fromHome: false };
  if (/\/scoop\/shims\//.test(at)) return { command: `scoop uninstall ${name}`, fromHome: false };
  return null;
}

/**
 * What already sits where an `npm install -g` of the tool will write its bin, when npm does not
 * own it, or null (nothing there, npm's own link, or not an npm install). npm's bin folder is
 * `<prefix>/bin`; with Homebrew's node that prefix is /opt/homebrew, whose bin also holds
 * Homebrew's links into `Cellar/<formula>/<version>/`, and npm stops with EEXIST rather than
 * replace one. A Homebrew copy carries the command that frees the path (`clear`); any other file
 * only a hint. Windows is skipped: Homebrew does not live there. Pure apart from `resolve`.
 * @param {ToolSpec} spec
 * @param {{ npmPrefix: string | null; resolve: (path: string) => string | null; platform?: string }} env
 *   `resolve` gives what a path finally points at (itself for a plain file), or null when absent
 * @returns {{ path: string; target: string; owner: string; clear: { command: string; fromHome: boolean } | null; hint: string } | null}
 */
export function npmBinOccupant(spec, { npmPrefix, resolve, platform = process.platform }) {
  if (platform === "win32" || !npmPrefix || !/^npm\s+(install|i)\s+(-g|--global)\b/.test(spec.install ?? "")) return null;
  const path = `${npmPrefix.replace(/\/+$/, "")}/bin/${spec.command[0]}`;
  const target = resolve(path);
  if (!target || /\/node_modules\//.test(target)) return null;
  const keg = target.match(/\/Cellar\/([^/]+)\/([^/]+)\//i);
  if (keg) {
    const clear = uninstallCommand(target, keg[1], spec);
    return { path, target, owner: `Homebrew's ${keg[1]} ${keg[2]}`, clear, hint: clear?.command ?? `brew uninstall ${keg[1]}` };
  }
  return { path, target, owner: target === path ? "a file no package manager owns" : `a link to ${target}`, clear: null, hint: `delete ${path}` };
}

/** What a path finally points at: itself for a plain file, the end of a link chain, or null when absent. */
function resolveCopy(/** @type {string} */ path) {
  try {
    return realpathSync(path);
  } catch {
    try {
      return lstatSync(path).isSymbolicLink() ? resolvePath(dirname(path), readlinkSync(path)) : null;
    } catch {
      return null;
    }
  }
}

/** npm's global prefix (`npm prefix -g`), or null when npm cannot say. */
function npmGlobalPrefix() {
  const result = spawnSync("npm", ["prefix", "-g"], { encoding: "utf8", shell: process.platform === "win32" });
  return result.status === 0 ? result.stdout.trim() || null : null;
}

/**
 * How to remove a copy: its package command, or "delete <path>" (the path on PATH, not the file a
 * link points at). Pure. @param {string} binaryPath @param {string} name @param {ToolSpec} spec @param {string} [target]
 */
export function uninstallHint(binaryPath, name, spec, target = binaryPath) {
  const command = uninstallCommand(binaryPath, name, spec, target);
  if (!command) return `delete ${binaryPath}`;
  return command.fromHome ? `${command.command} (run it from your home folder)` : command.command;
}

/**
 * The copies off the pin, once some copy on PATH is at it; none while no copy is, so a failed
 * install never loses the only working copy. Pure.
 * @param {ToolSpec} spec @param {{ path: string; version: string | null }[]} copies in PATH order
 */
export function staleCopies(spec, copies) {
  const atPin = (/** @type {{ version: string | null }} */ copy) => meetsPin(spec, copy.version);
  if (!copies.some(atPin)) return [];
  return copies.filter((copy) => !atPin(copy));
}

/**
 * Files an install left beside a binary: the `.old` copy a swap moved aside and hand-made backups.
 * Only names that start with the binary's name, then `.` or `-`, and end in `.old` or `.bak`. Pure.
 * @param {string[]} names @param {string} binary
 */
export function leftoverFiles(names, binary) {
  const prefix = binary.toLowerCase();
  return names.filter((name) => {
    const lower = name.toLowerCase();
    return (lower.endsWith(".old") || lower.endsWith(".bak")) && (lower.startsWith(`${prefix}.`) || lower.startsWith(`${prefix}-`));
  });
}

/**
 * When the copy the shell runs is off the pin and a later PATH copy is at it: the install landed
 * behind an older copy. A copy's `target` (what its path points at) names its owner. Pure.
 * @param {string} name @param {ToolSpec} spec @param {{ path: string; version: string | null; target?: string }[]} copies
 */
export function shadowedVerdict(name, spec, copies) {
  const [first, ...rest] = copies;
  if (!first || meetsPin(spec, first.version)) return null;
  const good = rest.find((copy) => meetsPin(spec, copy.version));
  if (!good) return null;
  return {
    message: `${first.path} (${first.version ?? "unknown version"}) comes first on PATH and hides ${good.path} (${good.version})`,
    fix: uninstallHint(first.path, name, spec, first.target),
  };
}

/** The tool's version banner, or not found. `.cmd` shims need a shell on Windows. @param {string[]} command @returns {Probe} */
export function probeVersion(command) {
  const [binary, ...args] = command;
  try {
    const raw =
      process.platform === "win32"
        ? execSync([binary, ...args].join(" "), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 })
        : execFileSync(binary, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });
    return { found: true, version: raw.match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? null };
  } catch {
    return { found: false, version: null };
  }
}

/** Probe one copy by path. @param {string} path @param {string[]} command */
function probeCopy(path, command) {
  return probeVersion([process.platform === "win32" ? `"${path}"` : path, ...command.slice(1)]);
}

/** Each copy of a tool on PATH with its version and what its path points at. @param {string[]} command */
function copiesOnPath(command) {
  return findOnPath(command[0]).map((path) => ({ path, version: probeCopy(path, command).version, target: resolveCopy(path) ?? path }));
}

/**
 * What each tool needs: keep (at its pin), a release download, its package command, or a manual
 * step. Pure apart from `probe`.
 * @param {Record<string, ToolSpec>} tools @param {(command: string[]) => Probe} probe
 * @param {string} [platform] @param {string} [arch]
 * @returns {ToolStep[]}
 */
export function planTools(tools, probe, platform = process.platform, arch = process.arch) {
  return Object.entries(tools).map(([name, spec]) => {
    const { found, version } = probe(spec.command);
    const now = found ? (version ?? "unknown version") : "missing";
    const pin = spec.pin;
    const floor = spec.minimum ? { minimum: spec.minimum } : {};
    if (found && meetsPin(spec, version)) return { name, action: "keep", now, pin, ...floor, detail: spec.minimum ? `${version} is ${spec.minimum} or later` : `${version} is the pin` };
    const release = releaseAsset(spec, platform, arch);
    if (release) return { name, action: "release", now, pin, ...floor, detail: `${now} -> ${pin}: download ${release.asset}, sha256-checked` };
    if (spec.install) return { name, action: "install", now, pin, ...floor, detail: `${now} -> ${pin}: ${spec.install.replaceAll("{pin}", pin)}` };
    return { name, action: "manual", now, pin, ...floor, detail: `${now} -> ${pin}: ${(spec.manual ?? "no install recipe").replaceAll("{pin}", pin)}` };
  });
}

/**
 * The one-line note for the session start: the tools that are missing or off their pin, and the
 * command that installs them; "" when all are at their pins. `launcher` adds the kit launcher
 * when it is missing or out of date (#76), and `foreign` names a `kit` the launcher did not write,
 * which `cachedToolsNote` passes once per version of that file. Pure.
 * @param {ToolStep[]} steps
 * @param {{ launcher?: "missing" | "out of date" | null; foreign?: string | null }} [extra]
 */
export function toolsNote(steps, { launcher = null, foreign = null } = {}) {
  const off = steps.filter((step) => step.action !== "keep");
  const items = off.map((step) => `${step.name} (${step.now === "missing" ? "missing" : `${step.now}, ${step.minimum ? `needs ${step.minimum}+` : `pin ${step.pin}`}`})`);
  if (launcher) items.push(`the kit launcher (${launcher}), which runs \`kit\` in the user's own terminal`);
  const parts = [];
  if (items.length > 0) {
    parts.push(`Off the kit's pins: ${items.join(", ")}. Offer \`/core:kit-tools\` once, and until it runs, name a missing tool rather than fall back to a weaker one (grep for rg);`);
  }
  if (foreign) {
    parts.push(`${foreign} is a \`kit\` the kit's launcher did not write. Tell the user once: if it is an old hand-made wrapper, removing it and running \`kit tools --only kit\` puts the launcher there, which follows every update;`);
  }
  if (parts.length === 0) return "";
  return `## agent-kit tools\n\n${parts.join(" ")} kit.json \`hooks.off: ["tools-check"]\` silences it.`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `toolsNote` for the session start, probed at most once a day: three version probes cost up to a
 * second on Windows. The cache holds the probed steps, keyed by the pins, so a kit update that
 * moves one probes again, and `kit tools` drops it after installing.
 * The launcher is read on every call (a few file reads, no process): a foreign `kit` is named once
 * per version of that file, remembered in the cache as `foreignSeen`.
 * @param {{ cacheFile: string | null; tools?: Record<string, ToolSpec>; probe?: (command: string[]) => Probe; now?: number; launcherDir?: string; platform?: string }} options
 */
export function cachedToolsNote({ cacheFile, tools = readTools(), probe = probeVersion, now = Date.now(), launcherDir = expandHome("~/.local/bin"), platform = process.platform }) {
  const key = JSON.stringify(Object.entries(tools).map(([name, spec]) => [name, spec.pin, spec.minimum ?? null]));
  /** @type {{ key?: string; at?: number; steps?: ToolStep[]; foreignSeen?: string | null }} */
  let cached = {};
  if (cacheFile) {
    try {
      cached = JSON.parse(readFileSync(cacheFile, "utf8"));
    } catch {
      // no cache yet, or a broken one: probe
    }
  }
  const fresh = cached.key === key && now - (cached.at ?? 0) < DAY_MS && Array.isArray(cached.steps);
  const steps = fresh ? /** @type {ToolStep[]} */ (cached.steps) : planTools(tools, probe);
  const plan = launcherPlan(launcherDir, platform);
  const launcher = plan.action === "write" ? (plan.missing ? "missing" : "out of date") : null;
  const foreignNew = plan.action === "foreign" && plan.fingerprint !== cached.foreignSeen;
  const note = toolsNote(steps, { launcher, foreign: foreignNew ? plan.foreign : null });
  const foreignSeen = plan.action === "foreign" ? plan.fingerprint : null;
  if (cacheFile && (!fresh || foreignSeen !== (cached.foreignSeen ?? null))) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify({ key, at: fresh ? cached.at : now, steps, foreignSeen }));
    } catch {
      // a read-only data folder only costs the next session another probe
    }
  }
  return note;
}

/** Where the session-start note is cached: beside the update check's cache, or null. @param {string | null} updateCacheFile */
export function toolsCacheFile(updateCacheFile) {
  return updateCacheFile ? join(dirname(updateCacheFile), "tools-check.json") : null;
}

/** @typedef {{ yes: boolean; check: boolean; dryRun: boolean; index: boolean | null; mergiraf: boolean | null; only: string[] | null; help?: boolean; error?: string }} ToolsOptions */

export const TOOLS_USAGE = `Usage: kit tools [--yes] [--check] [--dry-run] [--only rtk,codegraph] [--index | --no-index] [--mergiraf | --no-mergiraf]

Install rtk, CodeGraph, Fallow, ripgrep, gitleaks and mergiraf at the kit's pins, asking before each
(Y by default; --yes for all), clear old copies of them and stale plugin copies, offer codegraph init
for the repo, and offer mergiraf as git's merge driver (global git config: asked even under --yes,
unless --mergiraf). ripgrep and mergiraf are fine at any version from their minimum up, so a newer
copy is kept.
It also offers the kit launcher, ~/.local/bin/kit (--only kit), which runs the user-scope core
plugin's kit in your own terminal; a kit there that it did not write is left alone.
--check only reports tools off their pin; --dry-run prints the plan and changes nothing.`;

/** @param {string[]} args @returns {ToolsOptions} */
export function parseToolsArgs(args) {
  /** @type {ToolsOptions} */
  const options = { yes: false, check: false, dryRun: false, index: null, mergiraf: null, only: null };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") return { ...options, help: true };
    if (arg === "--yes" || arg === "-y") options.yes = true;
    else if (arg === "--check") options.check = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--index") options.index = true;
    else if (arg === "--no-index") options.index = false;
    else if (arg === "--mergiraf") options.mergiraf = true;
    else if (arg === "--no-mergiraf") options.mergiraf = false;
    else if (arg === "--only") {
      const value = args[++i];
      if (!value) return { ...options, error: "--only needs a list such as rtk,codegraph" };
      options.only = value.split(",").map((name) => name.trim()).filter(Boolean);
    } else return { ...options, error: `unknown option ${arg}` };
  }
  return options;
}

/**
 * Ask a yes/no question with Y as the default, on a terminal only.
 * @param {string} question
 * @returns {Promise<boolean>}
 */
async function askYes(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(`${question} [Y/n] `)).trim().toLowerCase();
    return answer === "" || answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

/**
 * `kit tools [--yes] [--check] [--dry-run] [--only a,b] [--index | --no-index]`.
 * @param {string[]} args
 * Tests stand in for the machine with `npmPrefix`, `resolve` (what a path points at), `platform`
 * and `run` (a package command line; true on success).
 * @param {string[]} args
 * @param {{ root?: string | null; tools?: Record<string, ToolSpec>; interactive?: boolean; ask?: (q: string) => Promise<boolean>; print?: (line: string) => void; warn?: (line: string) => void; npmPrefix?: string | null; resolve?: (path: string) => string | null; platform?: string; run?: (command: string, fromHome: boolean) => boolean }} [deps]
 * @returns {Promise<number>}
 */
export async function runTools(args, deps = {}) {
  const options = parseToolsArgs(args);
  const print = deps.print ?? console.log;
  const warn = deps.warn ?? console.error;
  const run = deps.run ?? runCommand;
  if (options.error) {
    console.error(`kit tools: ${options.error}\n\n${TOOLS_USAGE}`);
    return 1;
  }
  if (options.help) {
    print(TOOLS_USAGE);
    return 0;
  }
  const all = deps.tools ?? readTools();
  const unknown = (options.only ?? []).filter((name) => !Object.hasOwn(all, name) && name !== LAUNCHER);
  if (unknown.length > 0) {
    console.error(`kit tools: no tool named ${unknown.join(", ")} (known: ${[...Object.keys(all), LAUNCHER].join(", ")})`);
    return 1;
  }
  const tools = Object.fromEntries(Object.entries(all).filter(([name]) => !options.only || options.only.includes(name)));
  const steps = planTools(tools, probeVersion);
  const launcherDir = deps.launcherDir ?? expandHome("~/.local/bin");
  const launcherPlatform = deps.platform ?? process.platform;
  const launcher = !options.only || options.only.includes(LAUNCHER) ? launcherPlan(launcherDir, launcherPlatform) : null;

  if (options.check) {
    const off = steps.filter((step) => step.action !== "keep");
    for (const step of off) print(`kit tools: ${step.name} ${step.now} -> ${step.pin}`);
    if (launcher?.action === "write") print(`kit tools: ${LAUNCHER} launcher missing or out of date in ${launcherDir}`);
    if (off.length > 0 || launcher?.action === "write") print(`kit tools: run \`${TOOLS_COMMAND}\` to install the pinned versions`);
    return 0;
  }

  const interactive = deps.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const ask = deps.ask ?? askYes;
  print(`kit tools · ${process.platform}-${process.arch}${options.dryRun ? " · dry run" : ""}`);
  for (const step of steps) print(`  ${step.action.padEnd(7)} ${step.name} — ${step.detail}`);
  if (launcher) print(`  ${(launcher.action === "foreign" ? "skip" : launcher.action).padEnd(7)} ${LAUNCHER} — ${launcher.detail}`);
  const wanted = steps.filter((step) => step.action === "release" || step.action === "install");
  // Another manager's copy where npm writes the bin stops `npm install -g` with EEXIST, and the
  // clean-up below runs only after an install: clear such a copy first instead.
  /** @type {string | null | undefined} */
  let npmPrefix = deps.npmPrefix;
  const occupantOf = (/** @type {ToolSpec} */ spec) => {
    if (!/^npm\s/.test(spec.install ?? "")) return null;
    if (npmPrefix === undefined) npmPrefix = npmGlobalPrefix();
    return npmBinOccupant(spec, { npmPrefix, resolve: deps.resolve ?? resolveCopy, platform: deps.platform });
  };
  const blockers = new Map(wanted.filter((step) => step.action === "install").map((step) => [step.name, occupantOf(tools[step.name])]));
  for (const [name, blocker] of blockers) {
    if (blocker?.clear) print(`  plan    ${name} — ${blocker.path} is ${blocker.owner}, where npm installs: ${blocker.clear.command} first`);
  }
  const writeLauncherStep = launcher?.action === "write";
  if (!options.dryRun && !options.yes && !interactive && (wanted.length > 0 || writeLauncherStep)) {
    const names = [...wanted.map((s) => s.name), ...(writeLauncherStep ? [LAUNCHER] : [])];
    print(`No terminal to ask on: run \`${TOOLS_COMMAND} --yes\` (or \`--only ${names.join(",")} --yes\`) to install.`);
    return 0;
  }

  let failed = 0;
  /** @type {string[]} */
  const touched = [];
  if (!options.dryRun) {
    for (const step of wanted) {
      const spec = tools[step.name];
      if (!options.yes && !(await ask(`Install ${step.name} ${spec.pin}? (${spec.why})`))) {
        print(`  skip    ${step.name}`);
        continue;
      }
      const blocker = blockers.get(step.name);
      if (blocker?.clear) {
        const label = `${blocker.path} (${blocker.owner})`;
        if (!options.yes && !(await ask(`npm installs ${step.name} where ${label} sits: remove it first (${blocker.clear.command})?`))) {
          print(`  skip    ${step.name} — npm cannot install over ${label}; free it: ${blocker.hint}`);
          continue;
        }
        print(`  clean   ${step.name} — removing ${label} first, where npm installs: ${blocker.clear.command}`);
        if (!run(blocker.clear.command, blocker.clear.fromHome)) {
          warn(`  FAIL    ${step.name} — not installed: ${blocker.clear.command} failed, and npm cannot write ${blocker.path} while ${blocker.owner} holds it`);
          warn(`          fix: ${blocker.hint}, then run \`${TOOLS_COMMAND}\` again`);
          failed++;
          continue;
        }
      }
      const ok = step.action === "release" ? await installRelease(step.name, spec, print) : run(spec.install?.replaceAll("{pin}", spec.pin) ?? "", false);
      if (ok) touched.push(step.name);
      else {
        const left = step.action === "install" ? occupantOf(spec) : null;
        warn(`  FAIL    ${step.name} — not installed${left ? `: npm cannot write ${left.path} while ${left.owner} holds it` : ""}`);
        if (left) warn(`          fix: ${left.hint}, then run \`${TOOLS_COMMAND}\` again`);
        for (const issue of spec.knownIssues ?? []) warn(`          ${issue}`);
        failed++;
      }
    }
    if (writeLauncherStep && launcher) {
      if (!options.yes && !(await ask(`Install the ${LAUNCHER} launcher in ${launcherDir}? (runs kit in your own terminal, not only in Claude's Bash)`))) {
        print(`  skip    ${LAUNCHER}`);
      } else {
        try {
          writeLauncher(launcherDir, launcher.files);
          print(`  ok      ${LAUNCHER} — ${join(launcherDir, launcher.files[0].name)} runs the user-scope core plugin's kit`);
          if (!onPath(launcherDir, deps.pathEnv, launcherPlatform)) print(`  note    ${LAUNCHER} — ${launcherDir} is not on PATH: add it, then open a new shell`);
        } catch (error) {
          warn(`  FAIL    ${LAUNCHER} — launcher not written: ${error instanceof Error ? error.message : error}`);
          failed++;
        }
      }
    }
  }
  for (const [name, spec] of Object.entries(tools)) cleanupTool(name, spec, options.dryRun, print);
  if (!options.dryRun) for (const name of touched) if (!verifyTool(name, tools[name], print, warn)) failed++;
  if (Object.hasOwn(tools, "rtk")) silenceRtkHookWarning(deps.root ?? null, options.dryRun, print);
  if (!options.only) runInstalls(options.dryRun ? [] : ["--clean"], { print: (line) => print(`  plugins ${line}`) });
  if (!options.dryRun) {
    await offerIndex(deps.root ?? null, options, interactive, ask, print);
    if (!options.only || options.only.includes("mergiraf")) await offerMergiraf(options, interactive, ask, print);
    const cache = toolsCacheFile(defaultCacheFile());
    if (cache) rmSync(cache, { force: true });
  }
  return failed > 0 ? 1 : 0;
}

/** The rtk setting that stops its "No hook installed" warning, under `[hooks]` in its config.toml. */
export const RTK_HOOK_WARNING_LINE = "suppress_hook_warning = true";

/**
 * rtk's config text with `[hooks] suppress_hook_warning = true`, or null when it already says so.
 * Changes only that key: sets it in an existing `[hooks]` table, else adds the table at the end.
 * Pure. @param {string} text
 */
export function withHookWarningOff(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  let section = null;
  let hooksAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i].match(/^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/);
    if (header) {
      section = header[1];
      if (section === "hooks" && hooksAt < 0) hooksAt = i;
      continue;
    }
    if (section !== "hooks" || !/^\s*suppress_hook_warning\s*=/.test(lines[i])) continue;
    if (/^\s*suppress_hook_warning\s*=\s*true\s*(#.*)?$/.test(lines[i])) return null;
    lines[i] = RTK_HOOK_WARNING_LINE;
    return lines.join(eol);
  }
  if (hooksAt >= 0) {
    lines.splice(hooksAt + 1, 0, RTK_HOOK_WARNING_LINE);
    return lines.join(eol);
  }
  const body = text === "" || text.endsWith("\n") ? text : `${text}${eol}`;
  return `${body}${body ? eol : ""}[hooks]${eol}${RTK_HOOK_WARNING_LINE}${eol}`;
}

/** The config file `rtk config` names (`Config: <path>`), or null. */
function rtkConfigFile() {
  const result = spawnSync("rtk", ["config"], { encoding: "utf8" });
  if (result.status !== 0) return null;
  return result.stdout.match(/^Config:\s*(.+?)\s*$/m)?.[1] ?? null;
}

/**
 * Core's `rtk-rewrite` hook runs RTK's hook once the user deletes `rtk hook claude` from their
 * settings, after which rtk warns on every command that no hook is installed (and `rtk init -g`
 * would write the old Bash-only entry back). So, with that duty on and rtk on PATH, set rtk's own
 * switch for the warning, or name the line to add when the config file cannot be found or written.
 * @param {string | null} root @param {boolean} dryRun @param {(line: string) => void} print
 */
function silenceRtkHookWarning(root, dryRun, print) {
  const kit = root ? readKit(root) : null;
  if (kit && hookOff(RTK_HOOK_ID, kit)) return;
  // A machine command: it goes on, with rtk-rewrite read as on, and says so (#119).
  if (kit?.error) print(`  ${kitDefaultsLine("kit tools", kit, `${RTK_HOOK_ID} read as on`)}`);
  if (!probeVersion(["rtk", "--version"]).found) return;
  const by = `add \`${RTK_HOOK_WARNING_LINE}\` under \`[hooks]\` in rtk's config.toml (\`rtk config\` names it)`;
  const file = rtkConfigFile();
  if (!file) return print(`  rtk     ${by}, so rtk stops warning that no hook is installed`);
  let text = "";
  try {
    text = existsSync(file) ? readFileSync(file, "utf8") : "";
  } catch (error) {
    return print(`  rtk     cannot read ${file} (${error.message}); ${by}`);
  }
  const next = withHookWarningOff(text);
  if (next === null) return;
  if (dryRun) return print(`  rtk     would set [hooks] ${RTK_HOOK_WARNING_LINE} in ${file}`);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next);
    print(`  rtk     set [hooks] ${RTK_HOOK_WARNING_LINE} in ${file}: core runs RTK's hook, so rtk need not warn that none is installed`);
  } catch (error) {
    print(`  rtk     cannot write ${file} (${error.message}); ${by}`);
  }
}

/**
 * The session-start line offering a CodeGraph index (#98): the `codegraph` CLI is on PATH, and
 * neither the main checkout (where a linked worktree's index is copied from) nor this checkout has
 * one. "" otherwise, outside git, or when `kit.json` lists `codegraph-offer` in `hooks.off`. A
 * notice for the agent to pass on, never an index run: indexing is the user's call. File reads and
 * a PATH walk only, no spawn.
 * @param {{ checkout: string | null, find?: (name: string) => string[] }} options
 */
export function codegraphOfferNote({ checkout, find = findOnPath }) {
  if (!checkout || hookOff("codegraph-offer", readKit(checkout))) return "";
  const main = (() => {
    const common = gitDirs(checkout)?.commonDir;
    return common && basename(common) === ".git" ? dirname(common) : checkout;
  })();
  if ([main, checkout].some((dir) => existsSync(join(dir, ".codegraph", "codegraph.db")))) return "";
  if (find("codegraph").length === 0) return "";
  return `codegraph: this repo has no index. Offer the user once to build one (indexing is theirs): \`codegraph init --local-only\` in ${main}, which keeps .codegraph/ out of git, or \`/core:kit-tools\`. \`"codegraph-offer"\` in kit.json hooks.off silences this.`;
}

/**
 * Offer `codegraph init` for the current repo when CodeGraph runs here and the repo has no index.
 * @param {string | null} root @param {ToolsOptions} options @param {boolean} interactive
 * @param {(q: string) => Promise<boolean>} ask @param {(line: string) => void} print
 */
async function offerIndex(root, options, interactive, ask, print) {
  if (!root || options.index === false || existsSync(join(root, ".codegraph"))) return;
  if (!probeVersion(["codegraph", "--version"]).found) return;
  const yes = options.index === true || (interactive && (await ask(`Index this repo with CodeGraph (codegraph init in ${root})?`)));
  if (!yes) {
    if (!interactive && options.index === null) print(`  codegraph: this repo has no index; \`${TOOLS_COMMAND} --index\` (or \`codegraph init --local-only\`) builds one.`);
    return;
  }
  print(`  index   codegraph init --local-only`);
  if (!runCommand("codegraph init --local-only", false, root)) console.error("          codegraph init failed; run it by hand");
}

/** The merge driver git runs for a path whose `merge` attribute is `mergiraf` (mergiraf's own docs). */
export const MERGIRAF_DRIVER = "mergiraf merge --git %O %A %B -s %S -x %X -y %Y -p %P -l %L";
/** Lockfiles keep git's text merge: a conflict there is settled by rerunning the install. */
export const LOCKFILES_TEXT_MERGE = ["pnpm-lock.yaml merge=text", "package-lock.json merge=text"];
const MERGIRAF_BLOCK_START = "# >>> agent-kit: mergiraf (kit tools)";
const MERGIRAF_BLOCK_END = "# <<< agent-kit: mergiraf";

/**
 * The global git attributes text with mergiraf's languages and the lockfile exemptions, or null
 * when it already routes each language line to mergiraf and each lockfile after them to the text
 * merge (git applies the last matching line). A block the kit wrote before is replaced; otherwise
 * the block is appended, so a hand-made list stays where it is. Pure.
 * @param {string} text @param {string[]} languages the lines of `mergiraf languages --gitattributes`
 */
export function withMergirafAttributes(text, languages) {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const lastLanguage = Math.max(...languages.map((line) => lines.lastIndexOf(line)));
  const covered = languages.every((line) => lines.includes(line)) && LOCKFILES_TEXT_MERGE.every((line) => lines.lastIndexOf(line) > lastLanguage);
  if (covered) return null;
  const block = [MERGIRAF_BLOCK_START, ...languages, ...LOCKFILES_TEXT_MERGE, MERGIRAF_BLOCK_END].join("\n");
  const start = text.indexOf(MERGIRAF_BLOCK_START);
  const end = text.indexOf(MERGIRAF_BLOCK_END);
  if (start >= 0 && end > start) return `${text.slice(0, start)}${block}${text.slice(end + MERGIRAF_BLOCK_END.length)}`;
  return `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${block}\n`;
}

/** The global attributes file git reads: `core.attributesFile`, else `$XDG_CONFIG_HOME/git/attributes`, else `~/.config/git/attributes`. */
function globalAttributesFile() {
  const set = spawnSync("git", ["config", "--global", "--get", "core.attributesFile"], { encoding: "utf8" });
  if (set.status === 0 && set.stdout.trim()) return expandHome(set.stdout.trim());
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "git", "attributes");
}

/**
 * Offer mergiraf's merge driver once mergiraf is on PATH: two `git config --global` keys and the
 * attributes block (`withMergirafAttributes`). Global config, so asked even under --yes, unless
 * `--mergiraf`; `--no-mergiraf` skips it. Nothing is asked when it is already set up.
 * @param {ToolsOptions} options @param {boolean} interactive @param {(q: string) => Promise<boolean>} ask @param {(line: string) => void} print
 */
async function offerMergiraf(options, interactive, ask, print) {
  if (options.mergiraf === false || findOnPath("mergiraf").length === 0) return;
  const listed = spawnSync("mergiraf", ["languages", "--gitattributes"], { encoding: "utf8", shell: process.platform === "win32" });
  if (listed.status !== 0) return;
  const languages = listed.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const get = (key) => spawnSync("git", ["config", "--global", "--get", key], { encoding: "utf8" }).stdout?.trim() ?? "";
  const configs = [["merge.mergiraf.name", "mergiraf"], ["merge.mergiraf.driver", MERGIRAF_DRIVER]].filter(([key, value]) => get(key) !== value);
  const file = globalAttributesFile();
  const attributes = withMergirafAttributes(existsSync(file) ? readFileSync(file, "utf8") : "", languages);
  if (configs.length === 0 && attributes === null) return;
  const yes = options.mergiraf === true || (interactive && (await ask(`Set mergiraf up as git's merge driver (git config --global merge.mergiraf.*, and ${file})?`)));
  if (!yes) {
    if (!interactive && options.mergiraf === null) print(`  mergiraf: not git's merge driver yet; \`${TOOLS_COMMAND} --mergiraf\` sets it up (global git config and ${file}).`);
    return;
  }
  for (const [key, value] of configs) spawnSync("git", ["config", "--global", key, value]);
  if (attributes !== null) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, attributes);
  }
  print(`  ok      mergiraf — merge driver set in the global git config; ${file} routes ${languages.length} patterns to it, lockfiles to the text merge`);
}

/** Run a command line through the shell; true on exit 0. @param {string} command @param {boolean} fromHome @param {string} [cwd] */
function runCommand(command, fromHome, cwd) {
  if (!command) return false;
  return spawnSync(command, { stdio: "inherit", shell: true, cwd: fromHome ? homedir() : cwd }).status === 0;
}

/**
 * Clear what earlier installs left: `.old`/`.bak` files beside each copy (and in ~/.local/bin),
 * then each copy off the pin that a package manager owns, once a pinned copy is on PATH. A plain
 * file the kit did not put there, or a package command that would also remove the pinned copy,
 * is only named.
 * @param {string} name @param {ToolSpec} spec @param {boolean} dryRun @param {(line: string) => void} print
 */
function cleanupTool(name, spec, dryRun, print) {
  const binary = spec.command[0];
  const onPath = findOnPath(binary);
  for (const dir of new Set([...onPath.map((path) => dirname(path)), expandHome("~/.local/bin")])) {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of leftoverFiles(names, binary)) {
      const path = join(dir, file);
      if (dryRun) {
        print(`  plan    ${name} — remove ${path}`);
        continue;
      }
      try {
        rmSync(path, { force: true });
        print(`  clean   ${name} — removed ${path}`);
      } catch {
        print(`  clean   ${name} — ${path} is still in use; the next run removes it`);
      }
    }
  }
  const copies = copiesOnPath(spec.command);
  const stale = staleCopies(spec, copies);
  if (stale.length === 0) return;
  const pinned = copies.find((copy) => !stale.includes(copy));
  const pinnedCommand = pinned ? uninstallCommand(pinned.path, name, spec, pinned.target)?.command : undefined;
  for (const copy of stale) {
    const command = uninstallCommand(copy.path, name, spec, copy.target);
    const label = `${copy.path} (${copy.version ?? "unknown version"})`;
    if (!command || command.command === pinnedCommand) {
      print(`  stale   ${name} — ${label}; remove it: ${uninstallHint(copy.path, name, spec, copy.target)}`);
    } else if (dryRun) {
      print(`  plan    ${name} — remove ${label}: ${command.command}`);
    } else {
      print(`  clean   ${name} — removing ${label}: ${command.command}`);
      if (!runCommand(command.command, command.fromHome)) console.error("          failed; run it by hand");
    }
  }
}

/**
 * After an install the shell must run the pinned copy; else name the copy in front.
 * @param {string} name @param {ToolSpec} spec @param {(line: string) => void} print @param {(line: string) => void} [warn]
 */
function verifyTool(name, spec, print, warn = console.error) {
  const { version } = probeVersion(spec.command);
  if (meetsPin(spec, version)) {
    print(`  ok      ${name} — ${version}`);
    return true;
  }
  const copies = copiesOnPath(spec.command);
  const shadow = shadowedVerdict(name, spec, copies);
  warn(`  FAIL    ${name} — the shell still runs ${version ?? "no version"}, not ${spec.pin}`);
  if (shadow) warn(`          ${shadow.message}\n          fix: ${shadow.fix}`);
  else warn(`          copies on PATH: ${copies.map((c) => `${c.path} (${c.version ?? "?"})`).join(", ") || "none"}; open a new shell if it was just added`);
  return false;
}

/**
 * Download the release asset, check its sha256, unpack it and put the binary where the shell
 * finds it: over a plain-file copy already first on PATH, else in ~/.local/bin.
 * @param {string} name @param {ToolSpec} spec @param {(line: string) => void} print
 */
async function installRelease(name, spec, print) {
  const release = /** @type {NonNullable<ReturnType<typeof releaseAsset>>} */ (releaseAsset(spec));
  const work = mkdtempSync(join(tmpdir(), `kit-${name}-`));
  try {
    const [archive, sums] = await Promise.all([download(release.url), download(release.checksumsUrl)]);
    const expected = parseChecksums(sums.toString("utf8")).get(release.asset);
    const actual = createHash("sha256").update(archive).digest("hex");
    if (!expected || expected !== actual) {
      console.error(`  ${release.asset}: sha256 ${actual} does not match the release's ${expected ?? "(no entry)"}`);
      return false;
    }
    const archivePath = join(work, release.asset);
    writeFileSync(archivePath, archive);
    if (spawnSync(tarCommand(), ["-xf", archivePath, "-C", work], { stdio: "inherit" }).status !== 0) return false;
    const binary = findFile(work, release.binary);
    if (!binary) {
      console.error(`  ${release.asset} holds no ${release.binary}`);
      return false;
    }
    const first = findOnPath(spec.command[0])[0];
    const dir = first && !uninstallCommand(first, name, spec, resolveCopy(first) ?? first) ? dirname(first) : expandHome("~/.local/bin");
    const target = join(dir, release.binary);
    placeBinary(binary, target);
    print(`          ${target}`);
    if (!findOnPath(spec.command[0]).length) console.error(`          ${dir} is not on PATH: add it, then open a new shell`);
    return true;
  } catch (error) {
    console.error(`  ${name}: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * The `tar` that unpacks the asset. On Windows, the system's bsdtar by full path: Git Bash's GNU
 * tar may come first on PATH, and it reads `C:\…` as a remote host and fails. Exported for tests.
 * @param {string} [platform] @param {NodeJS.ProcessEnv} [env] @param {(path: string) => boolean} [exists]
 */
export function tarCommand(platform = process.platform, env = process.env, exists = existsSync) {
  if (platform !== "win32") return "tar";
  const system = join(env.SystemRoot ?? env.windir ?? "C:\\Windows", "System32", "tar.exe");
  return exists(system) ? system : "tar";
}

/**
 * Fetch a release file. A network error (not an HTTP status) is tried once more: a connection kept
 * from an earlier download can be dead by the time the next one starts. The error names the cause,
 * which Node's bare "fetch failed" hides. Exported for tests.
 * @param {string} url @param {{ fetcher?: typeof fetch, tries?: number }} [options]
 */
export async function download(url, { fetcher = fetch, tries = 2 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    let response;
    try {
      response = await fetcher(url, { redirect: "follow" });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt < tries) continue;
      const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
      throw new Error(`${url}: ${error instanceof Error ? error.message : String(error)}${cause}`);
    }
    throw new Error(`${url}: HTTP ${response.status}`);
  }
}

/** @param {string} dir @param {string} file @returns {string | null} */
function findFile(dir, file) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(full, file);
      if (hit) return hit;
    } else if (entry.name === file) return full;
  }
  return null;
}

/**
 * Windows keeps a running .exe locked against overwrite but lets it be renamed (a hook may be
 * running this very binary), so the old copy moves aside first; the next run's clean-up removes it.
 * @param {string} source @param {string} target
 */
function placeBinary(source, target) {
  mkdirSync(dirname(target), { recursive: true });
  if (existsSync(target)) {
    const aside = `${target}.old`;
    try {
      rmSync(aside, { force: true });
    } catch {
      // still locked by a process from an earlier swap
    }
    renameSync(target, existsSync(aside) ? `${target}.${Date.now()}.old` : aside);
  }
  copyFileSync(source, target);
  if (process.platform !== "win32") chmodSync(target, 0o755);
}
