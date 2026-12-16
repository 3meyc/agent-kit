// The SessionStart worktree check (core hook id `worktree-check`, docs: plugins/core/README.md):
// a session in a worktree nested in another checkout's `.claude/worktrees/` reads that checkout's
// `.claude/`, so the note's first line names what the branch enables or disables that the session
// does not get. Silent when the two match.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { describeSettingsDiff, diffSettings, nestedWorktree, worktreeSettingsNote } from "../shared/worktree-settings.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const hook = join(repo, "plugins", "core", "hooks", "session-start.mjs");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "agent-kit-worktree-check-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

const OUTER = { enabledPlugins: { "core@agent-kit": true, "old-ui@my-kit": true } };
const BRANCH = { enabledPlugins: { "core@agent-kit": true, "old-ui@my-kit": false, "new-ui@my-kit": true } };

/** A checkout `my-app` with a worktree at `.claude/worktrees/inner`, each with its own settings. */
function fixture(name, inner) {
  const main = join(scratch, name, "my-app");
  mkdirSync(join(main, ".claude"), { recursive: true });
  writeFileSync(join(main, ".claude", "settings.json"), `${JSON.stringify(OUTER, null, 2)}\n`);
  git(join(scratch, name), "init", "-q", "-b", "dev", "my-app");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "init");
  git(main, "worktree", "add", "-q", ".claude/worktrees/inner", "-b", "claude/inner");
  const worktree = join(main, ".claude", "worktrees", "inner");
  writeFileSync(join(worktree, ".claude", "settings.json"), `${JSON.stringify(inner, null, 2)}\n`);
  mkdirSync(join(worktree, "src"), { recursive: true });
  return { main, worktree };
}

/** Run the hook's `rules` part as Claude Code does: payload on stdin, project dir in the env. */
function runRules(cwd, project, payloadCwd = cwd) {
  const run = spawnSync(process.execPath, [hook, "rules"], {
    cwd,
    input: JSON.stringify({ hook_event_name: "SessionStart", source: "startup", cwd: payloadCwd }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
  });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

describe("worktree settings diff", () => {
  it("names the plugins the branch turns on and off, and other changed keys", () => {
    const diff = diffSettings(OUTER, { ...BRANCH, hooks: { Stop: [] } });
    assert.deepEqual(diff, { enables: ["new-ui@my-kit"], disables: ["old-ui@my-kit"], keys: ["hooks"] });
    assert.equal(describeSettingsDiff({ ...diff, state: null }), "this branch enables new-ui@my-kit and disables old-ui@my-kit, and also changes hooks");
  });

  it("treats a key order change as no change", () => {
    assert.deepEqual(diffSettings({ a: 1, b: { x: 1, y: 2 } }, { b: { y: 2, x: 1 }, a: 1 }), { enables: [], disables: [], keys: [] });
  });
});

describe("session start in a nested worktree", () => {
  it("mismatch: the first line names what the branch enables and disables", () => {
    const { main, worktree } = fixture("mismatch", BRANCH);
    assert.deepEqual(nestedWorktree(join(worktree, "src")), { outer: main, inner: worktree });
    // The desktop app passes the outer checkout as the project; the payload's cwd is the worktree.
    const out = runRules(join(worktree, "src"), main);
    const [first, second, third] = out.split("\n");
    console.log(`# first line: ${first}`);
    assert.match(first, /^⚠︎ Worktree settings differ from the checkout this session reads \(.*my-app\): this branch enables new-ui@my-kit and disables old-ui@my-kit; this session runs the outer checkout's set\.$/);
    assert.match(second, /^Remedy: land this branch's \.claude\/ on .*my-app .*or start the session outside the checkout/);
    assert.equal(third, "", "a blank line, then the rules");
    assert.match(out, /# agent-kit core rules/);
  });

  it("match: says nothing, and the rules come first", () => {
    const { main, worktree } = fixture("match", OUTER);
    assert.equal(worktreeSettingsNote([worktree]), "");
    assert.match(runRules(worktree, main).split("\n")[0], /^# agent-kit core rules/);
  });

  it("names a skill the branch adds when the settings match", () => {
    const { worktree } = fixture("skill", OUTER);
    mkdirSync(join(worktree, ".claude", "skills", "new-skill"), { recursive: true });
    assert.match(worktreeSettingsNote([worktree]).split("\n")[0], /: this branch's \.claude\/skills \+new-skill; this session runs the outer checkout's \.claude\/ instead\.$/);
  });

  it("is silent outside a nested worktree and when hooks.off lists worktree-check", () => {
    const { main, worktree } = fixture("off", BRANCH);
    assert.equal(worktreeSettingsNote([main, null, undefined]), "");
    writeFileSync(join(main, "kit.json"), '{"hooks":{"off":["worktree-check"]}}\n');
    assert.match(runRules(worktree, main).split("\n")[0], /^# agent-kit core rules/);
  });
});
