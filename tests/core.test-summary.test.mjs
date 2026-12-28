// core `test-summary` (#94). The JUnit and Cobertura excerpts are cut from real Vitest 5.1 runs in
// browser mode (Playwright, chromium), host names replaced; only the tests' names are neutral.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { failureLocation, main, parseCoverage, parseJunit, xmlText } from "../plugins/core/src/test-summary.mjs";

const FAILED_RUN = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="3" failures="1" errors="0" time="0.0234">
    <testsuite name="src/probe/__tests__/probe.test.ts" timestamp="2026-12-22T11:50:01.002Z" hostname="host" tests="3" failures="1" errors="0" skipped="1" time="0.0232">
        <testcase classname="src/probe/__tests__/probe.test.ts" name="Probe &gt; adds" time="0.0201">
            <failure message="expected 2 to be 3 // Object.is equality" type="AssertionError">
AssertionError: expected 2 to be 3 // Object.is equality

- Expected
+ Received

- 3
+ 2

 ❯ src/probe/__tests__/probe.test.ts:4:19
            </failure>
            <failure message="Cannot take a screenshot in a concurrent test because concurrent tests run at the same time in the same iframe and affect each other&apos;s environment." type="Error">
Error: Cannot take a screenshot in a concurrent test because concurrent tests run at the same time in the same iframe and affect each other&apos;s environment.
            </failure>
        </testcase>
        <testcase classname="src/probe/__tests__/probe.test.ts" name="Probe &gt; passes" time="0.0031">
        </testcase>
        <testcase classname="src/probe/__tests__/probe.test.ts" name="Probe &gt; skipped" time="0">
            <skipped/>
        </testcase>
    </testsuite>
</testsuites>
`;

const UNHANDLED = `<testsuites name="vitest tests" tests="3" failures="0" errors="2" time="0">
    <testsuite name="src/probe/__tests__/probe.test.ts" hostname="host" tests="1" failures="0" errors="0" skipped="0" time="0">
        <testcase classname="src/probe/__tests__/probe.test.ts" name="Probe &gt; passes" time="0">
        </testcase>
    </testsuite>
    <testsuite name="vitest unhandled errors" hostname="host" tests="2" failures="0" errors="2" skipped="0" time="0">
        <testcase classname="vitest unhandled errors" name="Run Error: Failed to fetch dynamically imported module: http://localhost:23315/@id/@vitest/coverage-v8/browser?import" time="0">
            <error message="Failed to fetch dynamically imported module: http://localhost:23315/@id/@vitest/coverage-v8/browser?import" type="TypeError">
TypeError: Failed to fetch dynamically imported module: http://localhost:23315/@id/@vitest/coverage-v8/browser?import
            </error>
        </testcase>
        <testcase classname="vitest unhandled errors" name="Run Error: Failed to fetch dynamically imported module: http://localhost:23315/@id/@vitest/coverage-v8/browser?import" time="0">
            <error message="Failed to fetch dynamically imported module: http://localhost:23315/@id/@vitest/coverage-v8/browser?import" type="TypeError">
TypeError: Failed to fetch dynamically imported module: http://localhost:23315/@id/@vitest/coverage-v8/browser?import
            </error>
        </testcase>
    </testsuite>
</testsuites>
`;

const COBERTURA = `<?xml version="1.0" ?>
<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">
<coverage lines-valid="3966" lines-covered="3866" line-rate="0.9747" branches-valid="2655" branches-covered="2353" branch-rate="0.8862000000000001" timestamp="1797939482059" complexity="0" version="0.1">
  <sources>
    <source>/repo</source>
  </sources>
</coverage>
`;

const scratch = mkdtempSync(join(tmpdir(), "agent-kit-test-summary-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function project(name, files) {
  const dir = join(scratch, name);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

function run(cwd, args = [], now = Date.now()) {
  const lines = [];
  const code = main(args, { cwd, now, out: (line) => lines.push(line) });
  return { code, lines };
}

describe("test-summary parsing", () => {
  it("counts a failed run from its test cases and keeps the first failure of each", () => {
    const junit = parseJunit(FAILED_RUN);
    assert.deepEqual({ ...junit, failures: undefined }, { tests: 3, passed: 1, failed: 1, errored: 0, skipped: 1, files: 1, failures: undefined });
    assert.deepEqual(junit.failures, [
      { kind: "failure", file: "src/probe/__tests__/probe.test.ts", name: "Probe > adds", message: "expected 2 to be 3 // Object.is equality", location: "src/probe/__tests__/probe.test.ts:4" },
    ]);
  });

  it("counts Vitest's unhandled errors as errored tests", () => {
    const junit = parseJunit(UNHANDLED);
    assert.equal(junit.errored, 2);
    assert.equal(junit.passed, 1);
  });

  it("reads coverage totals from Cobertura, lcov and an Istanbul summary", () => {
    assert.deepEqual(parseCoverage(COBERTURA, "coverage/cobertura-coverage.xml"), [
      { name: "lines", covered: 3866, total: 3966 },
      { name: "branches", covered: 2353, total: 2655 },
    ]);
    const lcov = "SF:a.ts\nFNF:4\nFNH:3\nLF:10\nLH:9\nBRF:2\nBRH:1\nend_of_record\nSF:b.ts\nLF:10\nLH:10\nend_of_record\n";
    assert.deepEqual(parseCoverage(lcov, "coverage/lcov.info"), [
      { name: "lines", covered: 19, total: 20 },
      { name: "branches", covered: 1, total: 2 },
      { name: "functions", covered: 3, total: 4 },
    ]);
    const summary = JSON.stringify({ total: { lines: { total: 4, covered: 3, pct: 75 }, branches: { total: 2, covered: 2, pct: 100 } } });
    assert.deepEqual(parseCoverage(summary, "coverage/coverage-summary.json"), [
      { name: "lines", covered: 3, total: 4 },
      { name: "branches", covered: 2, total: 2 },
    ]);
  });

  it("decodes entities and finds the first location outside node_modules", () => {
    assert.equal(xmlText("a &gt; b &amp;&amp; c&apos;s &#x41;&#66; <![CDATA[<x>]]>"), "a > b && c's AB <x>");
    assert.equal(failureLocation(" at node_modules/vitest/dist/x.js:1:2\n ❯ src/a.test.ts:12:3"), "src/a.test.ts:12");
    assert.equal(failureLocation("no place here"), null);
  });
});

describe("test-summary main", () => {
  it("prints totals, each distinct failure once with a count, and coverage; exit 1 on a failure", () => {
    const failed = run(project("failed", { "coverage/junit.xml": FAILED_RUN, "coverage/cobertura-coverage.xml": COBERTURA }));
    assert.equal(failed.code, 1);
    assert.match(failed.lines[0], /^tests: 1 passed, 1 failed, 1 skipped \(3 in 1 files; coverage\/junit\.xml, written just now\)$/);
    assert.equal(failed.lines[1], "✗ Probe > adds — expected 2 to be 3 // Object.is equality (src/probe/__tests__/probe.test.ts:4)");
    assert.equal(failed.lines[2], "coverage: lines 97.5% (3866/3966), branches 88.6% (2353/2655) (coverage/cobertura-coverage.xml)");
    const unhandled = run(project("unhandled", { "junit.xml": UNHANDLED }));
    assert.equal(unhandled.code, 1);
    assert.equal(unhandled.lines.length, 2);
    assert.match(unhandled.lines[1], /^✗ Run Error: Failed to fetch .* \(vitest unhandled errors\) ×2$/);
  });

  it("exits 0 on a clean run, warns on an old file, and exits 2 without a JUnit file", () => {
    const dir = project("clean", { "reports/junit.xml": `<testsuites><testcase classname="a.test.ts" name="ok"/></testsuites>` });
    const clean = run(dir);
    assert.equal(clean.code, 0);
    assert.match(clean.lines[0], /^tests: 1 passed \(1 in 1 files; reports\/junit\.xml/);
    const old = (Date.now() - 3 * 3600_000) / 1000;
    utimesSync(join(dir, "reports/junit.xml"), old, old);
    assert.match(run(dir).lines[1], /older than an hour/);
    const vitest5 = run(project("vitest5", { ".vitest/junit/output.xml": `<testsuites><testcase classname="a.test.ts" name="ok"/></testsuites>` }));
    assert.equal(vitest5.code, 0);
    assert.match(vitest5.lines[0], /^tests: 1 passed \(1 in 1 files; \.vitest\/junit\/output\.xml/);
    const missing = run(project("none", { "README.md": "x" }));
    assert.equal(missing.code, 2);
    assert.match(missing.lines[0], /no JUnit file/);
    assert.equal(run(dir, ["--junit", "nope.xml"]).code, 2);
  });
});
