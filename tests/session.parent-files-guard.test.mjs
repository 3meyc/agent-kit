// The session plugin's PreToolUse hook `parent-files-guard` (#90): a sub-session's edit to a path
// only the main session edits is refused before the child builds on it.
import assert from "node:assert/strict";
import childProcess, { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { run } from "../plugins/session/scripts/parent-files-guard.mjs";

const SCRIPTS = fileURLToPath(new URL("../plugins/session/scripts/", import.meta.url));
const root = realpathSync(mkdtempSync(join(tmpdir(), "parent-files-guard-")));
after(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd, ...args) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
/** The hook as Claude Code runs it: the payload on stdin, the refusal (if any) as JSON on stdout. */
const hook = (cwd, file, tool = "Edit") =>
  spawnSync(process.execPath, [join(SCRIPTS, "parent-files-guard.mjs")], {
    cwd,
    encoding: "utf8",
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: tool, cwd, tool_input: { file_path: file } }),
  });
const decision = (result) => (result.stdout ? JSON.parse(result.stdout).hookSpecificOutput : null);

describe("parent-files-guard", () => {
  let main;
  let child;
  before(() => {
    main = join(root, "main");
    mkdirSync(main);
    git(main, "init", "-q", "-b", "dev");
    writeFileSync(join(main, "kit.json"), JSON.stringify({ project: "t", parentFiles: ["CHANGELOG.md", "src/components/**"] }));
    mkdirSync(join(main, "src", "components"), { recursive: true });
    writeFileSync(join(main, "src", "components", "Button.tsx"), "export {};\n");
    writeFileSync(join(main, "CHANGELOG.md"), "# Changelog\n");
    git(main, "add", ".");
    git(main, "commit", "-q", "-m", "one");
    git(main, "branch", "claude/parent");
    child = join(root, "child");
    git(main, "worktree", "add", "-q", "-b", "claude/child", child, "claude/parent");
    git(main, "config", "branch.claude/child.kitBase", "claude/parent");
  });

  test("refuses a sub-session's edit to a parentFiles path, naming the branch it lands on and the way through", () => {
    const refused = decision(hook(child, join(child, "src", "components", "Button.tsx")));
    assert.equal(refused.permissionDecision, "deny");
    assert.match(refused.permissionDecisionReason, /^parent-files-guard: src\/components\/Button\.tsx is one only the main session edits/);
    assert.match(refused.permissionDecisionReason, /the session that lands this branch on claude\/parent makes the change/);
    assert.match(refused.permissionDecisionReason, /`worktree-flow allow src\/components\/Button\.tsx`/);
    // A new file under a listed folder, by a relative path, and a top-level <sdlc>/*.md file too.
    assert.equal(decision(hook(child, "src/components/New.tsx", "Write")).permissionDecision, "deny");
    assert.equal(decision(hook(child, join(child, "docs", "sdlc", "backlog.md"), "Write")).permissionDecision, "deny");
  });

  test("lets through any other path, and every edit of the main session", () => {
    assert.equal(hook(child, join(child, "src", "app.ts")).stdout, "");
    assert.equal(hook(main, join(main, "CHANGELOG.md")).stdout, "");
  });

  test("lets a path through once worktree-flow allow records the user's word for this branch", () => {
    const allow = spawnSync(process.execPath, [join(SCRIPTS, "worktree-flow.mjs"), "allow", "CHANGELOG.md"], { cwd: child, encoding: "utf8" });
    assert.equal(allow.status, 0);
    assert.match(allow.stdout, /claude\/child may now edit, on the user's word: CHANGELOG\.md \(recorded\)/);
    assert.equal(hook(child, join(child, "CHANGELOG.md")).stdout, "");
    assert.equal(decision(hook(child, join(child, "src", "components", "Button.tsx"))).permissionDecision, "deny");
    assert.match(spawnSync(process.execPath, [join(SCRIPTS, "worktree-flow.mjs"), "allow"], { cwd: child, encoding: "utf8" }).stdout, /may edit, on the user's word: CHANGELOG\.md$/m);
    git(child, "config", "--unset-all", "branch.claude/child.kitParentAllow");
  });

  // K3: a top-level session stacked on a claude/… base needs the way out named, and has it.
  test("names `worktree-flow role main` as the way out, and a recorded main role lets the edit through", () => {
    const refused = decision(hook(child, join(child, "CHANGELOG.md"), "Write"));
    assert.match(refused?.permissionDecisionReason ?? "", /record that with `worktree-flow role main`/);
    git(child, "config", "branch.claude/child.kitRole", "main");
    try {
      assert.equal(hook(child, join(child, "src", "components", "Button.tsx")).stdout, "");
    } finally {
      git(child, "config", "--unset", "branch.claude/child.kitRole");
    }
  });

  // K4: the guard compares the file as the disk holds it, and reads a folder glob as its contents.
  test("refuses another case of a listed name on a case-insensitive disk, and a symlink to a listed file", () => {
    const insensitive = spawnSync("test", ["-e", join(child, "changelog.md")]).status === 0;
    if (insensitive) assert.equal(decision(hook(child, join(child, "changelog.md"))).permissionDecision, "deny");
    symlinkSync("CHANGELOG.md", join(child, "link.md"));
    try {
      assert.equal(decision(hook(child, join(child, "link.md"))).permissionDecision, "deny");
    } finally {
      rmSync(join(child, "link.md"));
    }
  });

  test("reads a parentFiles folder written as `shared/` as everything under it", () => {
    const kit = { project: "t", parentFiles: ["shared/"] };
    writeFileSync(join(child, "kit.json"), JSON.stringify(kit));
    try {
      assert.equal(decision(hook(child, join(child, "shared", "theme.css"), "Write")).permissionDecision, "deny");
    } finally {
      git(child, "checkout", "--", "kit.json");
    }
  });

  test("lets a path through by an allowed glob, and allow --clear forgets every one", () => {
    const flow = (...args) => spawnSync(process.execPath, [join(SCRIPTS, "worktree-flow.mjs"), ...args], { cwd: child, encoding: "utf8" });
    assert.equal(flow("allow", "src/components/**").status, 0);
    assert.equal(hook(child, join(child, "src", "components", "Button.tsx")).stdout, "");
    const cleared = flow("allow", "--clear");
    assert.equal(cleared.status, 0);
    assert.match(cleared.stdout, /no parent-owned path allowed any more/);
    assert.equal(decision(hook(child, join(child, "src", "components", "Button.tsx"))).permissionDecision, "deny");
    assert.equal(decision(hook(child, join(child, "CHANGELOG.md"))).permissionDecision, "deny");
    assert.equal(flow("allow", "--clear").status, 0, "clearing an empty list is no error");
  });

  test("reads a notebook's notebook_path", () => {
    const refused = run({ cwd: child, tool_name: "NotebookEdit", tool_input: { notebook_path: join(child, "src", "components", "chart.ipynb") } });
    assert.equal(refused?.hookSpecificOutput.permissionDecision, "deny");
  });

  test("lets through on a detached HEAD, which records no role", () => {
    const head = git(child, "rev-parse", "HEAD").stdout.trim();
    git(child, "checkout", "-q", "--detach", head);
    try {
      assert.equal(hook(child, join(child, "CHANGELOG.md")).stdout, "");
    } finally {
      git(child, "checkout", "-q", "claude/child");
    }
  });

  // K6, K7: no git call unless the path is parent-owned; a broken kit.json fails open.
  // N6: counts every process the hook starts, not only calls to an injected role function.
  test("starts no process for a path that is not parent-owned, with parentFiles empty, or with a broken kit.json", () => {
    const original = readFileSync(join(child, "kit.json"), "utf8");
    const realSpawnSync = childProcess.spawnSync;
    let spawns = 0;
    childProcess.spawnSync = (...args) => ((spawns += 1), realSpawnSync(...args));
    syncBuiltinESMExports();
    try {
      // The counter sees the hook's own calls: a parent-owned path asks git for the role.
      run({ cwd: child, tool_input: { file_path: join(child, "CHANGELOG.md") } });
      assert.ok(spawns > 0, "the patched spawnSync reaches the hook");
      spawns = 0;
      assert.equal(run({ cwd: child, tool_input: { file_path: join(child, "src", "app.ts") } }), null);
      writeFileSync(join(child, "kit.json"), JSON.stringify({ project: "t", parentFiles: [] }));
      assert.equal(run({ cwd: child, tool_input: { file_path: join(child, "CHANGELOG.md") } }), null);
      writeFileSync(join(child, "kit.json"), "{ not json");
      assert.equal(run({ cwd: child, tool_input: { file_path: join(child, "CHANGELOG.md") } }), null);
    } finally {
      childProcess.spawnSync = realSpawnSync;
      syncBuiltinESMExports();
      writeFileSync(join(child, "kit.json"), original);
    }
    assert.equal(spawns, 0);
  });

  test("walks past a stray empty .git folder, as git does, and still refuses", () => {
    mkdirSync(join(child, "src", "components", ".git"), { recursive: true });
    try {
      assert.equal(decision(hook(child, join(child, "src", "components", "Button.tsx"))).permissionDecision, "deny");
    } finally {
      rmSync(join(child, "src", "components", ".git"), { recursive: true, force: true });
    }
  });

  // R3: a .git file counts only as a worktree's pointer, whose first line opens with `gitdir:`.
  test("walks past a .git file that is no gitdir pointer, and still refuses", () => {
    writeFileSync(join(child, "src", "components", ".git"), "not a pointer\n");
    try {
      assert.equal(decision(hook(child, join(child, "src", "components", "Button.tsx"))).permissionDecision, "deny");
    } finally {
      rmSync(join(child, "src", "components", ".git"), { force: true });
    }
  });

  test("stays out when hooks.off lists it, outside git, or when the payload names no file", () => {
    const off = { project: "t", parentFiles: ["CHANGELOG.md"], hooks: { off: ["parent-files-guard"] } };
    writeFileSync(join(child, "kit.json"), JSON.stringify(off));
    try {
      assert.equal(run({ cwd: child, tool_input: { file_path: join(child, "src", "components", "Button.tsx") } }), null);
    } finally {
      git(child, "checkout", "--", "kit.json");
    }
    assert.equal(run({ cwd: root, tool_input: { file_path: join(root, "loose.md") } }), null);
    assert.equal(run({ cwd: child, tool_input: {} }), null);
  });
});
