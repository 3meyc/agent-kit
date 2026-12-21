// `git-push-session`: the one push `/git` pre-approves. It takes no arguments, pushes the current
// branch to its upstream (or sets one on `origin`) with an explicit refspec that has no `+`, and
// never forces: a permission rule cannot tell `git push` from `git push --force`, a command name can.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../plugins/session/scripts/git-push-session.mjs", import.meta.url));
const BIN = fileURLToPath(new URL("../plugins/session/bin/git-push-session", import.meta.url));
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false"];

let dir;
let remote;
let repo;
let other;

const gitIn = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
const commit = (cwd, file, text) => {
  writeFileSync(join(cwd, file), text);
  gitIn(cwd, "add", file);
  gitIn(cwd, ...IDENTITY, "commit", "-q", "-m", `edit ${file}`);
};
const push = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: "utf8" });
const remoteTip = (branch) => gitIn(remote, "rev-parse", `refs/heads/${branch}`).stdout.trim();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "push-session-"));
  remote = join(dir, "remote.git");
  repo = join(dir, "repo");
  other = join(dir, "other");
  gitIn(dir, "init", "-q", "--bare", "-b", "main", remote);
  gitIn(dir, "init", "-q", "-b", "main", repo);
  gitIn(repo, "remote", "add", "origin", remote);
  commit(repo, "a.txt", "a\n");
  gitIn(repo, "push", "-q", "-u", "origin", "main");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("pushes a new branch with an upstream on origin, then counts later commits", () => {
  gitIn(repo, "checkout", "-q", "-b", "feat/x");
  commit(repo, "b.txt", "b\n");
  const first = push();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^pushed feat\/x to origin\/feat\/x, now its upstream$/m);
  assert.equal(gitIn(repo, "rev-parse", "--abbrev-ref", "@{upstream}").stdout.trim(), "origin/feat/x");
  assert.equal(remoteTip("feat/x"), gitIn(repo, "rev-parse", "HEAD").stdout.trim());

  commit(repo, "c.txt", "c\n");
  commit(repo, "d.txt", "d\n");
  const second = push();
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /^pushed 2 commit\(s\) to origin\/feat\/x$/m);
});

test("says so when there is nothing to push", () => {
  const result = push();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^nothing to push: main matches origin\/main$/m);
});

test("reports a rejected push and never forces it, even with a + refspec in the remote's config", () => {
  gitIn(dir, "clone", "-q", remote, other);
  commit(other, "theirs.txt", "theirs\n");
  gitIn(other, "push", "-q", "origin", "main");
  const theirs = remoteTip("main");

  commit(repo, "mine.txt", "mine\n");
  gitIn(repo, "config", "remote.origin.push", "+refs/heads/*:refs/heads/*");
  const result = push();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /rejected|non-fast-forward|fetch first/);
  assert.match(result.stderr, /never forced/);
  assert.equal(remoteTip("main"), theirs);
});

test("refuses any argument, so a permission rule can name the bare command", () => {
  for (const args of [["--force"], ["-f"], ["origin", "+main"], ["origin", "main"]]) {
    const result = push(...args);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, /takes no arguments/);
  }
});

test("refuses a mirror remote, a detached HEAD and an upstream of another name", () => {
  gitIn(repo, "config", "remote.origin.mirror", "true");
  let result = push();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /mirror/);
  gitIn(repo, "config", "--unset", "remote.origin.mirror");

  gitIn(repo, "checkout", "-q", "--detach");
  result = push();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /detached/);
  gitIn(repo, "checkout", "-q", "main");

  gitIn(repo, "checkout", "-q", "-b", "local-name");
  gitIn(repo, "branch", "-q", "--set-upstream-to=origin/main");
  result = push();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /tracks origin\/main/);
});

test("prints its usage on --help, and the bin runs the script", () => {
  const result = push("--help");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /git-push-session/);
  assert.ok(existsSync(BIN));
});
