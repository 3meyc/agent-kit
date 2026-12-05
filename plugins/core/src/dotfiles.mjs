// `kit dotfiles`: keep your user-global Claude Code layer (settings, global instructions, user
// skills, agents, commands, output styles) in a private folder you push as a git repo of your own,
// and link it back onto each machine. ../dotfiles.json names what travels and what never may; the
// folder's own dotfiles.json adds the user's paths, so they travel with the repo.
//
// `init` seeds the folder from this machine, `apply` links each path from the folder onto this
// machine (a real file it replaces is kept as `<name>.backup-<time>` unless it has the folder's
// bytes; a folder's excluded entries, such as the desktop app's `skills/synced/`, move with it
// rather than into the backup; where a link cannot be made, as for files on Windows without
// Developer Mode, it copies), `collect` takes a change made on this machine back into the folder,
// and `check` reports each path and scans the folder for secrets and machine-local paths. The
// folder is `--dir`, else KIT_DOTFILES, else ~/.claude-dotfiles. Creating and pushing the private
// repo is the user's step: nothing here runs git or talks to GitHub.
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DOTFILES_FILE = fileURLToPath(new URL("../dotfiles.json", import.meta.url));

export const DOTFILES_USAGE = `Usage: kit dotfiles <init | apply | collect | check> [--dir <folder>] [--dry-run] [--copy]

Keep ~/.claude settings, CLAUDE.md, your skills, agents, commands and output styles in a private
folder you push as your own git repo, and link it onto each machine.
  init     seed the folder from this machine, write its .gitignore, scan it for secrets
  apply    link (--copy: copy) each path from the folder onto this machine; real files that
           differ are kept as <name>.backup-<time>; run it on the first machine too
  collect  take each path that differs on this machine (a copy edited here) into the folder
  check    each path's state, and secrets, machine paths or never-sync files inside the folder
The folder is --dir, else KIT_DOTFILES, else ~/.claude-dotfiles. --dry-run prints the plan only.
Your own paths to carry besides the kit's go in the folder's dotfiles.json ("portable": a list of
{ "path": "~/…", "what": "…" }); init writes it empty.`;

/**
 * @typedef {{ path: string; what: string; exclude?: string[]; excludeWhy?: string }} PortablePath
 * @typedef {{ portable: PortablePath[]; neverSync: { path: string; why: string }[] }} DotfilesManifest
 * @typedef {{ action?: string; dir: string | null; dryRun: boolean; copy: boolean; help?: boolean; error?: string }} DotfilesOptions
 * @typedef {{ file: string; line: number; kind: "token" | "secret value" | "machine path" }} Finding
 */

/** @returns {DotfilesManifest} */
export function readDotfilesManifest(file = DOTFILES_FILE) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/**
 * The kit's manifest with a caller's paths added, for an overlay kit that carries more: an entry
 * with the same path replaces the base one in place, a new one goes last. Pure.
 * @param {DotfilesManifest} base @param {Partial<DotfilesManifest>} extra
 * @returns {DotfilesManifest}
 */
export function mergeManifests(base, extra) {
  /** @template {{ path: string }} T @param {T[]} first @param {T[] | undefined} second */
  const merge = (first, second = []) => {
    const replaced = first.map((item) => second.find((other) => other.path === item.path) ?? item);
    return [...replaced, ...second.filter((item) => !first.some((other) => other.path === item.path))];
  };
  return { portable: merge(base.portable, extra.portable), neverSync: merge(base.neverSync, extra.neverSync) };
}

/**
 * What must be fixed or known before the folder is pushed: never-sync paths found in it, and the
 * scan's findings. @param {DotfilesManifest} manifest @param {string} dir
 * @returns {{ neverSync: { path: string; why: string }[]; findings: Finding[] }}
 */
export function folderProblems(manifest, dir) {
  return {
    neverSync: manifest.neverSync.filter((item) => existsSync(join(dir, basename(item.path)))),
    findings: scanDir(dir, excludedPaths(manifest)),
  };
}

/** How messages name the commands, for a caller that wraps these under its own. */
export const KIT_NAMES = { init: "kit dotfiles init", apply: "kit dotfiles apply", collect: "kit dotfiles collect", check: "kit dotfiles check", repo: "claude-dotfiles" };

/** Files an OS drops into folders; never copied, compared or committed. */
export const OS_JUNK = [".DS_Store", "Thumbs.db", "desktop.ini"];

/** Each portable folder's excluded entries as folder-relative paths (`skills/synced`). @param {DotfilesManifest} manifest */
function excludedPaths(manifest) {
  return manifest.portable.flatMap((item) => (item.exclude ?? []).map((name) => `${basename(item.path)}/${name}`));
}

/** Portable paths that share a base name, which the folder would store in one place. @param {DotfilesManifest} manifest */
export function clashingNames(manifest) {
  const names = manifest.portable.map((item) => basename(item.path));
  return [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
}

/** The file in the dotfiles folder that lists the user's own portable paths, so they travel with the repo. */
export const OWN_PATHS_FILE = "dotfiles.json";

/** What `init` writes when the folder has no list of the user's own paths yet. */
export const OWN_PATHS_TEMPLATE = `${JSON.stringify({
  $comment: "Your own paths for kit dotfiles to carry besides the kit's list, each { \"path\": \"~/…\", \"what\": \"…\" } (\"exclude\": entries of a folder that stay on the machine). Each is kept in this folder under its base name; run init to copy a new one in, then apply.",
  portable: [],
}, null, 2)}\n`;

/** `~/a/b/` as `~/a/b`, so two spellings of one path compare equal. @param {string} path */
function trimPath(path) {
  return path.replace(/\/+$/, "");
}

/** Whether one `~/…` path is the other or lies inside it. @param {string} a @param {string} b */
function overlaps(a, b) {
  const [x, y] = [trimPath(a), trimPath(b)];
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/**
 * The user's own paths from the folder's `dotfiles.json`: none when the file is missing, an error
 * when it is not a list of `{ path, what?, exclude? }` entries. @param {string} dir
 * @returns {{ portable: PortablePath[]; error?: string }}
 */
export function readOwnPaths(dir) {
  const file = join(dir, OWN_PATHS_FILE);
  if (!existsSync(file)) return { portable: [] };
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { portable: [], error: `${file} is not valid JSON: ${error instanceof Error ? error.message : error}` };
  }
  const list = data?.portable ?? [];
  const valid = (/** @type {any} */ item) => typeof item?.path === "string"
    && (item.what === undefined || typeof item.what === "string")
    && (item.exclude === undefined || (Array.isArray(item.exclude) && item.exclude.every((/** @type {unknown} */ name) => typeof name === "string")));
  if (!Array.isArray(list) || !list.every(valid)) return { portable: [], error: `${file}: "portable" must be a list of { "path": "~/…", "what": "…" } entries` };
  return {
    portable: list.map((item) => ({
      ...item,
      path: trimPath(item.path),
      what: item.what ?? "your own path",
      ...(item.exclude ? { excludeWhy: `your ${OWN_PATHS_FILE} leaves it on the machine` } : {}),
    })),
  };
}

/**
 * Why each of the user's own paths cannot join the kit's list, one line per refusal. A path must sit
 * under `~/` with forward slashes, must not overlap a portable path already listed (the kit's or an
 * earlier one of the user's: one path, one owner) or a never-sync path, and must not take a name the
 * folder keeps for itself. Pure. @param {DotfilesManifest} base @param {PortablePath[]} own
 * @returns {string[]}
 */
export function ownPathProblems(base, own) {
  const reserved = [".git", ".gitignore", OWN_PATHS_FILE, ...OS_JUNK, ...base.neverSync.map((item) => basename(item.path))];
  /** @type {string[]} */
  const problems = [];
  /** @type {PortablePath[]} */
  const listed = [...base.portable];
  for (const item of own) {
    const { path } = item;
    const taken = listed.find((other) => overlaps(path, other.path));
    const never = base.neverSync.find((other) => overlaps(path, other.path));
    if (!path.startsWith("~/") || path.length < 3 || path.includes("\\")) problems.push(`${path}: write it as ~/… with forward slashes, so it names the same place on every machine`);
    else if (taken) problems.push(`${path}: ${taken.path} already carries it${taken.path === path ? "" : " (one path inside the other)"}`);
    else if (never) problems.push(`${path}: overlaps ${never.path}, which never travels (${never.why})`);
    else if (reserved.includes(basename(path))) problems.push(`${path}: the folder keeps ${basename(path)} for itself; carry the folder around it instead`);
    else listed.push(item);
  }
  return problems;
}

/** `~` or `~/…` under `home`. @param {string} path @param {string} home */
export function underHome(path, home) {
  if (path === "~") return home;
  return path.startsWith("~/") ? join(home, ...path.slice(2).split("/")) : path;
}

/** The dotfiles folder: KIT_DOTFILES, else ~/.claude-dotfiles. @param {NodeJS.ProcessEnv} [env] */
export function dotfilesDir(env = process.env, home = homedir()) {
  return env.KIT_DOTFILES ? resolve(underHome(env.KIT_DOTFILES, home)) : join(home, ".claude-dotfiles");
}

/** @param {string[]} args @returns {DotfilesOptions} */
export function parseDotfilesArgs(args) {
  const [action, ...rest] = args;
  /** @type {DotfilesOptions} */
  const options = { action, dir: null, dryRun: false, copy: false };
  if (action === undefined) return { ...options, error: "name an action: init, apply, collect or check" };
  if (action === "--help" || action === "-h") return { ...options, help: true };
  if (!["init", "apply", "collect", "check"].includes(action)) return { ...options, error: `unknown action ${action}` };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--help" || arg === "-h") return { ...options, help: true };
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--copy") options.copy = true;
    else if (arg === "--dir") {
      const value = rest[++i];
      if (!value) return { ...options, error: "--dir needs a folder" };
      options.dir = value;
    } else return { ...options, error: `unknown option ${arg}` };
  }
  return options;
}

/** The folder's `.gitignore` lines: each portable folder's excluded entries, then OS junk. @param {DotfilesManifest} manifest */
export function ignoreLines(manifest) {
  return [...excludedPaths(manifest).map((path) => `${path}/`), ...OS_JUNK];
}

const TOKEN = /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/;
const SECRET_VALUE = /"[^"\n]*(token|secret|password|passwd|api[_-]?key)[^"\n]*"\s*:\s*"[^"\n]{8,}"/i;
const MACHINE_PATH = /(\/Users\/[^/\s"'`]+\/|\/home\/[^/\s"'`]+\/|[A-Za-z]:\\{1,2}Users\\{1,2}[^\\\s"'`]+)/;

/**
 * Secret-shaped and machine-local lines in a text, by line number; the matched text is never
 * returned, so a report cannot leak it. Pure. @param {string} text
 * @returns {{ line: number; kind: Finding["kind"] }[]}
 */
export function scanText(text) {
  /** @type {{ line: number; kind: Finding["kind"] }[]} */
  const found = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (TOKEN.test(line)) found.push({ line: index + 1, kind: "token" });
    else if (SECRET_VALUE.test(line)) found.push({ line: index + 1, kind: "secret value" });
    if (MACHINE_PATH.test(line)) found.push({ line: index + 1, kind: "machine path" });
  });
  return found;
}

/**
 * Every text file under `dir` (no .git, nothing over 1 MB, no binary) with its findings, leaving
 * out the folder-relative paths in `skip` (excluded entries, which git ignores).
 * @param {string} dir @param {string[]} [skip]
 */
export function scanDir(dir, skip = []) {
  /** @type {Finding[]} */
  const findings = [];
  /** @param {string} folder */
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const path = join(folder, entry.name);
      if (skip.includes(relative(dir, path).split("\\").join("/"))) continue;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && statSync(path).size <= 1_000_000) {
        const text = readFileSync(path, "utf8");
        if (text.includes("\0")) continue;
        for (const hit of scanText(text)) findings.push({ file: relative(dir, path).split("\\").join("/"), ...hit });
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return findings;
}

/** Whether `path` is a link to `target`. @param {string} path @param {string} target */
function linksTo(path, target) {
  try {
    return lstatSync(path).isSymbolicLink() && resolve(dirname(path), readlinkSync(path)) === resolve(target);
  } catch {
    return false;
  }
}

/** Same bytes in two files. @param {string} a @param {string} b */
function sameFile(a, b) {
  try {
    return statSync(a).isFile() && statSync(b).isFile() && readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
}

/** Every file under `root` by its relative path, leaving out excluded top-level names and OS junk. @param {string} root @param {string[]} exclude */
function filesUnder(root, exclude) {
  /** @type {string[]} */
  const files = [];
  /** @param {string} folder @param {string} prefix */
  const walk = (folder, prefix) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if ((prefix === "" && exclude.includes(entry.name)) || OS_JUNK.includes(entry.name)) continue;
      const path = join(folder, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (statSync(path).isDirectory()) walk(path, name);
      else files.push(name);
    }
  };
  walk(root, "");
  return files.sort();
}

/** The same files with the same bytes in two folders, excluded names aside. @param {string} a @param {string} b @param {string[]} exclude */
function sameTree(a, b, exclude) {
  try {
    if (!statSync(a).isDirectory() || !statSync(b).isDirectory()) return false;
    const left = filesUnder(a, exclude);
    const right = filesUnder(b, exclude);
    return left.length === right.length && left.every((name, index) => name === right[index] && sameFile(join(a, name), join(b, name)));
  } catch {
    return false;
  }
}

/**
 * One portable path's state on this machine against the folder: linked, copy (same bytes),
 * differs, only-here, only-in-folder or absent.
 * @param {PortablePath} item @param {string} dir @param {string} home
 */
export function pathState(item, dir, home) {
  const here = underHome(item.path, home);
  const kept = join(dir, basename(item.path));
  const inFolder = existsSync(kept);
  if (linksTo(here, kept)) return "linked";
  if (!existsSync(here)) return inFolder ? "only-in-folder" : "absent";
  // A folder holding only what stays on the machine (the app's synced skills) is nothing to carry.
  if (!inFolder) return holdsNothingOwn(here, item.exclude ?? []) ? "absent" : "only-here";
  if (sameFile(here, kept) || sameTree(here, kept, item.exclude ?? [])) return "copy";
  return "differs";
}

/** The newest modification time of a file, or of any file in a folder (excluded names and OS junk aside). @param {string} path @param {string[]} exclude */
function newest(path, exclude) {
  if (!statSync(path).isDirectory()) return statSync(path).mtimeMs;
  return Math.max(0, ...filesUnder(path, exclude).map((name) => statSync(join(path, name)).mtimeMs));
}

/** Which side of a `differs` path changed last. @param {PortablePath} item @param {string} dir @param {string} home @returns {"here" | "folder"} */
export function newerSide(item, dir, home) {
  const exclude = item.exclude ?? [];
  return newest(underHome(item.path, home), exclude) > newest(join(dir, basename(item.path)), exclude) ? "here" : "folder";
}

/** A folder's entries that are the user's own: not excluded, not OS junk. @param {string} path @param {string[]} exclude */
function ownEntries(path, exclude) {
  return readdirSync(path).filter((name) => !exclude.includes(name) && !OS_JUNK.includes(name));
}

/** Whether `path` is a folder holding nothing of the user's own (only excluded entries or OS junk). @param {string} path @param {string[]} exclude */
function holdsNothingOwn(path, exclude) {
  return statSync(path).isDirectory() && ownEntries(path, exclude).length === 0;
}

/** @param {string} source @param {string} destination @param {string[]} exclude top-level names left out (OS junk always is) */
function copyInto(source, destination, exclude) {
  if (!statSync(source).isDirectory()) {
    copyFileSync(source, destination);
    return;
  }
  const skipped = exclude.map((name) => join(source, name));
  cpSync(source, destination, {
    recursive: true,
    dereference: true,
    filter: (path) => !OS_JUNK.includes(basename(path)) && !skipped.some((skip) => path === skip || path.startsWith(`${skip}/`) || path.startsWith(`${skip}\\`)),
  });
}

/** Move a file or folder, copying across devices when a rename cannot. @param {string} source @param {string} destination */
function moveEntry(source, destination) {
  try {
    renameSync(source, destination);
  } catch {
    cpSync(source, destination, { recursive: true, verbatimSymlinks: true });
    rmSync(source, { recursive: true, force: true });
  }
}

/** Link `destination` to `source`, or copy where a link cannot be made. @returns {"link" | "copy"} */
function linkOrCopy(/** @type {string} */ source, /** @type {string} */ destination, /** @type {boolean} */ preferCopy) {
  const isDirectory = statSync(source).isDirectory();
  if (!preferCopy) {
    try {
      symlinkSync(source, destination, isDirectory ? (process.platform === "win32" ? "junction" : "dir") : "file");
      return "link";
    } catch {
      // Windows refuses file links without Developer Mode: a copy keeps the machine usable.
    }
  }
  copyInto(source, destination, []);
  return "copy";
}

/**
 * @typedef {typeof KIT_NAMES} Names
 * @typedef {{ manifest: DotfilesManifest; dir: string; home: string; options: DotfilesOptions; print: (line: string) => void; names: Names }} Run
 */

/** @param {Run} run */
function init({ manifest, dir, home, options, print, names }) {
  print(`${names.init} · ${dir}${options.dryRun ? " · dry run" : ""}`);
  if (!options.dryRun) mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, OWN_PATHS_FILE))) {
    if (!options.dryRun) writeFileSync(join(dir, OWN_PATHS_FILE), OWN_PATHS_TEMPLATE);
    print(`  write ${OWN_PATHS_FILE}: an empty list of your own paths to carry besides the kit's`);
  }
  for (const item of manifest.portable) {
    const here = underHome(item.path, home);
    const kept = join(dir, basename(item.path));
    if (!existsSync(here)) print(`  skip  ${item.path}: not on this machine`);
    else if (existsSync(kept)) {
      const hint = pathState(item, dir, home) === "differs" && newerSide(item, dir, home) === "here" ? ` (this machine's is newer: ${names.collect} takes it)` : "";
      print(`  skip  ${item.path}: already in the folder${hint}`);
    } else if (holdsNothingOwn(here, item.exclude ?? [])) print(`  skip  ${item.path}: holds nothing of yours, only what stays on the machine`);
    else {
      if (!options.dryRun) copyInto(here, kept, item.exclude ?? []);
      print(`  copy  ${item.path}`);
      for (const name of item.exclude ?? []) print(`  leave ${item.path}/${name}: ${item.excludeWhy}`);
    }
  }
  const ignore = join(dir, ".gitignore");
  const present = existsSync(ignore) ? readFileSync(ignore, "utf8").split(/\r?\n/).filter(Boolean) : [];
  const missing = ignoreLines(manifest).filter((line) => !present.includes(line));
  if (missing.length > 0) {
    if (!options.dryRun) writeFileSync(ignore, `${[...present, ...missing].join("\n")}\n`);
    print(`  ignore ${missing.join(", ")}`);
  }
  const findings = options.dryRun ? [] : scanDir(dir, excludedPaths(manifest));
  reportFindings(findings, print);
  print("");
  print("Next, once nothing above needs fixing: make the folder a private repo of your own and push it.");
  print("gh creates the repo under its active account: check `gh auth status` and put the owner you want in place of <you>.");
  print(`  git -C "${dir}" init -b main; git -C "${dir}" add .; git -C "${dir}" commit -m "chore: seed dotfiles"; gh repo create <you>/${names.repo} --private --source "${dir}" --push`);
  print(`Then ${names.apply} on this machine too, so its paths link to the folder instead of staying copies, and on each other machine after cloning the repo to the same folder.`);
  return findings.some((finding) => finding.kind !== "machine path") ? 1 : 0;
}

/** @param {Finding[]} findings @param {(line: string) => void} print */
function reportFindings(findings, print) {
  for (const finding of findings) {
    const fix = finding.kind === "machine path"
      ? "another machine will not have it: use a path every machine shares, or keep the setting out of the folder"
      : "remove it before you push; keep the value outside the folder";
    print(`  ${finding.kind === "machine path" ? "warn" : "FAIL"}  ${finding.file}:${finding.line}: ${finding.kind} (${fix})`);
  }
}

/** @param {Run} run */
function apply({ manifest, dir, home, options, print, names }) {
  if (!existsSync(dir)) {
    print(`${names.apply}: ${dir} does not exist. Clone your dotfiles repo there, or run \`${names.init}\` on a machine that is set up.`);
    return 1;
  }
  print(`${names.apply} · ${dir}${options.dryRun ? " · dry run" : ""}`);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  for (const item of manifest.portable) {
    const here = underHome(item.path, home);
    const kept = join(dir, basename(item.path));
    const state = pathState(item, dir, home);
    if (state === "absent" || state === "only-here") {
      print(`  skip  ${item.path}: not in the folder`);
      continue;
    }
    if (state === "linked") {
      print(`  ok    ${item.path}: already linked`);
      continue;
    }
    const exclude = item.exclude ?? [];
    /** @type {string | null} */
    let backup = null;
    if (isLink(here)) {
      if (!options.dryRun) rmSync(here, { force: true });
    } else if (existsSync(here)) {
      backup = `${here}.backup-${stamp}`;
      // The excluded entries (the app's synced skills) go back into place after the link is made.
      const moving = statSync(here).isDirectory() ? exclude.filter((name) => existsSync(join(here, name))) : [];
      if (!options.dryRun) renameSync(here, backup);
      if (state !== "copy") print(`  keep  ${item.path} as ${basename(backup)}`);
      for (const name of moving) print(`  ${options.dryRun ? "plan" : "move"}  ${item.path}/${name} stays in place: ${item.excludeWhy ?? "excluded"}`);
    }
    if (options.dryRun) {
      print(`  plan  ${item.path} <- ${kept}`);
      continue;
    }
    mkdirSync(dirname(here), { recursive: true });
    const how = linkOrCopy(kept, here, options.copy);
    print(`  ${how}  ${item.path} <- ${kept}${how === "copy" && !options.copy ? " (no link allowed here: run apply again after each pull)" : ""}`);
    if (backup === null) continue;
    // Through a link, `here` is the folder's copy, where git ignores the excluded entries.
    let left = false;
    for (const name of exclude) {
      const from = join(backup, name);
      if (!existsSync(from)) continue;
      const to = join(how === "link" ? kept : here, name);
      if (existsSync(to)) left = true;
      else moveEntry(from, to);
    }
    // A backup with the folder's bytes keeps nothing the folder lacks: no need to leave it.
    if (state === "copy" && !left) rmSync(backup, { recursive: true, force: true });
    else if (state === "copy") print(`  keep  ${item.path} as ${basename(backup)}`);
  }
  return 0;
}

/** @param {Run} run */
function collect({ manifest, dir, home, options, print, names }) {
  if (!existsSync(dir)) {
    print(`${names.collect}: ${dir} does not exist. Clone your dotfiles repo there, or run \`${names.init}\` first.`);
    return 1;
  }
  print(`${names.collect} · ${dir}${options.dryRun ? " · dry run" : ""}`);
  for (const item of manifest.portable) {
    const here = underHome(item.path, home);
    const kept = join(dir, basename(item.path));
    const exclude = item.exclude ?? [];
    const state = pathState(item, dir, home);
    if (state === "linked") print(`  ok    ${item.path}: linked, so changes already land in the folder`);
    else if (state === "copy") print(`  ok    ${item.path}: the same as the folder's`);
    else if (!existsSync(here)) print(`  skip  ${item.path}: not on this machine`);
    // Never mirror a folder holding only the app's entries over the folder's copy: it would empty it.
    else if (holdsNothingOwn(here, exclude)) print(`  skip  ${item.path}: holds nothing of yours, only what stays on the machine`);
    else {
      const older = state === "differs" && newerSide(item, dir, home) === "folder" ? " (the folder's copy is newer: check its change is not lost)" : "";
      print(`  ${options.dryRun ? "plan" : "take"}  ${item.path} -> ${kept}${older}`);
      if (options.dryRun) continue;
      if (existsSync(kept) && statSync(kept).isDirectory()) {
        // Mirror this machine's folder, keeping the excluded entries git ignores there.
        for (const name of ownEntries(kept, exclude)) rmSync(join(kept, name), { recursive: true, force: true });
      }
      copyInto(here, kept, exclude);
    }
  }
  const findings = options.dryRun ? [] : scanDir(dir, excludedPaths(manifest));
  reportFindings(findings, print);
  if (!options.dryRun) print(`Review the change with git -C "${dir}" diff, then commit and push it.`);
  return findings.some((finding) => finding.kind !== "machine path") ? 1 : 0;
}

/** @param {string} path */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

const STATE_LINES = {
  linked: ["ok", "linked to the folder"],
  copy: ["ok", "a copy, the same as the folder's (run apply again after each pull)"],
  differs: ["warn", "differs from the folder's copy"],
  "only-here": ["warn", "only on this machine: init or collect adds it to the folder"],
  "only-in-folder": ["warn", "in the folder, not on this machine: run apply"],
  absent: ["ok", "on neither"],
};

/** @param {Run} run */
function check({ manifest, dir, home, print, names }) {
  if (!existsSync(dir)) {
    print(`${names.check}: ${dir} does not exist. \`${names.init}\` seeds it.`);
    return 1;
  }
  print(`${names.check} · ${dir}`);
  let failed = false;
  for (const item of manifest.portable) {
    const state = pathState(item, dir, home);
    const [level, text] = STATE_LINES[state];
    const which = state !== "differs"
      ? ""
      : newerSide(item, dir, home) === "here"
        ? `; this machine's is newer: ${names.collect} takes it into the folder`
        : `; the folder's is newer: ${names.apply} puts it here`;
    print(`  ${level.padEnd(4)}  ${item.path}: ${text}${which}`);
  }
  const { neverSync, findings } = folderProblems(manifest, dir);
  for (const item of neverSync) {
    failed = true;
    print(`  FAIL  ${basename(item.path)} is in the folder: ${item.why}. Remove it from the folder and from the repo's history.`);
  }
  const ignore = join(dir, ".gitignore");
  const present = existsSync(ignore) ? readFileSync(ignore, "utf8").split(/\r?\n/) : [];
  const missing = ignoreLines(manifest).filter((line) => !present.includes(line));
  if (missing.length > 0) print(`  warn  .gitignore lacks ${missing.join(", ")}: \`${names.init}\` adds it`);
  reportFindings(findings, print);
  if (findings.some((finding) => finding.kind !== "machine path")) failed = true;
  return failed ? 1 : 0;
}

/**
 * `kit dotfiles <init | apply | collect | check>`. An overlay kit calls it with its own `manifest`
 * (see `mergeManifests`), its default `dir` and the `names` its users type, so they read their own
 * commands in every message. The folder's own `dotfiles.json` adds the user's paths on top of either
 * list (see `ownPathProblems` for what it refuses). @param {string[]} args
 * @param {{ home?: string; env?: NodeJS.ProcessEnv; manifest?: DotfilesManifest; dir?: string; names?: Partial<Names>; print?: (line: string) => void }} [deps]
 * @returns {number}
 */
export function runDotfiles(args, deps = {}) {
  const options = parseDotfilesArgs(args);
  const print = deps.print ?? console.log;
  if (options.error) {
    console.error(`kit dotfiles: ${options.error}\n\n${DOTFILES_USAGE}`);
    return 1;
  }
  if (options.help) {
    print(DOTFILES_USAGE);
    return 0;
  }
  const home = deps.home ?? homedir();
  const fallback = deps.dir ?? dotfilesDir(deps.env ?? process.env, home);
  const dir = options.dir ? resolve(underHome(options.dir, home)) : fallback;
  const base = deps.manifest ?? readDotfilesManifest();
  // The user's own paths, listed in the folder itself, join the kit's (or the overlay's) list.
  const own = readOwnPaths(dir);
  const refused = own.error ? [own.error] : ownPathProblems(base, own.portable);
  if (refused.length > 0) {
    console.error(`kit dotfiles: ${join(dir, OWN_PATHS_FILE)} lists a path it cannot carry; fix it first:\n${refused.map((line) => `  ${line}`).join("\n")}`);
    return 1;
  }
  const manifest = { portable: [...base.portable, ...own.portable], neverSync: base.neverSync };
  const clashes = clashingNames(manifest);
  if (clashes.length > 0) {
    console.error(`kit dotfiles: two portable paths share the base name ${clashes.join(", ")}; the folder keeps each path under its base name, so one would overwrite the other`);
    return 1;
  }
  /** @type {Run} */
  const run = { manifest, dir, home, options, print, names: { ...KIT_NAMES, ...deps.names } };
  if (options.action === "init") return init(run);
  if (options.action === "apply") return apply(run);
  if (options.action === "collect") return collect(run);
  return check(run);
}
