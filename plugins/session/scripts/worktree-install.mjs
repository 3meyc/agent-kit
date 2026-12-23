// Dependencies of a worktree for `worktree-flow`: whether a move of HEAD needs a reinstall and running
// it (`adopt`, `deps`, `integrate`), and whether the checkout a landing moved still has the packages of
// its old lockfile, read from npm's, pnpm's or yarn 1's own record of the install (`land`).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Files whose change between two commits means the installed dependencies may no longer match. */
const DEPENDENCY_FILE =
  /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|pyproject\.toml|uv\.lock|poetry\.lock|requirements[^/]*\.txt)$/;

/**
 * A `kit.json` command string → its argv, so it spawns without a shell; null when it needs one
 * (an operator, a redirect, a variable, a substitution), since splitting `pnpm install && pnpm build`
 * would hand `&&`, `pnpm` and `build` to `pnpm install` as packages to add. Quotes group, then go. Pure.
 * @param {string} line
 * @returns {string[] | null}
 */
export function commandArgv(line) {
  const argv = [];
  let word = null;
  let quote = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      word ??= "";
    } else if (/\s/.test(ch)) {
      if (word !== null) argv.push(word);
      word = null;
    } else if (/[&|;<>$`()\\%^]/.test(ch)) return null;
    else word = (word ?? "") + ch;
  }
  if (quote) return null;
  if (word !== null) argv.push(word);
  return argv.length ? argv : null;
}

/**
 * Whether `adopt` installs dependencies after its checkout, from the facts. Pure.
 * @param {{ changed: string[], nodeModulesMissing: boolean, install: string | undefined }} f
 *   `changed` the paths that differ between the old and the new commit; `nodeModulesMissing` true
 *   when the checkout has a `package.json` but no `node_modules`; `install` `kit.json` `commands.install`
 * @returns {{ action: "none" } | { action: "run", reason: string, argv: string[] } | { action: "hint", reason: string, why: string }}
 */
export function adoptInstallPlan({ changed, nodeModulesMissing, install }) {
  const files = changed.filter((path) => DEPENDENCY_FILE.test(path));
  if (files.length === 0 && !nodeModulesMissing) return { action: "none" };
  const shown = files.slice(0, 3).join(", ") + (files.length > 3 ? ` and ${files.length - 3} more` : "");
  const reason = files.length ? `${shown} changed` : "node_modules is missing";
  if (!install) return { action: "hint", reason, why: "kit.json sets no commands.install" };
  const argv = commandArgv(install);
  if (!argv) return { action: "hint", reason, why: `kit.json commands.install \`${install}\` needs a shell` };
  return { action: "run", reason, argv };
}

const INSTALL_TIMEOUT_MS = 600_000;

/**
 * Runs the install `adoptInstallPlan` chose and prints one line for it; never exits, since the
 * checkout already succeeded. pnpm and npm are `.cmd` shims on Windows, which Node spawns only
 * through a shell, so Windows gets the argv joined (it holds no shell syntax, `commandArgv` saw to
 * that) as `worktree-setup` does; elsewhere the argv spawns directly. Output is captured: only the
 * last lines of a failure are shown.
 */
export function installAfterAdopt(plan, top) {
  if (plan.action === "none") return;
  if (plan.action === "hint") {
    console.log(`worktree-flow: ${plan.reason}; dependencies not reinstalled (${plan.why}): run the install by hand`);
    return;
  }
  const shown = plan.argv.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(" ");
  console.log(`worktree-flow: ${plan.reason}; running \`${shown}\``);
  const options = { cwd: top, encoding: "utf8", timeout: INSTALL_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 };
  const result =
    process.platform === "win32"
      ? spawnSync(shown, { ...options, shell: true })
      : spawnSync(plan.argv[0], plan.argv.slice(1), options);
  if (result.status === 0) return console.log(`worktree-flow: \`${shown}\` done`);
  const cause = result.error ? result.error.message : `exit ${result.status ?? result.signal}`;
  const tail = `${result.stderr ?? ""}\n${result.stdout ?? ""}`.trim().split(/\r?\n/).filter(Boolean).slice(-3);
  console.log(`worktree-flow: \`${shown}\` failed (${cause}); the worktree moved, run the install by hand`);
  for (const line of tail) console.log(`    ${line.slice(0, 200)}`);
}

/** A file in `dir` as text, or null. @param {string} dir @param {string} file */
function readText(dir, file) {
  try {
    return readFileSync(join(dir, file), "utf8");
  } catch {
    return null;
  }
}

/** A file in `dir` as JSON, or null. @param {string} dir @param {string} file */
function readJsonIn(dir, file) {
  try {
    return JSON.parse(readText(dir, file) ?? "");
  } catch {
    return null;
  }
}

/**
 * How the dependencies installed in `dir` differ from its lockfile, read from the package
 * manager's own record of the install; "" when they match, or when there is nothing to compare.
 * The lockfile picks the manager: `package-lock.json` (npm), `pnpm-lock.yaml` (pnpm),
 * `yarn.lock` (yarn 1). A yarn 2+ lockfile (`__metadata:`) is not read: its install record was
 * not seen on a real install (F4, 2026-12-23).
 * @param {string} dir
 */
export function installDrift(dir) {
  if (existsSync(join(dir, "package-lock.json"))) return npmInstallDrift(dir);
  if (existsSync(join(dir, "pnpm-lock.yaml"))) return pnpmInstallDrift(dir);
  if (existsSync(join(dir, "yarn.lock"))) return yarnInstallDrift(dir);
  return "";
}

/**
 * The `packages:` keys of a pnpm lockfile (`ajv@8.20.0`), as pnpm 9 and 10 write it. Pure.
 * @param {string} text
 */
function pnpmPackageKeys(text) {
  const keys = new Set();
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) inPackages = /^packages:\s*$/.test(line);
    else if (inPackages) {
      const match = line.match(/^ {2}(['"]?)([^\s'"].*?)\1:\s*$/);
      if (match) keys.add(match[2]);
    }
  }
  return keys;
}

/** `ajv` of `ajv@8.20.0`, `@scope/x` of `@scope/x@1.0.0(peer@2)`. Pure. @param {string} key */
const packageName = (key) => key.slice(0, key.indexOf("@", 1) > 0 ? key.indexOf("@", 1) : key.length);

/**
 * pnpm: `pnpm-lock.yaml` against the copy pnpm keeps of the lockfile it installed from
 * (`node_modules/.pnpm/lock.yaml`); what it skipped on purpose (`.modules.yaml` `skipped`, the
 * optional packages for another OS) is no drift. @param {string} dir
 */
function pnpmInstallDrift(dir) {
  const pinned = pnpmPackageKeys(readText(dir, "pnpm-lock.yaml") ?? "");
  if (pinned.size === 0) return "";
  if (!existsSync(join(dir, "node_modules"))) return "node_modules is missing";
  const record = readText(dir, "node_modules/.pnpm/lock.yaml");
  if (record === null) return "pnpm's record of the install (node_modules/.pnpm/lock.yaml) is missing";
  const installed = pnpmPackageKeys(record);
  // pnpm 10 writes .modules.yaml as JSON; older versions as YAML, a `skipped:` list of `- id` lines.
  const modules = readText(dir, "node_modules/.modules.yaml") ?? "";
  let skipped = [];
  try {
    skipped = JSON.parse(modules).skipped ?? [];
  } catch {
    const block = modules.match(/^skipped:\s*\n((?:\s+-\s.*\n?)*)/m)?.[1] ?? "";
    skipped = [...block.matchAll(/-\s+['"]?([^'"\n]+)/g)].map((m) => m[1].trim());
  }
  const skip = new Set(skipped.map((id) => String(id).replace(/^\//, "")));
  const off = [...pinned].filter((key) => !installed.has(key) && !skip.has(key));
  if (off.length === 0) return "";
  const name = packageName(off[0]);
  const has = [...installed].find((key) => packageName(key) === name);
  return `${off.length} package(s) in pnpm-lock.yaml are not installed, e.g. ${off[0]} pinned, ${has ? `${has} installed` : "none installed"}`;
}

/**
 * The entries of a yarn 1 lockfile: each pattern (`ajv@^8.0.0`) and the URL it resolved to. Null
 * for a yarn 2+ lockfile. Pure. @param {string} text
 */
function yarnLockEntries(text) {
  if (/^__metadata:/m.test(text)) return null;
  const entries = new Map();
  let patterns = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^[^\s#].*:\s*$/.test(line)) {
      patterns = line.replace(/:\s*$/, "").split(/,\s*/).map((p) => p.trim().replace(/^"|"$/g, ""));
      continue;
    }
    const resolved = line.match(/^\s+resolved\s+"([^"]+)"/);
    if (resolved) for (const pattern of patterns) entries.set(pattern, resolved[1]);
  }
  return entries;
}

/**
 * yarn 1: `yarn.lock` against yarn's record of the install (`node_modules/.yarn-integrity`
 * `lockfileEntries`, each pattern and the URL it installed). @param {string} dir
 */
function yarnInstallDrift(dir) {
  const pinned = yarnLockEntries(readText(dir, "yarn.lock") ?? "");
  if (!pinned || pinned.size === 0) return "";
  if (!existsSync(join(dir, "node_modules"))) return "node_modules is missing";
  const installed = readJsonIn(dir, "node_modules/.yarn-integrity")?.lockfileEntries;
  if (!installed) return "yarn's record of the install (node_modules/.yarn-integrity) is missing";
  const off = [...pinned].filter(([pattern, url]) => installed[pattern] !== url);
  if (off.length === 0) return "";
  const file = (url) => (url ? url.replace(/#.*$/, "").split("/").pop() : null);
  const [pattern, url] = off[0];
  // What is installed under that name, when the pattern itself is not (a changed pin).
  const name = packageName(pattern);
  const has = file(installed[pattern] ?? Object.entries(installed).find(([other]) => packageName(other) === name)?.[1]);
  return `${off.length} entr${off.length === 1 ? "y in yarn.lock differs" : "ies in yarn.lock differ"} from what is installed, e.g. ${pattern} pinned to ${file(url)}, ${has ? `${has} installed` : "not installed"}`;
}

/**
 * npm: `package-lock.json` against npm's own record of the install
 * (`node_modules/.package-lock.json`, npm 7 and later). @param {string} dir
 */
export function npmInstallDrift(dir) {
  const read = (file) => readJsonIn(dir, file);
  const lock = read("package-lock.json");
  if (!lock?.packages) return "";
  // What npm leaves out on purpose is not drift: optional and dev-optional packages (fsevents,
  // a platform's esbuild), packages for another OS or CPU, links (review F27.5).
  const fits = (list, value) => !Array.isArray(list) || list.length === 0 || (list.includes(value) || (list.some((item) => item.startsWith("!")) && !list.includes(`!${value}`)));
  const pinned = Object.entries(lock.packages).filter(([path, entry]) =>
    path.startsWith("node_modules/") && !entry?.optional && !entry?.devOptional && !entry?.link && fits(entry?.os, process.platform) && fits(entry?.cpu, process.arch),
  );
  if (pinned.length === 0) return "";
  if (!existsSync(join(dir, "node_modules"))) return "node_modules is missing";
  const installed = read("node_modules/.package-lock.json")?.packages;
  if (!installed) return "npm's record of the install (node_modules/.package-lock.json) is missing";
  // An install without dev dependencies (`npm ci --omit=dev`) holds none of them: those are not drift either.
  const devOmitted = !pinned.some(([path, entry]) => entry?.dev && installed[path]);
  const off = pinned.filter(([path, entry]) => !(entry?.dev && devOmitted) && installed[path]?.version !== entry?.version);
  if (off.length === 0) return "";
  const [path, entry] = off[0];
  const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
  const has = installed[path]?.version;
  return `${off.length} package(s) differ from package-lock.json, e.g. ${name} ${has ? `${has} installed` : "not installed"}, ${entry?.version} pinned`;
}

/** The line for a base checkout whose install was stale before this landing. Pure. */
export function staleInstallLine({ drift, base, holderPath, install }) {
  const how = install ? `run \`${install}\` there` : "run the project's install there (kit.json sets no commands.install)";
  return `worktree-flow: ${holderPath} (on ${base}) was behind its own lockfile before this landing: ${drift}; scripts run from there use those packages until you ${how}. Not run here: that checkout is shared.`;
}

/**
 * The line `land` prints when what it landed changed a lockfile or manifest, so the checkout that
 * holds the base still has the dependencies of the old commit (#126); "" otherwise. A hint, never an
 * install: that checkout is shared, and installing there is the user's call. Pure.
 * @param {{ changed: string[], base: string, holderPath: string, install: string | undefined }} f
 */
export function landInstallHint({ changed, base, holderPath, install }) {
  const files = changed.filter((path) => DEPENDENCY_FILE.test(path));
  if (files.length === 0) return "";
  const shown = files.slice(0, 3).join(", ") + (files.length > 3 ? ` and ${files.length - 3} more` : "");
  const how = install ? `run \`${install}\` there` : "run the project's install there (kit.json sets no commands.install)";
  return `worktree-flow: ${shown} changed in what landed, so ${holderPath} (on ${base}) still has the dependencies of the old ${base}; scripts run from there are older than the lockfile pins until you ${how}. Not run here: that checkout is shared.`;
}
