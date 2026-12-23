// sdlc-kit: what the sdlc skills need to know about the project, read-only.
//   sdlc-kit [config] [--json]   resolved kit.json values with defaults, and which paths exist
//   sdlc-kit items [--json]      active and archived work items with their lifecycle state
//   sdlc-kit show <document>     a document bundled with the plugin (workflow, templates, contracts)
//   sdlc-kit kit-repo <plugin|path> [--json]  the GitHub repository a kit gap is opened in
//   sdlc-kit serve <dir>         serve a folder (a UI mock) on 127.0.0.1 until stopped
//   sdlc-kit stats [--since <YYYY-MM[-DD]>] [--json]  per-month process stats from git and the archive
// Called through bin/sdlc-kit (on the Bash PATH while the plugin is enabled). Node built-ins only.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gitRaw } from "../lib/git.mjs";
import { isDirectRun, isProcessPath, projectRoot, runCommand } from "../lib/hook-utils.mjs";
import { KIT_COMMANDS, KIT_DEFAULTS, KIT_FILE } from "../lib/kit-config.mjs";
import { formatKitRepo, kitRepo } from "../lib/kit-repo.mjs";

// The schema defaults and command names, from the shared kit.json reader. The stages never set up
// a checkout or start a dev server, so `install` and `dev` are not listed.
export const DEFAULT_PATHS = KIT_DEFAULTS.paths;
const COMMANDS = KIT_COMMANDS.filter((name) => name !== "install" && name !== "dev");
const ARCHIVE_DIR = "archive";
const LIFECYCLE_DOCS = ["intent.md", "spec.md", "plan.md"];

/** kit.json at the root: `{ found, data, error }`. A missing file is not an error. */
export function readKit(root) {
  const file = join(root, KIT_FILE);
  if (!existsSync(file)) return { found: false, data: {}, error: null };
  try {
    const data = JSON.parse(readFileSync(file, "utf8"));
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      return { found: true, data: {}, error: "kit.json does not parse (not a JSON object)" };
    }
    return { found: true, data, error: null };
  } catch (err) {
    // Worded as the shared reader words it (#119).
    return { found: true, data: {}, error: `kit.json does not parse (${err.message})` };
  }
}

/** Root first, the shape `resolveBase` and the stats take as `run`. */
const git = (root, args) => gitRaw(args, root);

/** Base branch: kit.json, else a `dev` branch (local or on origin), else origin/HEAD, else a local main or master. */
export function resolveBase(root, kit, run = git) {
  if (typeof kit.baseBranch === "string" && kit.baseBranch) return { name: kit.baseBranch, source: "kit.json" };
  for (const ref of ["refs/heads/dev", "refs/remotes/origin/dev"]) {
    if (run(root, ["rev-parse", "--verify", "--quiet", ref]) !== null) return { name: "dev", source: "dev branch" };
  }
  const head = run(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (head && head.trim()) return { name: head.trim().replace(/^origin\//, ""), source: "origin/HEAD" };
  for (const name of ["main", "master"]) {
    if (run(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]) !== null) {
      return { name, source: "local branch" };
    }
  }
  return { name: null, source: "unknown" };
}

/** The recipe index inside the recipes folder, if any. */
export function recipeIndex(root, recipesPath) {
  for (const name of ["README.md", "index.md"]) {
    const rel = `${recipesPath}/${name}`;
    if (existsSync(join(root, rel))) return rel;
  }
  return null;
}

export function resolveConfig(root, kitResult, run = git) {
  const kit = kitResult.data;
  const paths = { ...DEFAULT_PATHS, ...(kit.paths && typeof kit.paths === "object" ? kit.paths : {}) };
  const commands = {};
  for (const name of COMMANDS) commands[name] = typeof kit.commands?.[name] === "string" ? kit.commands[name] : null;
  return {
    root,
    kitJson: kitResult.found ? (kitResult.error ? "invalid" : "found") : "missing",
    kitError: kitResult.error,
    project: kit.project ?? null,
    baseBranch: resolveBase(root, kit, run),
    itemPrefix: kit.itemPrefix ?? null,
    ledger: kit.ledger === true,
    paths,
    exists: Object.fromEntries(Object.entries(paths).map(([key, rel]) => [key, existsSync(join(root, rel))])),
    recipeIndex: recipeIndex(root, paths.recipes),
    commands,
    hooksOff: Array.isArray(kit.hooks?.off) ? kit.hooks.off : [],
    codegraph: existsSync(join(root, ".codegraph")),
  };
}

/** `key: value` pairs of a leading `---` front-matter block. */
export function frontMatter(text) {
  if (typeof text !== "string") return null;
  const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
  if (!m) return {};
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

/**
 * Checkbox steps of a plan, outside fenced code blocks and HTML comments (template comments and
 * copied examples are not steps).
 */
export function countSteps(text) {
  if (typeof text !== "string") return null;
  let done = 0;
  let total = 0;
  let fence = false;
  let comment = false;
  for (const raw of text.split(/\r?\n/)) {
    let line = raw;
    if (!comment && /^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (comment) {
      const end = line.indexOf("-->");
      if (end === -1) continue;
      comment = false;
      line = line.slice(end + 3);
    }
    line = line.replace(/<!--[\s\S]*?-->/g, "");
    const open = line.indexOf("<!--");
    if (open !== -1) {
      comment = true;
      line = line.slice(0, open);
    }
    const box = /^\s*[-*]\s+\[([ xX])\]\s/.exec(line);
    if (!box) continue;
    total += 1;
    if (box[1] !== " ") done += 1;
  }
  return { done, total };
}

function committed(root, rel, run) {
  return run(root, ["show", `HEAD:${rel}`]);
}

function readMaybe(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function docState(root, rel, run) {
  const working = readMaybe(join(root, rel));
  const head = committed(root, rel, run);
  if (working === null && head === null) return null;
  return {
    committed: head === null ? null : frontMatter(head).status ?? "none",
    working: working === null ? null : frontMatter(working).status ?? "none",
    dirty: working !== head,
    committedSteps: rel.endsWith("plan.md") ? countSteps(head) : undefined,
    workingSteps: rel.endsWith("plan.md") ? countSteps(working) : undefined,
  };
}

function subdirs(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => !name.startsWith(".") && statSync(join(dir, name)).isDirectory())
    .sort();
}

export function listItems(root, sdlcPath, run = git) {
  const base = join(root, sdlcPath);
  const active = subdirs(base)
    .filter((name) => name !== ARCHIVE_DIR)
    .map((slug) => {
      const docs = {};
      for (const doc of LIFECYCLE_DOCS) {
        const state = docState(root, `${sdlcPath}/${slug}/${doc}`, run);
        if (state) docs[doc] = state;
      }
      const intent = frontMatter(readMaybe(join(base, slug, "intent.md"))) ?? {};
      return {
        slug,
        branch: intent.branch ?? null,
        base: intent.base ?? null,
        ticket: intent.ticket ?? null,
        mock: intent.mock || "none",
        docs,
      };
    });
  const archived = subdirs(join(base, ARCHIVE_DIR));
  return { root: sdlcPath, active, archived };
}

function fmtState(name, s) {
  if (!s) return null;
  let out = `${name} ${s.committed ?? "uncommitted"}`;
  if (s.dirty) out += ` (working: ${s.working ?? "deleted"})`;
  if (s.committedSteps) out += ` · steps ${s.committedSteps.done}/${s.committedSteps.total} committed`;
  if (s.dirty && s.workingSteps) out += `, ${s.workingSteps.done}/${s.workingSteps.total} in working tree`;
  return out;
}

function formatConfig(c) {
  const lines = [`root: ${c.root}`];
  lines.push(
    c.kitJson === "found"
      ? "kit.json: found"
      : c.kitJson === "missing"
        ? "kit.json: missing (defaults below)"
        : `kit.json: INVALID (${c.kitError}); defaults below`,
  );
  lines.push(`project: ${c.project ?? "(not set)"}`);
  lines.push(`baseBranch: ${c.baseBranch.name ?? "(unknown: ask the user)"} [${c.baseBranch.source}]`);
  lines.push(`itemPrefix: ${c.itemPrefix ?? "(none)"}`);
  lines.push(`ledger: ${c.ledger}`);
  lines.push("paths:");
  for (const [key, rel] of Object.entries(c.paths)) lines.push(`  ${key}: ${rel} (${c.exists[key] ? "exists" : "missing"})`);
  lines.push(`recipe index: ${c.recipeIndex ?? "(none)"}`);
  lines.push("commands:");
  for (const [key, cmd] of Object.entries(c.commands)) lines.push(`  ${key}: ${cmd ?? "(none: skip this step)"}`);
  if (c.hooksOff.length) lines.push(`hooks.off: ${c.hooksOff.join(", ")}`);
  lines.push(`codegraph index: ${c.codegraph ? "yes" : "no (impact check by grep)"}`);
  return lines.join("\n");
}

export function formatItems(r) {
  const lines = [`items under ${r.root}:`];
  if (!r.active.length) lines.push("  (no active items)");
  for (const item of r.active) {
    const parts = Object.entries(item.docs).map(([doc, s]) => fmtState(doc.replace(/\.md$/, ""), s));
    const meta = [
      item.ticket && item.ticket !== "none" ? item.ticket : null,
      item.branch && item.branch !== "none" ? `branch ${item.branch}` : null,
      item.mock !== "none" ? `mock ${item.mock}` : null,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(`  ${item.slug}${meta ? ` [${meta}]` : ""}: ${parts.length ? parts.join(" · ") : "no lifecycle documents"}`);
  }
  lines.push(`archived: ${r.archived.length}${r.archived.length ? ` (latest: ${r.archived.at(-1)})` : ""}`);
  return lines.join("\n");
}

/**
 * Documents bundled with the plugin, printed by `sdlc-kit show <name>`. Skills read them through
 * this command because the plugin folder lies outside the project, where a file read asks for
 * permission each time.
 */
export const BUNDLED = {
  workflow: "references/workflow.md",
  simplification: "references/simplification.md",
  verification: "references/verification.md",
  "intent-template": "skills/intent/assets/template.md",
  "plan-template": "skills/plan/assets/template.md",
};
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));

export function show(name, pluginRoot = PLUGIN_ROOT) {
  const rel = BUNDLED[name];
  if (!rel) return null;
  return readFileSync(join(pluginRoot, rel), "utf8");
}

/** Product paths when `kit.json` `stats.productPaths` is not set. */
const DEFAULT_PRODUCT_PATHS = Object.freeze(["src/"]);

/** Whether a repo-relative path is one of `roots` (a folder, written with or without `/`, or a file). */
function underAny(path, roots) {
  return roots.some((root) => {
    const bare = root.replace(/\/+$/, "");
    return bare !== "" && (path === bare || path.startsWith(`${bare}/`));
  });
}

/**
 * `kit.json` `stats.productPaths` as a list, else `DEFAULT_PRODUCT_PATHS`; and the process paths:
 * the docs, decisions, recipes, evolution, ledger and `<sdlc>` folders, plus the agent layer
 * (`isProcessPath`: CLAUDE.md, AGENTS.md, kit.json, `.claude/…`).
 * @param {Record<string, any>} kit @param {Record<string, string>} paths
 */
export function statsPaths(kit, paths) {
  const listed = kit?.stats?.productPaths;
  const product = Array.isArray(listed) && listed.some((p) => typeof p === "string" && p.trim()) ? listed.filter((p) => typeof p === "string" && p.trim()) : [...DEFAULT_PRODUCT_PATHS];
  const process = ["docs", "decisions", "recipes", "evolution", "ledger", "sdlc"].map((key) => paths[key]).filter(Boolean);
  return { product, process };
}

/**
 * One commit's kind: `product` when it touches a product path; else `process` when its subject is
 * a `chore` or every file is a process path; else `other`.
 * @param {{ subject: string, files: string[] }} commit @param {{ product: string[], process: string[] }} roots
 */
export function commitKind({ subject, files }, roots) {
  if (files.some((file) => underAny(file, roots.product))) return "product";
  if (/^chore(\(|!|:)/.test(subject)) return "process";
  if (files.length > 0 && files.every((file) => underAny(file, roots.process) || isProcessPath(file))) return "process";
  return "other";
}

/**
 * Non-merge commits reachable from HEAD, oldest last, as `{ month, subject, files }`; `since` is
 * passed to `git log --since`. @param {string} root @param {string | null} since
 */
function readCommits(root, since, run = git) {
  const args = ["log", "--no-merges", "--format=%x1e%aI%x1f%s", "--name-only"];
  if (since) args.push(`--since=${since}`);
  const out = run(root, args);
  if (out === null) return [];
  return out
    .split("\x1e")
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [head, ...rest] = chunk.split("\n");
      const [date, subject = ""] = head.split("\x1f");
      return { month: date.slice(0, 7), subject, files: rest.map((line) => line.trim()).filter(Boolean) };
    });
}

/** Lines of a Markdown text outside fenced code blocks and HTML comments. @param {string} text */
function proseLines(text) {
  const lines = [];
  let fence = false;
  for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    else if (!fence) lines.push(line);
  }
  return lines;
}

const DEVIATION = /^\s*[-*]\s+(?:D\d+\.\s+)?\**(IMPROVED|FORCED|BLOCKED)\b/;
const STEP = /^\s*[-*]\s+\[[ xX]\]\s/;
const VERDICT_FAIL = (line) => /\bverif/i.test(line) && /\bFAIL\b/.test(line);
/** A line that starts something (a heading, list item or paragraph), not a wrapped continuation. */
const STARTS = (line) => /^(?:#|\S|\s*[-*]\s|\s*\d+\.\s)/.test(line);

/**
 * What one archived item's records say, by heuristics that hold across the record formats kit
 * versions wrote: verifier `FAIL` verdicts (lines in plan.md or evidence.md naming a verifier or
 * verification and `FAIL`, deduplicated by the revision they name), correction steps (plan
 * checkboxes that say "correction" or record a verifier FAIL) and deviations by type.
 * @param {string} plan @param {string} [evidence]
 */
export function itemCounts(plan, evidence = "") {
  const counts = { fails: 0, corrections: 0, IMPROVED: 0, FORCED: 0, BLOCKED: 0 };
  const failKeys = new Set();
  for (const [file, text] of [["plan", plan ?? ""], ["evidence", evidence ?? ""]]) {
    for (const line of proseLines(text)) {
      const deviation = DEVIATION.exec(line);
      if (deviation) {
        if (file === "plan") counts[deviation[1]] += 1;
        continue;
      }
      if (file === "plan" && STEP.test(line) && (/\bcorrections?\b/i.test(line) || VERDICT_FAIL(line))) counts.corrections += 1;
      if (STARTS(line) && VERDICT_FAIL(line)) failKeys.add(/\b[0-9a-f]{7,40}\b/.exec(line)?.[0] ?? line.trim().toLowerCase());
    }
  }
  counts.fails = failKeys.size;
  return counts;
}

/**
 * Per-month process stats from git and `<sdlc>/archive/`, read-only. An archived item counts in
 * the month its folder name starts with (`YYYY-MM-DD-<slug>`), with its verdicts, corrections and
 * deviations. @param {string} root @param {{ since?: string | null, kit?: Record<string, any>, paths?: Record<string, string> }} [options]
 */
export function collectStats(root, { since = null, kit = {}, paths = DEFAULT_PATHS } = {}, run = git) {
  const roots = statsPaths(kit, paths);
  /** @type {Map<string, Record<string, number>>} */
  const months = new Map();
  const row = (month) => {
    if (!months.has(month)) months.set(month, { product: 0, process: 0, other: 0, archived: 0, fails: 0, corrections: 0, IMPROVED: 0, FORCED: 0, BLOCKED: 0 });
    return months.get(month);
  };
  for (const commit of readCommits(root, since, run)) row(commit.month)[commitKind(commit, roots)] += 1;
  const archive = join(root, paths.sdlc, ARCHIVE_DIR);
  for (const name of subdirs(archive)) {
    const date = /^(\d{4}-\d{2})-\d{2}-/.exec(name);
    if (!date || (since && name.slice(0, since.length) < since)) continue;
    const counts = itemCounts(readMaybe(join(archive, name, "plan.md")) ?? "", readMaybe(join(archive, name, "evidence.md")) ?? "");
    const target = row(date[1]);
    target.archived += 1;
    for (const [key, value] of Object.entries(counts)) target[key] += value;
  }
  const list = [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, counts]) => ({ month, ...counts }));
  return { since, productPaths: roots.product, processPaths: roots.process, months: list };
}

const STAT_COLUMNS = [
  ["product", "Product commits"],
  ["process", "Process commits"],
  ["other", "Other commits"],
  ["archived", "Items archived"],
  ["fails", "Verifier FAIL"],
  ["corrections", "Correction steps"],
  ["IMPROVED", "IMPROVED"],
  ["FORCED", "FORCED"],
  ["BLOCKED", "BLOCKED"],
];

export function formatStats(stats) {
  const lines = [`process stats${stats.since ? ` since ${stats.since}` : ""} (product paths: ${stats.productPaths.join(", ")})`];
  if (stats.months.length === 0) return [...lines, "(no commits or archived items)"].join("\n");
  lines.push(`| Month | ${STAT_COLUMNS.map(([, label]) => label).join(" | ")} |`);
  lines.push(`| --- |${" ---: |".repeat(STAT_COLUMNS.length)}`);
  const total = Object.fromEntries(STAT_COLUMNS.map(([key]) => [key, 0]));
  for (const month of stats.months) {
    lines.push(`| ${month.month} | ${STAT_COLUMNS.map(([key]) => month[key]).join(" | ")} |`);
    for (const [key] of STAT_COLUMNS) total[key] += month[key];
  }
  lines.push(`| Total | ${STAT_COLUMNS.map(([key]) => total[key]).join(" | ")} |`);
  return lines.join("\n");
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

/** The file under `root` (a real path) a request path names, or an HTTP status when there is none. */
function resolveServed(root, rawPath) {
  let path;
  try {
    path = decodeURIComponent(rawPath.split(/[?#]/)[0]);
  } catch {
    return 400;
  }
  let file = join(root, path);
  const inside = (p) => {
    const rel = relative(root, p);
    return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  };
  if (!inside(file)) return 403;
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) return 404;
  // A link inside the folder that points out of it (an index.html too) is refused.
  file = realpathSync(file);
  if (!inside(file)) return 403;
  return statSync(file).isFile() ? file : 404;
}

/** Loopback names a request may carry in its Host header; any other is a page on another name (DNS rebinding). */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const loopbackHost = (host) => LOOPBACK_HOSTS.has((host ?? "").toLowerCase().replace(/:\d+$/, ""));

/**
 * Serves `dir` on 127.0.0.1 (GET and HEAD only, never outside the folder, only to a loopback
 * Host, no caching so a reload shows the latest edit). Resolves to `{ server, url }` once listening.
 */
export function serveFolder(dir, { port = 0 } = {}) {
  const root = realpathSync(dir);
  const server = createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const fail = (status) => res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }).end(`${status}\n`);
    if (!loopbackHost(req.headers.host)) return fail(403);
    let file;
    let body;
    try {
      // A file it cannot read, or one replaced between the checks, answers 500; the server stays up.
      file = resolveServed(root, req.url ?? "/");
      if (typeof file === "number") return fail(file);
      body = readFileSync(file);
    } catch {
      return fail(500);
    }
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": body.length,
      "Cache-Control": "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      // Past start-up an error is logged, never left to stop the process.
      server.off("error", reject);
      server.on("error", (err) => console.error(`sdlc-kit serve: ${err.message}`));
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/` });
    });
  });
}

const USAGE = `Use: sdlc-kit [config|items] [--json] | sdlc-kit show <${Object.keys(BUNDLED).join("|")}> | sdlc-kit kit-repo <plugin|path> [--json] | sdlc-kit serve <dir> | sdlc-kit stats [--since <YYYY-MM[-DD]>] [--json]`;

export function main(argv, { root = projectRoot(), out = console.log, configDir } = {}) {
  const json = argv.includes("--json");
  const sinceAt = argv.indexOf("--since");
  const since = sinceAt === -1 ? null : (argv[sinceAt + 1] ?? "");
  const words = argv.filter((a, i) => !a.startsWith("-") && !(sinceAt !== -1 && i === sinceAt + 1));
  const cmd = words[0] ?? "config";
  if (cmd === "stats") {
    if (since !== null && !/^\d{4}-\d{2}(-\d{2})?$/.test(since)) {
      out(`sdlc-kit: --since takes a date as YYYY-MM or YYYY-MM-DD, not "${since}". ${USAGE}`);
      return 2;
    }
    const kitResult = readKit(root);
    if (kitResult.error) process.stderr.write(`sdlc-kit: ${kitResult.error}; ran on the defaults.\n`);
    // git reads a bare `YYYY-MM` as no date at all and lists nothing; start the month on its first day.
    const from = since && since.length === 7 ? `${since}-01` : since;
    const stats = collectStats(root, { since: from, kit: kitResult.data, paths: resolveConfig(root, kitResult).paths });
    out(json ? JSON.stringify(stats, null, 2) : formatStats(stats));
    return 0;
  }
  if (cmd === "kit-repo") {
    const result = kitRepo(words[1] ?? "", configDir ? { root, dir: configDir } : { root });
    out(json ? JSON.stringify(result, null, 2) : formatKitRepo(result));
    return result.repo ? 0 : 1;
  }
  if (cmd === "show") {
    const text = show(words[1]);
    if (text === null) {
      out(`sdlc-kit: unknown document "${words[1] ?? ""}". ${USAGE}`);
      return 2;
    }
    out(text.trimEnd());
    return 0;
  }
  if (cmd === "serve") {
    const dir = words[1];
    if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) {
      out(`sdlc-kit: serve needs a folder; "${dir ?? ""}" is not one. ${USAGE}`);
      return 2;
    }
    serveFolder(dir).then(
      ({ url }) => out(`serving ${dir} at ${url} (stop the process to end it)`),
      (err) => {
        out(`sdlc-kit: serve failed: ${err.message}`);
        process.exitCode = 1;
      },
    );
    return 0;
  }
  const kitResult = readKit(root);
  // `config` shows it in its own report; the others name it on stderr, so --json stays JSON (#119).
  if (kitResult.error && cmd !== "config") process.stderr.write(`sdlc-kit: ${kitResult.error}; ran on the defaults.\n`);
  const config = resolveConfig(root, kitResult);
  if (cmd === "config") {
    out(json ? JSON.stringify(config, null, 2) : formatConfig(config));
    return 0;
  }
  if (cmd === "items") {
    const items = listItems(root, config.paths.sdlc);
    out(json ? JSON.stringify(items, null, 2) : formatItems(items));
    return 0;
  }
  out(`sdlc-kit: unknown command "${cmd}". ${USAGE}`);
  return 2;
}

if (isDirectRun(import.meta.url)) await runCommand("sdlc-kit", main);
