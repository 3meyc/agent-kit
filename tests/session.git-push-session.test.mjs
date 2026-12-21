// `git-push-session [<branch>]`: the one push `/git` pre-approves. It pushes the current branch, or
// the one local branch it names, to its upstream on `origin` (or sets one there) with an explicit
// refspec that has no `+`, and never forces. A permission rule cannot tell `git push` from
// `git push --force`; this command refuses every argument of its own but a local branch name.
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

test("refuses to set an upstream on a branch origin already has, so it never moves someone's branch", () => {
  gitIn(dir, "clone", "-q", remote, other);
  gitIn(other, "push", "-q", "origin", "main:refs/heads/feat/taken");
  const theirs = remoteTip("feat/taken");
  gitIn(repo, "checkout", "-q", "-b", "feat/taken");
  commit(repo, "mine.txt", "mine\n");
  const result = push();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /origin already has a branch feat\/taken/);
  assert.equal(remoteTip("feat/taken"), theirs);
});

test("pushes to origin only: refuses a branch tracking another remote, a pushRemote and a pushDefault", () => {
  const fork = join(dir, "fork.git");
  gitIn(dir, "init", "-q", "--bare", "-b", "main", fork);
  gitIn(repo, "remote", "add", "fork", fork);
  gitIn(repo, "push", "-q", "fork", "main");

  gitIn(repo, "checkout", "-q", "-b", "feat/fork", "--track", "fork/main");
  gitIn(repo, "branch", "-q", "--set-upstream-to=fork/main");
  gitIn(repo, "config", "branch.feat/fork.merge", "refs/heads/feat/fork");
  let result = push();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /pushes to origin only/);
  gitIn(repo, "checkout", "-q", "main");

  for (const [key, value] of [["branch.main.pushRemote", "fork"], ["remote.pushDefault", "fork"]]) {
    gitIn(repo, "config", key, value);
    commit(repo, `${key}.txt`, "x\n");
    result = push();
    assert.equal(result.status, 2, key);
    assert.match(result.stderr, /pushes to origin only/, key);
    gitIn(repo, "config", "--unset", key);
  }
  assert.equal(gitIn(fork, "rev-parse", "--verify", "--quiet", "refs/heads/feat/fork").status, 1);
});

test("says so when there is nothing to push", () => {
  const result = push();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^nothing to push: main matches origin\/main$/m);
});

test("says a branch that is only behind is behind, not a match", () => {
  gitIn(dir, "clone", "-q", remote, other);
  commit(other, "theirs.txt", "theirs\n");
  commit(other, "theirs2.txt", "theirs\n");
  gitIn(other, "push", "-q", "origin", "main");
  gitIn(repo, "fetch", "-q", "origin");
  const result = push();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^nothing to push: main is 2 commit\(s\) behind origin\/main$/m);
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

test("pushes a named branch that is not checked out, and sets its upstream", () => {
  gitIn(repo, "branch", "feat/y", "main");
  gitIn(repo, "checkout", "-q", "-b", "feat/z");
  commit(repo, "z.txt", "z\n");
  const result = push("feat/y");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^pushed feat\/y to origin\/feat\/y, now its upstream$/m);
  assert.equal(remoteTip("feat/y"), gitIn(repo, "rev-parse", "refs/heads/feat/y").stdout.trim());
  assert.equal(gitIn(repo, "rev-parse", "--abbrev-ref", "feat/y@{upstream}").stdout.trim(), "origin/feat/y");
  // The checked-out branch was not pushed.
  assert.equal(gitIn(remote, "rev-parse", "--verify", "--quiet", "refs/heads/feat/z").status, 1);
});

test("takes one existing local branch name and refuses every other argument of its own", () => {
  gitIn(repo, "branch", "feat/y", "main");
  const refused = [["--force"], ["-f"], ["+main"], ["main:main"], ["origin", "main"], ["feat/y", "--force"], ["no-such-branch"]];
  for (const args of refused) {
    const result = push(...args);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, /takes one argument at most|not a local branch/, args.join(" "));
  }
  assert.equal(gitIn(remote, "rev-parse", "--verify", "--quiet", "refs/heads/feat/y").status, 1);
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
