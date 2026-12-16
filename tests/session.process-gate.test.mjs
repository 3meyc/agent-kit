// `worktree-flow process-gate`: a session must not start sub-sessions into worktrees while its
// process change (settings, skills, rules, CLAUDE.md…) is not on the checkout those sub-sessions
// read their `.claude/` from.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { unlandedProcessFiles } from "../plugins/session/scripts/worktree-flow.mjs";

const SCRIPT = fileURLToPath(new URL("../plugins/session/scripts/worktree-flow.mjs", import.meta.url));
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "agent-kit-process-gate-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
const gate = (cwd) => spawnSync(process.execPath, [SCRIPT, "process-gate"], { cwd, encoding: "utf8" });
const write = (dir, path, text) => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const commitAll = (dir, message) => {
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", message);
};

const OUTER = { enabledPlugins: { "core@agent-kit": true, "old-ui@my-kit": true } };
const BRANCH = { enabledPlugins: { "core@agent-kit": true, "new-ui@my-kit": true } };

/** `my-app` on `dev`, with a worktree at `.claude/worktrees/inner` on `claude/inner`. */
function fixture(name) {
  const main = join(scratch, name, "my-app");
  write(main, ".claude/settings.json", `${JSON.stringify(OUTER)}\n`);
  write(main, "CLAUDE.md", "# rules\n");
  write(main, "src/app.js", "one\n");
  git(join(scratch, name), "init", "-q", "-b", "dev", "my-app");
  commitAll(main, "init");
  git(main, "worktree", "add", "-q", ".claude/worktrees/inner", "-b", "claude/inner");
  return { main, inner: join(main, ".claude", "worktrees", "inner") };
}

describe("unlandedProcessFiles", () => {
  it("keeps process paths that differ, names settings by plugin, and skips product code", () => {
    const outer = join(scratch, "pure-outer");
    const inner = join(scratch, "pure-inner");
    write(outer, ".claude/settings.json", JSON.stringify(OUTER));
    write(inner, ".claude/settings.json", JSON.stringify(BRANCH));
    write(outer, "CLAUDE.md", "same\n");
    write(inner, "CLAUDE.md", "same\n");
    write(inner, ".claude/skills/new/SKILL.md", "x\n");
    write(outer, ".claude/rules/gone.md", "x\n");
    write(inner, "src/app.js", "changed\n");
    const found = unlandedProcessFiles([".claude/settings.json", "CLAUDE.md", ".claude/skills/new/SKILL.md", ".claude/rules/gone.md", "src/app.js"], inner, outer);
    assert.deepEqual(found, [
      { path: ".claude/rules/gone.md", detail: "deleted on this branch" },
      { path: ".claude/settings.json", detail: "this branch enables new-ui@my-kit and disables old-ui@my-kit" },
      { path: ".claude/skills/new/SKILL.md", detail: "new on this branch" },
    ]);
  });
});

describe("worktree-flow process-gate", () => {
  let dirs;
  before(() => {
    dirs = fixture("gate");
  });

  it("mismatch: refuses while the branch's enabledPlugins and a new skill are not on the outer checkout", () => {
    write(dirs.inner, ".claude/settings.json", `${JSON.stringify(BRANCH)}\n`);
    write(dirs.inner, ".claude/skills/new-skill/SKILL.md", "---\nname: new-skill\n---\n");
    write(dirs.inner, "src/app.js", "two\n");
    commitAll(dirs.inner, "switch plugins");
    const run = gate(dirs.inner);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /^process-gate: ⚠︎ this branch's process change is not on .*my-app yet/);
    assert.match(run.stdout, /\n {2}1\. \.claude\/settings\.json: this branch enables new-ui@my-kit and disables old-ui@my-kit\n/);
    assert.match(run.stdout, /\n {2}2\. \.claude\/skills\/new-skill\/SKILL\.md: new on this branch\n/);
    assert.doesNotMatch(run.stdout, /src\/app\.js/, "product code is no process change");
    assert.match(run.stdout, /land this branch on dev, the branch .*my-app has checked out/);
  });

  it("counts an uncommitted process edit on the branch", () => {
    write(dirs.inner, "CLAUDE.md", "# rules\nnew rule\n");
    const run = gate(dirs.inner);
    assert.equal(run.status, 1);
    assert.match(run.stdout, /CLAUDE\.md: differs/);
    git(dirs.inner, "checkout", "--", "CLAUDE.md");
  });

  it("match: passes once the change is landed on the branch the outer checkout has out", () => {
    git(dirs.main, "merge", "-q", "--ff-only", "claude/inner");
    const run = gate(dirs.inner);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /^process-gate: ok — .*my-app has this branch's process files/);
  });

  it("ignores a process change the outer checkout made that this branch lacks", () => {
    write(dirs.main, "CLAUDE.md", "# rules\nnewer on dev\n");
    commitAll(dirs.main, "newer rules");
    assert.equal(gate(dirs.inner).status, 0);
  });

  it("passes in the main checkout, which sub-sessions read themselves", () => {
    const run = gate(dirs.main);
    assert.equal(run.status, 0);
    assert.match(run.stdout, /read this checkout itself/);
  });

  it("compares a worktree outside the checkout with the main checkout", () => {
    const outside = join(scratch, "gate", "my-app-outside");
    git(dirs.main, "worktree", "add", "-q", outside, "-b", "claude/outside");
    write(outside, ".mcp.json", "{}\n");
    const run = gate(outside);
    assert.equal(run.status, 1);
    assert.match(run.stdout, /1\. \.mcp\.json: new on this branch/);
  });
});
