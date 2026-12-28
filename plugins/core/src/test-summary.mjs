// `test-summary`: the result of a test run, read from the JUnit and coverage files the run wrote,
// in a few lines: the totals, each failure with its first message line and `file:line`, and the
// coverage totals. For test output RTK cannot condense — a Vitest run that names its own reporter
// comes through the `rtk vitest` filter raw and cut at 2,000 characters, totals and coverage lost
// (#94); a plain run is condensed from rtk 1.4.0 on, browser mode included — so the agent
// runs the tests with their output sent to a scratch file outside the repo (or one git ignores, so
// core's shell-guard does not take it for an edit), then this, instead of grepping the log.
//
//   test-summary [--junit <file>] [--coverage <file>] [--failures <n>]
//
// Without `--junit` it takes the first of `coverage/junit.xml`, `junit.xml`, `test-results/junit.xml`,
// `reports/junit.xml`, `.vitest/junit/output.xml` (where Vitest 5's JUnit reporter writes when no
// file is named); without `--coverage`, the first of `coverage/coverage-summary.json`,
// `coverage/cobertura-coverage.xml`, `coverage/lcov.info` (none: no coverage line). Paths are from
// the current folder. Exit 0 when nothing failed, 1 when a test failed or errored, 2 when no JUnit
// file was found. A regular-expression reader, enough for the files test runners write, not a
// general XML parser.
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { isDirectRun, runCommand } from "../lib/hook-utils.mjs";

const JUNIT_CANDIDATES = ["coverage/junit.xml", "junit.xml", "test-results/junit.xml", "reports/junit.xml", ".vitest/junit/output.xml"];
const COVERAGE_CANDIDATES = ["coverage/coverage-summary.json", "coverage/cobertura-coverage.xml", "coverage/lcov.info"];
const DEFAULT_FAILURES = 10;
const STALE_MS = 60 * 60_000;

/** XML text with its five entities and numeric references decoded, CDATA unwrapped. Pure. @param {string} text */
export function xmlText(text) {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** The attributes of one start tag. Pure. @param {string} tag */
function attributes(tag) {
  const attrs = {};
  for (const [, name, double, single] of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[name] = xmlText(double ?? single ?? "");
  return attrs;
}

/** The first `path:line` in a failure body that is not under node_modules, or null. Pure. @param {string} body */
export function failureLocation(body) {
  for (const [, path, line] of body.matchAll(/((?:[A-Za-z]:)?[\w./\\@-]+\.\w+):(\d+)(?::\d+)?/g)) {
    if (!/node_modules|^https?:/.test(path) && !path.startsWith("//")) return `${path.replace(/\\/g, "/")}:${line}`;
  }
  return null;
}

/**
 * Totals and failures of one JUnit document, counted from its test cases (a suite's own counts
 * disagree across runners). Pure.
 * @param {string} xml
 * @returns {{ tests: number, passed: number, failed: number, errored: number, skipped: number, files: number,
 *   failures: Array<{ kind: "failure" | "error", file: string, name: string, message: string, location: string | null }> }}
 */
export function parseJunit(xml) {
  const result = { tests: 0, passed: 0, failed: 0, errored: 0, skipped: 0, files: 0, failures: [] };
  const files = new Set();
  for (const [, open, body = ""] of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attrs = attributes(open);
    result.tests += 1;
    const file = attrs.file ?? attrs.classname ?? "";
    if (file) files.add(file);
    // A test case may hold several failures (a follow-on error); the first says what broke.
    const first = body.match(/<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/);
    if (first) {
      const kind = first[1] === "error" ? "error" : "failure";
      if (kind === "error") result.errored += 1;
      else result.failed += 1;
      const text = xmlText(first[3] ?? "");
      const message = (attributes(first[2]).message ?? text).split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";
      result.failures.push({ kind, file, name: attrs.name ?? "", message, location: failureLocation(text) });
    } else if (/<skipped\b/.test(body)) result.skipped += 1;
    else result.passed += 1;
  }
  result.files = files.size;
  return result;
}

/** A percentage with one decimal. @param {number} part @param {number} whole */
const pct = (part, whole) => (whole > 0 ? `${((100 * part) / whole).toFixed(1)}%` : "n/a");

/**
 * The coverage totals of an Istanbul `coverage-summary.json`, a Cobertura XML or an `lcov.info`, as
 * `{ name: "lines" | "branches" | "functions" | "statements", covered, total }` rows. Pure.
 * @param {string} text @param {string} path
 */
export function parseCoverage(text, path) {
  if (path.endsWith(".json")) {
    const total = JSON.parse(text).total ?? {};
    return ["lines", "branches", "functions", "statements"].filter((name) => total[name]).map((name) => ({ name, covered: total[name].covered, total: total[name].total }));
  }
  if (path.endsWith(".xml")) {
    const root = attributes(text.match(/<coverage\b([^>]*)>/)?.[1] ?? "");
    const rows = [];
    if (root["lines-valid"]) rows.push({ name: "lines", covered: Number(root["lines-covered"]), total: Number(root["lines-valid"]) });
    if (root["branches-valid"]) rows.push({ name: "branches", covered: Number(root["branches-covered"]), total: Number(root["branches-valid"]) });
    return rows;
  }
  const sums = { LF: 0, LH: 0, BRF: 0, BRH: 0, FNF: 0, FNH: 0 };
  for (const [, key, value] of text.matchAll(/^(LF|LH|BRF|BRH|FNF|FNH):(\d+)$/gm)) sums[key] += Number(value);
  return [
    { name: "lines", covered: sums.LH, total: sums.LF },
    { name: "branches", covered: sums.BRH, total: sums.BRF },
    { name: "functions", covered: sums.FNH, total: sums.FNF },
  ].filter((row) => row.total > 0);
}

/** "3 min ago", "2 h ago". @param {number} ms */
function age(ms) {
  const minutes = Math.round(ms / 60_000);
  return minutes < 1 ? "just now" : minutes < 120 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

/**
 * The summary lines. Pure.
 * @param {ReturnType<typeof parseJunit>} junit @param {{ junitPath: string, ageMs: number, coverage?: { path: string, rows: ReturnType<typeof parseCoverage> } | null, maxFailures?: number }} facts
 */
function summaryLines(junit, { junitPath, ageMs, coverage = null, maxFailures = DEFAULT_FAILURES }) {
  const counts = [`${junit.passed} passed`];
  if (junit.failed) counts.push(`${junit.failed} failed`);
  if (junit.errored) counts.push(`${junit.errored} errored`);
  if (junit.skipped) counts.push(`${junit.skipped} skipped`);
  const lines = [`tests: ${counts.join(", ")} (${junit.tests} in ${junit.files} files; ${junitPath}, written ${age(ageMs)})`];
  if (ageMs > STALE_MS) lines.push(`⚠︎ ${junitPath} is older than an hour: run the tests first if this is not that run.`);
  // The same failure reported again (an unhandled error per phase) is one line with a count.
  const distinct = new Map();
  for (const item of junit.failures) {
    const where = item.location ?? item.file;
    const message = item.message && !item.name.includes(item.message) ? ` — ${item.message}` : "";
    const line = `✗ ${item.name}${message}${where ? ` (${where})` : ""}`;
    distinct.set(line, (distinct.get(line) ?? 0) + 1);
  }
  const shown = [...distinct].slice(0, maxFailures);
  for (const [line, count] of shown) lines.push(count > 1 ? `${line} ×${count}` : line);
  if (distinct.size > shown.length) lines.push(`… and ${distinct.size - shown.length} more in ${junitPath}`);
  if (coverage && coverage.rows.length > 0) {
    lines.push(`coverage: ${coverage.rows.map((row) => `${row.name} ${pct(row.covered, row.total)} (${row.covered}/${row.total})`).join(", ")} (${coverage.path})`);
  }
  return lines;
}

/** `--name value` pairs. @param {string[]} args */
function option(args, name) {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

/**
 * @param {string[]} args @param {{ cwd?: string, now?: number, out?: (line: string) => void }} [io]
 * @returns {number} exit code
 */
export function main(args, { cwd = process.cwd(), now = Date.now(), out = (line) => console.log(line) } = {}) {
  if (args.includes("--help") || args.includes("-h")) {
    out("test-summary [--junit <file>] [--coverage <file>] [--failures <n>]: totals, failures and coverage of the last test run, from its JUnit and coverage files.");
    return 0;
  }
  const junitPath = option(args, "--junit") ?? JUNIT_CANDIDATES.find((path) => existsSync(resolve(cwd, path)));
  if (!junitPath || !existsSync(resolve(cwd, junitPath))) {
    out(`test-summary: no JUnit file (${junitPath ?? JUNIT_CANDIDATES.join(", ")}). Add the runner's JUnit reporter (Vitest: --reporter=default --reporter=junit --outputFile.junit=coverage/junit.xml) or name the file with --junit.`);
    return 2;
  }
  const junitFile = resolve(cwd, junitPath);
  const junit = parseJunit(readFileSync(junitFile, "utf8"));
  const coveragePath = option(args, "--coverage") ?? COVERAGE_CANDIDATES.find((path) => existsSync(resolve(cwd, path)));
  const coverage = coveragePath && existsSync(resolve(cwd, coveragePath)) ? { path: coveragePath, rows: parseCoverage(readFileSync(resolve(cwd, coveragePath), "utf8"), coveragePath) } : null;
  const maxFailures = Number.parseInt(option(args, "--failures") ?? "", 10);
  for (const line of summaryLines(junit, { junitPath, ageMs: now - statSync(junitFile).mtimeMs, coverage, maxFailures: maxFailures > 0 ? maxFailures : DEFAULT_FAILURES })) out(line);
  return junit.failed + junit.errored > 0 ? 1 : 0;
}

if (isDirectRun(import.meta.url)) await runCommand("test-summary", main);
