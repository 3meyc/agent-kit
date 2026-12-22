// `kit smoke-dist [--no-build] [<folder>]`: build this checkout and copy its built extension into
// one folder Chrome loads unpacked, shared by every worktree (#73). Load that folder once (Load
// unpacked); after each run, reload the extension's card and refresh the page under test.
//
// The folder is the argument, else `smoke-dist/` (`kit.json` `paths.smokeDist`) in the main
// checkout, the parent of git's common dir, so every worktree writes the same place. The build is
// `kit.json` `commands.build`; the copy is `paths.dist` (default `dist`). The copied
// `manifest.json` gets its `description` replaced by `Worktree: <checkout folder> · <dd.mm.YY
// HH:mm>`, so the card names which checkout built it, the main one included; the build output
// itself is never touched, so the mark cannot reach a release zip, whatever the bundler.
//
// The folder is replaced wholesale, so it may not hold the checkout, sit inside the build, or be a
// non-empty folder with no manifest.json (not an earlier copy). An unknown flag stops before the
// build. A folder inside the main checkout is added to git's local exclude list
// (`<common dir>/info/exclude`) when nothing ignores it yet, so the copy never shows as untracked.
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { kitBrokenStop, readKit, rootFor } from "../lib/kit-config.mjs";

export const SMOKE_USAGE = `Usage: kit smoke-dist [--no-build] [<folder>]

Build this checkout (kit.json commands.build) and copy its build (paths.dist, default dist/) into
the one folder Chrome loads unpacked: <folder>, else paths.smokeDist (default smoke-dist/) in the
main checkout, shared by every worktree. The folder is replaced wholesale. The copied
manifest.json's description becomes "Worktree: <checkout folder> · <dd.mm.YY HH:mm>"; the build
itself is left as it is.

First time: chrome://extensions, Developer mode, Load unpacked, that folder. After each run: reload
the extension's card, then refresh the page under test.

Flags:
  --no-build   copy the build as it is, without commands.build
  --help, -h   print this and exit 0

Exit codes:
  0  copied (or help printed)
  1  usage error, unsafe folder, no build command, failed build, or no manifest.json in the build`;

/** Chrome's limit on a manifest description, in characters. */
export const DESCRIPTION_MAX = 132;

/**
 * Every argument is known before anything is built: an ignored flag would still rebuild and
 * replace the folder Chrome loads. Pure.
 * @param {string[]} argv
 * @returns {{ help: boolean, build: boolean, folder: string | null, error: string }}
 */
export function parseSmokeArgs(argv) {
  const parsed = { help: false, build: true, folder: /** @type {string | null} */ (null), error: "" };
  const folders = [];
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") parsed.help = true;
    else if (arg === "--no-build") parsed.build = false;
    else if (arg.startsWith("-")) parsed.error ||= `unknown flag "${arg}"`;
    else folders.push(arg);
  }
  if (!parsed.error && folders.length > 1) parsed.error = `one folder at most, got ${folders.length}`;
  parsed.folder = folders[0] ?? null;
  return parsed;
}

/** @param {string} parent @param {string} child */
function isSameOrInside(parent, child) {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Why the folder must not be emptied, or "" when it is safe: it may not hold the checkout or sit
 * in the build being copied, and only a missing or empty folder, or an earlier copy of a build
 * (it holds manifest.json), may be replaced.
 * @param {string} target @param {string} checkout @param {string} dist the build folder, absolute
 */
export function smokeDirProblem(target, checkout, dist) {
  if (isSameOrInside(target, checkout)) return `${target} holds the checkout ${checkout}; pick another folder`;
  if (isSameOrInside(dist, target)) return `${target} is inside the build being copied; pick another folder`;
  if (!existsSync(target) || readdirSync(target).length === 0) return "";
  if (!existsSync(join(target, "manifest.json"))) {
    return `${target} is not empty and holds no manifest.json, so it is not an earlier smoke copy; nothing was deleted`;
  }
  return "";
}

/** `dd.mm.YY HH:mm` in local time. Pure. @param {Date} now */
export function stampTime(now) {
  const two = (n) => String(n).padStart(2, "0");
  return `${two(now.getDate())}.${two(now.getMonth() + 1)}.${two(now.getFullYear() % 100)} ${two(now.getHours())}:${two(now.getMinutes())}`;
}

/**
 * A manifest's text with `description` naming the checkout and the build time, cut at Chrome's
 * limit; the rest of the manifest and its indentation stay. Pure.
 * @param {string} text the manifest.json text @param {string} name @param {Date} now
 */
export function stampManifest(text, name, now) {
  const manifest = JSON.parse(text);
  manifest.description = `Worktree: ${name} · ${stampTime(now)}`.slice(0, DESCRIPTION_MAX);
  const indent = text.match(/^\{\r?\n([ \t]+)"/)?.[1] ?? 2;
  return `${JSON.stringify(manifest, null, indent)}\n`;
}

/** @param {string[]} args @param {string} cwd */
function git(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * Keep the copy out of `git status` in the main checkout: when nothing ignores the folder yet, add
 * it to the clone's local exclude list (never a tracked `.gitignore`). Returns what it did, or "".
 * @param {string} target @param {string} mainRoot @param {string} commonDir
 */
function excludeFromGit(target, mainRoot, commonDir) {
  if (!isSameOrInside(mainRoot, target) || target === mainRoot) return "";
  if (spawnSync("git", ["check-ignore", "-q", target], { cwd: mainRoot }).status === 0) return "";
  const line = `/${relative(mainRoot, target).split("\\").join("/")}/`;
  const file = join(commonDir, "info", "exclude");
  try {
    mkdirSync(dirname(file), { recursive: true });
    const before = existsSync(file) ? readFileSync(file, "utf8") : "";
    appendFileSync(file, `${before === "" || before.endsWith("\n") ? "" : "\n"}${line}\n`);
    return `added ${line} to ${file}, so git ignores the copy`;
  } catch (error) {
    return `add ${line} to .gitignore: git does not ignore the copy (${error instanceof Error ? error.message : error})`;
  }
}

/**
 * `kit smoke-dist`. Returns the exit code.
 * @param {string[]} argv
 * @param {{ cwd?: string, now?: Date, print?: (line: string) => void, error?: (line: string) => void }} [options]
 */
export function runSmokeDist(argv, options = {}) {
  const print = options.print ?? console.log;
  const fail = (line) => {
    (options.error ?? console.error)(`kit smoke-dist: ${line}`);
    return 1;
  };
  const { help, build, folder, error } = parseSmokeArgs(argv);
  // Help wins over a usage error, and both come before git, the build and the copy.
  if (help) {
    print(SMOKE_USAGE);
    return 0;
  }
  if (error) return fail(`${error}\n\n${SMOKE_USAGE}`);

  const cwd = options.cwd ?? process.cwd();
  const checkout = rootFor(cwd);
  const commonDir = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], checkout);
  if (!commonDir) return fail(`${checkout} is not a git checkout`);
  const mainRoot = dirname(commonDir);
  const kit = readKit(checkout);
  // On the defaults it would build and copy from folders the project may not use (#119).
  if (kit.error) return fail(kitBrokenStop("", kit));
  const target = folder ? resolve(cwd, folder) : join(mainRoot, ...kit.paths.smokeDist.split("/"));
  const dist = join(checkout, ...kit.paths.dist.split("/"));

  const problem = smokeDirProblem(target, checkout, dist);
  if (problem) return fail(problem);

  if (build) {
    const command = kit.commands.build;
    if (!command) return fail("kit.json sets no commands.build; set it, or pass --no-build to copy the build as it is");
    print(`kit smoke-dist: ${command}`);
    if (spawnSync(command, { cwd: checkout, shell: true, stdio: "inherit" }).status !== 0) return fail(`the build failed: ${command}`);
  }
  const manifestPath = join(dist, "manifest.json");
  if (!existsSync(manifestPath)) {
    return fail(`${dist} holds no manifest.json: smoke-dist copies a browser extension's build${build ? "" : "; run without --no-build"}`);
  }

  const name = basename(checkout);
  const stamped = stampManifest(readFileSync(manifestPath, "utf8"), name, options.now ?? new Date());
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  cpSync(dist, target, { recursive: true });
  writeFileSync(join(target, "manifest.json"), stamped);

  const { version } = JSON.parse(stamped);
  print(`✓ ${name}${version ? ` v${version}` : ""} copied to ${target}`);
  const excluded = excludeFromGit(target, mainRoot, commonDir);
  if (excluded) print(`  ${excluded}`);
  print("  First time: chrome://extensions, Developer mode, Load unpacked, that folder.");
  print("  After that: reload the extension's card, then refresh the page under test.");
  return 0;
}
