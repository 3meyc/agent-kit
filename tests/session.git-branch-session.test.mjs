// `git-branch-session`: the branch create and rename `/git` pre-approves. A permission rule's `*`
// matches any text, so `Bash(git branch -m *)` also passes `--force` and `Bash(git branch * origin/*)`
// passes `git branch -D x origin/y`; this command refuses unexpected arguments of its own (what
// the matcher does with a chained second command is docs/spikes.md S12). It never deletes, never
// forces and never switches branches.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../plugins/session/scripts/git-branch-session.mjs", import.meta.url));
const PUSH = fileURLToPath(new URL("../plugins/session/scripts/git-push-session.mjs", import.meta.url));
const BIN = fileURLToPath(new URL("../plugins/session/bin/git-branch-session", import.meta.url));
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false"];

let dir;
let remote;
let repo;

const gitIn = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
const git = (...args) => gitIn(repo, ...args);
const branch = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: "utf8" });
const tip = (ref) => git("rev-parse", "--verify", "--quiet", ref).stdout.trim();
const current = () => git("symbolic-ref", "--quiet", "--short", "HEAD").stdout.trim();
const upstreamOf = (name) => git("rev-parse", "--abbrev-ref", `${name}@{upstream}`);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "branch-session-"));
  remote = join(dir, "remote.git");
  repo = join(dir, "repo");
  gitIn(dir, "init", "-q", "--bare", "-b", "main", remote);
  gitIn(dir, "init", "-q", "-b", "main", repo);
  git("remote", "add", "origin", remote);
  writeFileSync(join(repo, "a.txt"), "a\n");
  git("add", "a.txt");
  git(...IDENTITY, "commit", "-q", "-m", "init");
  git("push", "-q", "-u", "origin", "main");
  git("checkout", "-q", "-b", "dev");
  git("push", "-q", "-u", "origin", "dev");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("create makes a branch at the start point without switching and without an upstream", () => {
  const result = branch("create", "feat/my-app-APP-1", "origin/main");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^created feat\/my-app-APP-1 at origin\/main$/m);
  assert.equal(tip("refs/heads/feat/my-app-APP-1"), tip("refs/remotes/origin/main"));
  assert.equal(current(), "dev");
  assert.notEqual(upstreamOf("feat/my-app-APP-1").status, 0);

  // So the first push sets the branch's own upstream instead of being refused for tracking main.
  const push = spawnSync(process.execPath, [PUSH, "feat/my-app-APP-1"], { cwd: repo, encoding: "utf8" });
  assert.equal(push.status, 0, push.stderr);
  assert.equal(upstreamOf("feat/my-app-APP-1").stdout.trim(), "origin/feat/my-app-APP-1");
});

test("create refuses a name that exists here or on origin, a missing start point, and any flag", () => {
  git("branch", "taken", "main");
  git("push", "-q", "origin", "main:refs/heads/remote-only");
  git("fetch", "-q", "origin");
  const refused = [
    ["create", "taken", "origin/main"],
    ["create", "remote-only", "origin/main"],
    ["create", "fresh", "origin/no-such"],
    ["create", "-D", "origin/main"],
    ["create", "fresh", "-f"],
    ["create", "--force", "fresh", "origin/main"],
    ["create", "bad..name", "origin/main"],
    ["create", "fresh"],
    ["create", "fresh", "origin/main", "extra"],
  ];
  for (const args of refused) {
    const result = branch(...args);
    assert.equal(result.status, 2, args.join(" "));
  }
  assert.equal(tip("refs/heads/taken"), tip("refs/heads/main"));
  assert.equal(tip("refs/heads/fresh"), "");
});

// The local copy of origin's branches can be stale: a name someone pushed since the last fetch
// must not pass, or the first push fast-forwards their branch.
test("create and rename ask origin itself whether the name is taken, not the last fetch", () => {
  const other = join(dir, "other");
  gitIn(dir, "clone", "-q", remote, other);
  gitIn(other, "push", "-q", "origin", "main:refs/heads/theirs");
  assert.equal(tip("refs/remotes/origin/theirs"), "");
  for (const args of [["rename", "theirs"], ["create", "theirs", "origin/main"]]) {
    const result = branch(...args);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, /origin already has a branch theirs/);
  }
  assert.equal(current(), "dev");
});

test("rename renames the current branch and drops an upstream of another name", () => {
  const before = tip("HEAD");
  const result = branch("rename", "feat/my-app-APP-2");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^renamed dev to feat\/my-app-APP-2; dropped its upstream origin\/dev$/m);
  assert.equal(current(), "feat/my-app-APP-2");
  assert.equal(tip("HEAD"), before);
  assert.notEqual(upstreamOf("feat/my-app-APP-2").status, 0);
  assert.equal(tip("refs/heads/dev"), "");
});

// The path `git-ops` takes: a session's linked worktree sits on a branch cut from the base, which
// it renames after the work item and pushes with its own upstream.
test("rename in a linked worktree renames only that worktree's branch, and its push sets its own upstream", () => {
  const tree = join(dir, "wt");
  git("worktree", "add", "-q", "-b", "claude/session-x", tree, "origin/dev");
  const inTree = (file, ...args) => spawnSync(process.execPath, [file, ...args], { cwd: tree, encoding: "utf8" });
  assert.equal(gitIn(tree, "rev-parse", "--abbrev-ref", "@{upstream}").stdout.trim(), "origin/dev");

  const renamed = inTree(SCRIPT, "rename", "feat/my-app-APP-3");
  assert.equal(renamed.status, 0, renamed.stderr);
  assert.match(renamed.stdout, /^renamed claude\/session-x to feat\/my-app-APP-3; dropped its upstream origin\/dev$/m);
  assert.equal(gitIn(tree, "symbolic-ref", "--short", "HEAD").stdout.trim(), "feat/my-app-APP-3");
  assert.equal(current(), "dev");

  const pushed = inTree(PUSH);
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.equal(gitIn(tree, "rev-parse", "--abbrev-ref", "@{upstream}").stdout.trim(), "origin/feat/my-app-APP-3");
  assert.equal(gitIn(remote, "rev-parse", "refs/heads/dev").stdout.trim(), tip("refs/remotes/origin/dev"));
});

test("rename refuses a taken name, a detached HEAD and any flag, and never forces", () => {
  git("branch", "taken", "main");
  const takenTip = tip("refs/heads/taken");
  for (const args of [["rename", "taken"], ["rename", "-M"], ["rename", "--force", "x"], ["rename", "x", "y"], ["rename"]]) {
    const result = branch(...args);
    assert.equal(result.status, 2, args.join(" "));
  }
  assert.equal(tip("refs/heads/taken"), takenTip);
  assert.equal(current(), "dev");

  git("checkout", "-q", "--detach");
  const detached = branch("rename", "fresh");
  assert.equal(detached.status, 2);
  assert.match(detached.stderr, /detached/);
});

test("refuses any other operation, and prints its usage on --help", () => {
  for (const args of [[], ["delete", "dev"], ["-D", "dev"], ["copy", "dev", "x"]]) {
    assert.equal(branch(...args).status, 2, args.join(" "));
  }
  const help = branch("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /git-branch-session/);
  assert.ok(existsSync(BIN));
});
