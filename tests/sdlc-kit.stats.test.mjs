// `sdlc-kit stats`: per-month process stats from git and `<sdlc>/archive/`, read-only.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { DEFAULT_PATHS, collectStats, commitKind, formatStats, itemCounts, main, statsPaths } from "../plugins/sdlc/scripts/sdlc-kit.mjs";

const scratch = mkdtempSync(join(tmpdir(), "sdlc-stats-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("statsPaths defaults product to src/ and takes kit.json stats.productPaths", () => {
  assert.deepEqual(statsPaths({}, DEFAULT_PATHS).product, ["src/"]);
  assert.deepEqual(statsPaths({ stats: { productPaths: ["app", "e2e/"] } }, DEFAULT_PATHS).product, ["app", "e2e/"]);
  assert.deepEqual(statsPaths({ stats: { productPaths: [] } }, DEFAULT_PATHS).product, ["src/"]);
  assert.ok(statsPaths({}, DEFAULT_PATHS).process.includes("docs/sdlc"));
});

test("commitKind: product paths win, then chore or process-only files, else other", () => {
  const roots = statsPaths({}, DEFAULT_PATHS);
  assert.equal(commitKind({ subject: "feat: x", files: ["src/a.ts", "docs/a.md"] }, roots), "product");
  assert.equal(commitKind({ subject: "chore(deps): bump", files: ["package.json"] }, roots), "process");
  assert.equal(commitKind({ subject: "docs: y", files: ["docs/sdlc/item/plan.md", ".claude/ledger/r.md", "CLAUDE.md"] }, roots), "process");
  assert.equal(commitKind({ subject: "test: z", files: ["e2e/a.spec.ts"] }, roots), "other");
  assert.equal(commitKind({ subject: "feat: x", files: ["srcx/a.ts"] }, roots), "other");
});

const PLAN = [
  "## Steps",
  "- [x] 1. Build the parser.",
  "- [x] 2. Correction after the independent review (O1).",
  "- [x] 3. Verifier FAIL at `abc1234` (O2): the empty case.",
  "     continued: `sdlc-verifier` § Verifier FAIL",
  "## Deviations",
  "- IMPROVED — step 1: a smaller helper.",
  "- FORCED — step 3: no live check.",
  "- D4. **BLOCKED** — waiting on the service.",
  "## Review",
  "Verification pass 1 (`sdlc:verifier`, revision abc1234, clean tree): **FAIL**.",
  "Verification pass 2 (`sdlc:verifier`, revision def5678, clean tree): **PASS**.",
  "```",
  "- FORCED — inside a fence, not counted",
  "Verifier FAIL at 9999999",
  "```",
].join("\n");

test("itemCounts reads verdicts by revision, correction steps and deviations, outside fences", () => {
  assert.deepEqual(itemCounts(PLAN), { fails: 1, corrections: 2, IMPROVED: 1, FORCED: 1, BLOCKED: 1 });
  assert.equal(itemCounts(PLAN, "## Verifier FAIL on 1234abcd\nfindings").fails, 2);
  assert.deepEqual(itemCounts(""), { fails: 0, corrections: 0, IMPROVED: 0, FORCED: 0, BLOCKED: 0 });
});

function repo() {
  const root = join(scratch, "my-app");
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
  const commit = (date, subject, files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git("add", "-A");
    spawnSync("git", ["commit", "-q", "-m", subject], { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
  };
  mkdirSync(root, { recursive: true });
  git("init", "-q");
  commit("2026-10-03T10:00:00Z", "feat: parser", { "src/a.ts": "1" });
  commit("2026-10-04T10:00:00Z", "docs(intent): plan", { "docs/sdlc/item/plan.md": "x" });
  commit("2026-11-02T10:00:00Z", "test: e2e", { "e2e/a.spec.ts": "1" });
  commit("2026-11-05T10:00:00Z", "docs(intent): archive item", { "docs/sdlc/archive/2026-11-05-item/plan.md": PLAN });
  writeFileSync(join(root, "kit.json"), JSON.stringify({ stats: { productPaths: ["src/", "e2e/"] } }));
  return root;
}

test("collectStats and main: per-month rows from git and the archive, --since, --json", () => {
  const root = repo();
  const all = collectStats(root);
  assert.deepEqual(
    all.months.map((m) => [m.month, m.product, m.process, m.other, m.archived, m.fails]),
    [
      ["2026-10", 1, 1, 0, 0, 0],
      ["2026-11", 0, 1, 1, 1, 1],
    ],
  );
  const lines = [];
  assert.equal(main(["stats", "--since", "2026-11"], { root, out: (l) => lines.push(l) }), 0);
  assert.match(lines[0], /since 2026-11-01 \(product paths: src\/, e2e\/\)/);
  assert.match(lines[0], /\| 2026-11 \| 1 \| 1 \| 0 \| 1 \| 1 \| 2 \| 1 \| 1 \| 1 \|/);
  assert.doesNotMatch(lines[0], /2026-10/);
  const json = [];
  main(["stats", "--json"], { root, out: (l) => json.push(l) });
  assert.equal(JSON.parse(json[0]).months.length, 2);
  assert.equal(main(["stats", "--since", "last week"], { root, out: () => {} }), 2);
});

test("formatStats says so when there is nothing to count", () => {
  assert.match(formatStats({ since: null, productPaths: ["src/"], months: [] }), /no commits or archived items/);
});
