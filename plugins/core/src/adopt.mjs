// `kit adopt`: puts a project on the kit. Dry run by default; `--write` applies it.
//
// 1. A starter kit.json, only when there is none: project name, base branch (an integration
//    branch such as `dev` before the default branch), the SDLC folder that already holds items,
//    the check, lint, test and build commands from package.json (else Python tools or Makefile
//    targets), and the dev server port from .claude/launch.json.
// 2. .claude/settings.json: the marketplaces in `extraKnownMarketplaces` (the base, plus any
//    overlay, both needed for overlay dependencies, docs/spikes.md S3a) and the plugins in
//    `enabledPlugins`, and the allow rules for the kit commands the stages run on their own
//    (`PLUGIN_ALLOW`), so a build's batch commits do not stop on a permission prompt. Only adds
//    keys and rules; never changes or removes one the file has.
// 3. Lists the local files the kit now supplies. Deletes nothing.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BASE_MARKETPLACE } from "./doctor.mjs";
import { applyJsonEdits } from "./json-text.mjs";
import { KIT_FILE } from "../lib/kit-config.mjs";
import { findKitCopies } from "./kit-owned.mjs";

export const SCHEMA_URL = "https://raw.githubusercontent.com/3meyc/agent-kit/stable/schema/kit.schema.json";
export const BASE_SOURCE = "3meyc/agent-kit#stable";

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** `owner/repo#ref` → a GitHub marketplace source. */
export function githubSource(spec) {
  const [repo, ref] = spec.split("#");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`not an owner/repo: ${spec}`);
  return ref ? { source: "github", repo, ref } : { source: "github", repo };
}

function packageRunner(projectDir) {
  if (existsSync(join(projectDir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(projectDir, "yarn.lock"))) return "yarn";
  if (existsSync(join(projectDir, "bun.lockb")) || existsSync(join(projectDir, "bun.lock"))) return "bun";
  return "npm";
}

/** Branch names a repo integrates on before its default branch, in the order they are tried. */
export const INTEGRATION_BRANCHES = ["dev", "develop", "development"];

/**
 * The branch work lands on: an integration branch (`dev`, `develop`, `development`) the repo has
 * locally or on `origin`, else `origin/HEAD`, else the current branch, else `main`. A repo whose
 * default branch is `main` but whose work lands on `dev` gets `dev`.
 */
export function baseBranch(projectDir) {
  const git = (...args) => spawnSync("git", args, { cwd: projectDir, encoding: "utf8" });
  for (const name of INTEGRATION_BRANCHES) {
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) {
      if (git("rev-parse", "--verify", "--quiet", ref).status === 0) return name;
    }
  }
  const head = git("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
  if (head.status === 0 && head.stdout.trim()) return head.stdout.trim().replace(/^origin\//, "");
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  return branch.status === 0 && branch.stdout.trim() && branch.stdout.trim() !== "HEAD" ? branch.stdout.trim() : "main";
}

/** Folders a project may keep its SDLC items in, the schema default first. */
const SDLC_CANDIDATES = ["docs/sdlc", "intent", "docs/intent", "specs", "docs/specs"];

/**
 * The folder that already holds SDLC items: one with `<slug>/intent.md` or an `archive/` folder of
 * them, or null when none does (the schema default then applies).
 */
export function sdlcPath(projectDir) {
  const holdsItems = (dir) => {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return false;
    return readdirSync(dir).some((name) => {
      const sub = join(dir, name);
      if (!statSync(sub).isDirectory()) return false;
      if (existsSync(join(sub, "intent.md"))) return true;
      return name === "archive" && readdirSync(sub).some((item) => existsSync(join(sub, item, "intent.md")));
    });
  };
  return SDLC_CANDIDATES.find((rel) => holdsItems(join(projectDir, rel))) ?? null;
}

/** Whether a pyproject.toml has a `[tool.<name>]` table. */
function pyTool(pyproject, name) {
  return new RegExp(`^\\[tool\\.${name}(?:\\.|\\])`, "m").test(pyproject);
}

/**
 * Commands a project without package.json scripts declares another way: Python tools (pytest,
 * ruff, mypy, through `uv run` when the repo has `uv.lock`), then Makefile targets.
 * @param {string} projectDir @param {Record<string, string>} have the commands already found
 */
export function otherCommands(projectDir, have = {}) {
  const commands = {};
  const set = (name, command) => {
    if (!have[name] && !commands[name]) commands[name] = command;
  };
  const pyproject = existsSync(join(projectDir, "pyproject.toml")) ? readFileSync(join(projectDir, "pyproject.toml"), "utf8") : null;
  if (pyproject !== null || existsSync(join(projectDir, ".python-version"))) {
    const run = existsSync(join(projectDir, "uv.lock")) ? "uv run " : "";
    const text = pyproject ?? "";
    if (pyTool(text, "mypy") || existsSync(join(projectDir, "mypy.ini"))) set("check", `${run}mypy .`);
    if (pyTool(text, "ruff") || existsSync(join(projectDir, "ruff.toml")) || existsSync(join(projectDir, ".ruff.toml"))) set("lint", `${run}ruff check .`);
    if (pyTool(text, "pytest") || existsSync(join(projectDir, "pytest.ini")) || existsSync(join(projectDir, "tests"))) set("test", `${run}pytest`);
  }
  const makefile = existsSync(join(projectDir, "Makefile")) ? readFileSync(join(projectDir, "Makefile"), "utf8") : "";
  for (const name of ["check", "lint", "test", "build"]) {
    if (new RegExp(`^${name}\\s*:`, "m").test(makefile)) set(name, `make ${name}`);
  }
  return commands;
}

/**
 * The repo's own name: the `origin` repository, else the main checkout's folder. Never the
 * folder itself first, which in a linked worktree is the worktree's generated name.
 */
export function repoName(projectDir) {
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: projectDir, encoding: "utf8" });
    return result.status === 0 ? result.stdout.trim() : "";
  };
  const remote = git("remote", "get-url", "origin").replace(/\/+$/, "").replace(/\.git$/, "");
  if (remote) return basename(remote.replace(/:/g, "/"));
  const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common && basename(common) === ".git") return basename(dirname(common));
  return basename(projectDir);
}

/** A starter kit.json drawn from what the project already declares. */
export function starterKitJson(projectDir) {
  const project = repoName(projectDir).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "") || "my-app";
  const kit = { $schema: SCHEMA_URL, project, baseBranch: baseBranch(projectDir), ledger: false };
  const scripts = readJson(join(projectDir, "package.json"))?.scripts ?? {};
  const runner = packageRunner(projectDir);
  const commands = {};
  const pick = (name, candidates) => {
    const script = candidates.find((candidate) => typeof scripts[candidate] === "string");
    if (script) commands[name] = runner === "npm" && script !== "test" ? `npm run ${script}` : `${runner} ${script === "test" ? "test" : `run ${script}`}`;
  };
  pick("check", ["check", "typecheck"]);
  pick("lint", ["lint:check", "lint"]);
  pick("test", ["test"]);
  pick("build", ["build"]);
  Object.assign(commands, otherCommands(projectDir, commands));
  if (Object.keys(commands).length > 0) kit.commands = commands;
  const sdlc = sdlcPath(projectDir);
  if (sdlc && sdlc !== "docs/sdlc") kit.paths = { sdlc };
  const port = readJson(join(projectDir, ".claude", "launch.json"))?.configurations?.find((entry) => Number.isInteger(entry?.port))?.port;
  if (port) kit.devServer = { port };
  return kit;
}

/**
 * The settings.json after adoption, and what changed.
 * @param {Record<string, any>} settings
 * @param {{ marketplaces: Record<string, object>, plugins: string[], allow?: string[] }} wanted
 */
export function mergeSettings(settings, wanted) {
  const next = structuredClone(settings);
  const changes = [];
  // The same additions as text edits, so the write leaves the file's own layout alone (#77).
  const edits = [];
  for (const rule of wanted.allow ?? []) {
    next.permissions ??= {};
    next.permissions.allow ??= [];
    if (!Array.isArray(next.permissions.allow) || next.permissions.allow.includes(rule)) continue;
    next.permissions.allow.push(rule);
    changes.push(`permissions.allow += ${rule}`);
    edits.push({ op: "push", path: ["permissions", "allow"], value: rule });
  }
  for (const [name, source] of Object.entries(wanted.marketplaces)) {
    if (next.extraKnownMarketplaces?.[name]) continue;
    next.extraKnownMarketplaces ??= {};
    next.extraKnownMarketplaces[name] = { source };
    changes.push(`extraKnownMarketplaces.${name} = ${source.repo}${source.ref ? `#${source.ref}` : ""}`);
    edits.push({ op: "set", path: ["extraKnownMarketplaces", name], value: { source } });
  }
  for (const id of wanted.plugins) {
    if (next.enabledPlugins && id in next.enabledPlugins) {
      if (next.enabledPlugins[id] !== true) changes.push(`left as is: enabledPlugins.${id} = ${JSON.stringify(next.enabledPlugins[id])}`);
      continue;
    }
    next.enabledPlugins ??= {};
    next.enabledPlugins[id] = true;
    changes.push(`enabledPlugins.${id} = true`);
    edits.push({ op: "set", path: ["enabledPlugins", id], value: true });
  }
  return { settings: next, changes, edits };
}

/**
 * The settings file's new text: the original with only adopt's additions put in (#77), so
 * compact objects and formatter output survive. Falls back to a full re-serialisation, said in
 * `rewritten`, when the text edit would not read back as the merged settings.
 * @param {string | null} original the file's text, null when there is none
 * @param {Record<string, any>} settings the merged settings
 * @param {{ op: "set" | "push", path: string[], value: unknown }[]} edits
 */
export function settingsText(original, settings, edits) {
  const full = `${JSON.stringify(settings, null, 2)}\n`;
  if (original === null) return { text: full, rewritten: false };
  try {
    const text = applyJsonEdits(original, edits);
    if (isDeepStrictEqual(JSON.parse(text), settings)) return { text, rewritten: false };
  } catch {
    // Falls through to the full write below.
  }
  return { text: full, rewritten: true };
}

/**
 * The kit commands a stage runs on its own, per base plugin, as project allow rules: a commit
 * through `/git` runs in a forked agent, which may not get the command's own `allowed-tools`
 * (docs/spikes.md S5), so in the default permission mode each batch commit would stop on a prompt.
 * Every one of them commits by explicit path or only reads, except `git-push-session`, which pushes
 * a branch and never forces, and `git-branch-session`, which creates or renames one and never
 * deletes or forces. Each refuses any argument of its own it does not expect before git runs,
 * where a `git push` or `git branch` rule would also pass `--force` or `-D`, since a rule's `*`
 * matches any text. That guards only their own arguments: whether Claude Code's matcher also stops
 * a second command chained after one, a substitution or an environment prefix is unverified
 * (docs/spikes.md S12). `git-branch-context`
 * is core's command, listed under session because session's stages are the ones that run it on their own.
 */
export const PLUGIN_ALLOW = Object.freeze({
  session: [
    "Bash(git-commit-session:*)",
    "Bash(session-ledger:*)",
    "Bash(git-branch-context:*)",
    "Bash(preflight:*)",
    "Bash(git-push-session:*)",
    "Bash(git-branch-session:*)",
  ],
  sdlc: ["Bash(sdlc-kit:*)"],
});

/** Allow rules for the base plugins being adopted. @param {string[]} plugins */
export function allowRules(plugins) {
  return [...new Set(plugins)].flatMap((name) => PLUGIN_ALLOW[name] ?? []);
}

/**
 * The base plugins a settings file already enables (`<name>@agent-kit: true`), so a project that
 * enabled `session` or `sdlc` earlier gets their allow rules from a plain `kit adopt`.
 * @param {Record<string, any>} settings
 */
export function enabledBasePlugins(settings) {
  const suffix = `@${BASE_MARKETPLACE}`;
  return Object.entries(settings?.enabledPlugins ?? {})
    .filter(([id, on]) => on === true && id.endsWith(suffix))
    .map(([id]) => id.slice(0, -suffix.length));
}

/**
 * Parse `adopt` arguments.
 * @param {string[]} args
 */
export function parseAdoptArgs(args) {
  const options = { write: false, base: BASE_SOURCE, plugins: ["core"], overlays: {}, overlayPlugins: [] };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const value = () => {
      if (args[i + 1] === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      return args[i];
    };
    if (arg === "--write") options.write = true;
    else if (arg === "--base") options.base = value();
    else if (arg === "--plugins") options.plugins = value().split(",").map((name) => name.trim()).filter(Boolean);
    else if (arg === "--overlay") {
      const [name, spec] = value().split("=");
      if (!name || !spec) throw new Error("--overlay takes name=owner/repo[#ref]");
      options.overlays[name] = spec;
    } else if (arg === "--overlay-plugin") options.overlayPlugins.push(value());
    else throw new Error(`unknown option ${arg}`);
  }
  if (!options.plugins.includes("core")) options.plugins.unshift("core");
  return options;
}

export function runAdopt(projectDir, args, print = console.log) {
  const options = parseAdoptArgs(args);
  const verb = options.write ? "" : "would ";
  let step = 0;
  const heading = (text) => print(`${(step += 1)}. ${text}`);

  const kitPath = join(projectDir, KIT_FILE);
  heading(KIT_FILE);
  if (existsSync(kitPath)) print(`   kept: ${KIT_FILE} exists; \`kit doctor\` checks it`);
  else {
    const kit = starterKitJson(projectDir);
    if (options.write) writeFileSync(kitPath, `${JSON.stringify(kit, null, 2)}\n`);
    print(`   ${verb}write a starter ${KIT_FILE}:`);
    for (const line of JSON.stringify(kit, null, 2).split("\n")) print(`     ${line}`);
  }

  heading(".claude/settings.json");
  const settingsPath = join(projectDir, ".claude", "settings.json");
  const original = existsSync(settingsPath) ? readFileSync(settingsPath, "utf8") : null;
  const current = original === null ? {} : readJson(settingsPath);
  if (current === null) {
    print("   FAIL .claude/settings.json does not parse; fix it, then run adopt again");
    return 1;
  }
  const marketplaces = { [BASE_MARKETPLACE]: githubSource(options.base) };
  for (const [name, spec] of Object.entries(options.overlays)) marketplaces[name] = githubSource(spec);
  const plugins = [...options.plugins.map((name) => (name.includes("@") ? name : `${name}@${BASE_MARKETPLACE}`)), ...options.overlayPlugins];
  const allow = allowRules([...options.plugins.filter((name) => !name.includes("@")), ...enabledBasePlugins(current)]);
  const { settings, changes, edits } = mergeSettings(current, { marketplaces, plugins, allow });
  if (edits.length === 0) {
    if (changes.length === 0) print("   kept: already declares these marketplaces, plugins and allow rules");
    for (const change of changes) print(`   ${change}`);
  } else {
    for (const change of changes) print(`   ${change.startsWith("left") ? "" : verb}${change}`);
    const { text, rewritten } = settingsText(original, settings, edits);
    if (rewritten) print(`   ${verb}rewrite the whole file: its layout could not be kept`);
    if (options.write) {
      mkdirSync(join(projectDir, ".claude"), { recursive: true });
      writeFileSync(settingsPath, text);
    }
  }

  heading("Local files the kit now supplies (nothing deleted)");
  const copies = findKitCopies(projectDir);
  if (copies.length === 0) print("   none");
  for (const copy of copies) print(`   - ${copy.path} — ${copy.plugin}${copy.note ? ` (${copy.note})` : ""}`);
  if (!options.write) print("\nDry run: nothing written. Run again with --write to apply.");
  else print("\nWritten. Commit kit.json and .claude/settings.json; each teammate installs the kit plugins once at user scope (docs/using.md § 1).");
  return 0;
}
