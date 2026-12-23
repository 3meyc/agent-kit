// Installing one tool for `kit tools`: the release asset downloaded, checked against its checksums,
// unpacked and put on PATH, or its package command; then old copies cleared and the result verified.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { releaseAsset } from "./tools-plan.mjs";
import {
  copiesOnPath,
  expandHome,
  findOnPath,
  leftoverFiles,
  meetsPin,
  probeVersion,
  resolveCopy,
  shadowedVerdict,
  staleCopies,
  uninstallCommand,
  uninstallHint,
} from "./tools-probe.mjs";

/** @typedef {import("./tools-probe.mjs").ToolSpec} ToolSpec */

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

/** Run a command line through the shell; true on exit 0. @param {string} command @param {boolean} fromHome @param {string} [cwd] */
export function runCommand(command, fromHome, cwd) {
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
export function cleanupTool(name, spec, dryRun, print) {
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
export function verifyTool(name, spec, print, warn = console.error) {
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
export async function installRelease(name, spec, print) {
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
