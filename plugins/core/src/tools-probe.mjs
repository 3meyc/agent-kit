// The copies of a machine tool on this machine, for `kit tools`: where each sits on PATH, its version
// against the pin in ../tools.json, which package manager owns it, and what clears an old one.
import { execFileSync, execSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve as resolvePath, sep } from "node:path";
import { fileURLToPath } from "node:url";

const TOOLS_FILE = fileURLToPath(new URL("../tools.json", import.meta.url));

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
export function resolveCopy(/** @type {string} */ path) {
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
export function npmGlobalPrefix() {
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
export function copiesOnPath(command) {
  return findOnPath(command[0]).map((path) => ({ path, version: probeCopy(path, command).version, target: resolveCopy(path) ?? path }));
}
