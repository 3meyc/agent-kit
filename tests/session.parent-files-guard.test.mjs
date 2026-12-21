// The session plugin's PreToolUse hook `parent-files-guard` (#90): a sub-session's edit to a path
// only the main session edits is refused before the child builds on it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
