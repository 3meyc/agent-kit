// `git-branch-context` is one command (core's, on the Bash PATH) with one JSON shape. Session's
// `/git` reads the same JSON through its own script path, since its `!` preprocessing reaches
// files by `${CLAUDE_PLUGIN_ROOT}`. Before, both plugins shipped a `bin/git-branch-context` with
// different fields, and with both enabled the session agent got core's, without `commitSubject`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const coreBin = join(root, "plugins", "core", "bin", "git-branch-context");
const sessionScript = join(root, "plugins", "session", "scripts", "git-branch-context.mjs");

let repo;
const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
const run = (file) => spawnSync(process.execPath, [file], { cwd: repo, encoding: "utf8" });

before(() => {
  repo = mkdtempSync(join(tmpdir(), "branch-context-"));
  git("init", "-q", "-b", "main");
  writeFileSync(
    join(repo, "kit.json"),
    JSON.stringify({ project: "my-app", baseBranch: "dev", itemPrefix: "APP", commitSubject: "<slug>: <subject>" }),
  );
  git("add", ".");
  git("-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
  git("branch", "dev");
});

after(() => rmSync(repo, { recursive: true, force: true }));

test("core's command prints every field any reader uses", () => {
  const result = run(coreBin);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    branch: "main",
    upstream: null,
    baseBranch: "dev",
    baseLocal: true,
    baseOnOrigin: false,
    defaultBase: "dev",
    kitBaseBranch: "dev",
    hasMain: true,
    hasMaster: false,
    itemPrefix: "APP",
    commitSubject: "<slug>: <subject>",
    linkedWorktree: false,
    kitJson: "found",
  });
});

test("session's script prints the same JSON as core's command", () => {
  const core = run(coreBin);
  const session = run(sessionScript);
  assert.equal(session.status, 0, session.stderr);
  assert.equal(session.stdout, core.stdout);
});

test("only core puts git-branch-context on the PATH", () => {
  assert.equal(existsSync(join(root, "plugins", "session", "bin", "git-branch-context")), false);
});

test("both say so outside a repository", () => {
  const outside = mkdtempSync(join(tmpdir(), "branch-context-none-"));
  try {
    for (const file of [coreBin, sessionScript]) {
      const result = spawnSync(process.execPath, [file], {
        cwd: outside,
        encoding: "utf8",
        env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir(), CLAUDE_PROJECT_DIR: outside },
      });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /not a git repository/);
    }
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});
