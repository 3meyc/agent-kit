// `kit update`: every kit plugin installed at user scope, from whatever marketplace, is updated
// after its marketplace is refreshed; the report names each plugin's old and new commit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { planUpdate, runUpdate } from "../plugins/core/src/plugin-update.mjs";

const sha = (c) => c.repeat(40);
const kit = (scope, commit, extra = {}) => ({ scope, version: commit.slice(0, 12), gitCommitSha: commit, ...extra });
const STATE = {
  installed: {
    "core@agent-kit": [kit("user", sha("a"))],
    "session@agent-kit": [kit("user", sha("b")), kit("project", sha("0"), { projectPath: "/nowhere/my-app" })],
    "tool@my-overlay": [kit("user", sha("c"))],
    "versioned@public-market": [{ scope: "user", version: "1.2.0", gitCommitSha: sha("d") }],
    "local-only@agent-kit": [kit("project", sha("e"), { projectPath: "/nowhere/my-app" })],
  },
};

test("plans one refresh per marketplace, then each user-scope kit plugin, overlays included", () => {
  const plan = planUpdate(STATE);
  assert.deepEqual(plan.commands, [
    "claude plugin marketplace update agent-kit",
    "claude plugin marketplace update my-overlay",
    "claude plugin update core@agent-kit --scope user",
    "claude plugin update session@agent-kit --scope user",
    "claude plugin update tool@my-overlay --scope user",
  ]);
});

test("--dry-run prints the commands and runs nothing", () => {
  const lines = [];
  const code = runUpdate(["--dry-run"], { print: (l) => lines.push(l), readState: () => STATE, run: () => assert.fail("ran a command") });
  assert.equal(code, 0);
  assert.match(lines[0], /3 plugin\(s\) from 2 marketplace\(s\)/);
  assert.equal(lines.length, 6);
});

test("runs the commands, reports old and new commits, the project copies and the reload", () => {
  const lines = [];
  const ran = [];
  const after = structuredClone(STATE);
  after.installed["core@agent-kit"][0].gitCommitSha = sha("f");
  let reads = 0;
  const code = runUpdate([], {
    print: (l) => lines.push(l),
    readState: () => (reads++ === 0 ? STATE : after),
    run: (line) => (ran.push(line), line.includes("tool@") ? { ok: false, output: "network down" } : { ok: true, output: "" }),
  });
  assert.equal(code, 1);
  assert.equal(ran.length, 5);
  assert.ok(lines.includes(`core@agent-kit: ${"a".repeat(12)} → ${"f".repeat(12)}`));
  assert.ok(lines.includes(`session@agent-kit: ${"b".repeat(12)} (already current)`));
  assert.ok(lines.includes("✗ claude plugin update tool@my-overlay --scope user: network down"));
  assert.ok(lines.includes(`tool@my-overlay: ${"c".repeat(12)} (not updated: a command above failed)`));
  assert.ok(lines.some((l) => /1 project-scope copy differs from the user copy: `kit installs --clean`/.test(l)));
  assert.match(lines.at(-1), /restart them, or reload their plugins/);
});

test("refuses an unknown argument and says when nothing is installed", () => {
  const lines = [];
  assert.equal(runUpdate(["--yes"], { print: (l) => lines.push(l), readState: () => STATE }), 2);
  assert.equal(runUpdate([], { print: (l) => lines.push(l), readState: () => ({ installed: {} }), run: () => assert.fail() }), 0);
  assert.match(lines.at(-1), /nothing to update/);
});
