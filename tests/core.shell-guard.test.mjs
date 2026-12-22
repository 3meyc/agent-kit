// Shell duties of the core PreToolUse dispatcher: shell-guard (asks and notes), the merge of the
// duties' outputs, and rtk-rewrite's hint for a command a pipe kept raw.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { askReasons, forcePush, killByPattern, notIgnored, repoEdits, run as runGuard } from "../plugins/core/hooks/shell-guard.mjs";
import { mergeOutputs } from "../plugins/core/hooks/shell-pre.mjs";
import { firstPipeStage, pipeHint, run as runRtk } from "../plugins/core/hooks/rtk-rewrite.mjs";
import { gitActions, gitleaksArgs, run as runSecretScan } from "../plugins/core/hooks/secret-scan.mjs";
import { shellCommandWords, shellWriteTargets } from "../plugins/core/lib/shell-edits.mjs";

// Native: it expands a Windows 8.3 temp path (RUNNER~1) as the hooks' checkout lookup does.
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "agent-kit-shell-guard-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

function gitRepo(name, files = {}) {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: dir });
  for (const [rel, text] of Object.entries(files)) writeFileSync(join(dir, rel), text);
  return dir;
}

const words = (command, powershell = false) => shellCommandWords(command, { powershell });

describe("shell-guard: kill by pattern", () => {
  it("asks for pkill, killall, taskkill /IM and Stop-Process -Name, through wrappers and chains", () => {
    for (const command of ["pkill -f vite", "sudo killall node", "cd x && pkill node", "taskkill /IM node.exe /F", "taskkill //im node.exe"]) {
      assert.ok(words(command).some((w) => killByPattern(w, false)), command);
    }
    for (const command of ["Stop-Process -Name node", "spps -ProcessName node", "kill -Name node"]) {
      assert.ok(words(command, true).some((w) => killByPattern(w, true)), command);
    }
  });

  it("asks for a kill fed by a name lookup, through timeout and inside bash -c (review F3)", () => {
    for (const command of ["kill $(pgrep -f vite)", "pgrep -f vite | xargs kill", "timeout 5 pkill node", "bash -c \"pkill node\"", "bash -lc 'pkill node'", "sh -c 'git push -f origin dev'"]) {
      assert.ok(askReasons(command, false).length > 0, command);
    }
    assert.ok(askReasons("Get-Process node | Stop-Process", true).length > 0);
    assert.equal(askReasons("Stop-Process -Id 4242", true).length, 0);
    assert.equal(askReasons("kill 4242 && echo done", false).length, 0);
    assert.equal(askReasons("echo pgrep; kill 4242", false).length, 0);
    assert.equal(askReasons("Stop-Process -Name node", true).length, 1);
  });

  it("lets a kill by PID through", () => {
    for (const command of ["kill 4242", "taskkill /PID 4242 /F", "echo pkill"]) {
      assert.ok(!words(command).some((w) => killByPattern(w, false)), command);
    }
    assert.ok(!words("Stop-Process -Id 4242", true).some((w) => killByPattern(w, true)));
  });
});

describe("shell-guard: force push", () => {
  it("asks for every force form", () => {
    for (const command of ["git push --force", "git push -f origin dev", "git push -uf origin dev", "git push --force-with-lease=dev:abc origin dev", "git push --force-if-includes", "git push origin +dev", "git -C repo push --force", "rtk git push -f"]) {
      assert.ok(words(command).some(forcePush), command);
    }
  });

  it("lets a plain push and other git commands through", () => {
    for (const command of ["git push origin dev", "git push -u origin dev", "git push -o ci.skip origin dev", "git push -o +ci.skip origin main", "git fetch -f", "git commit -m '+x'", "git push --delete origin old"]) {
      assert.ok(!words(command).some(forcePush), command);
    }
  });
});

describe("shell-guard: shell edits of repo files", () => {
  it("lists only what the command line writes itself", () => {
    const cwd = resolve("/repo");
    const edits = (command) => shellWriteTargets(command, { cwd }).edits;
    assert.deepEqual(edits("printf 'x' >> docs/plan.md"), [resolve(cwd, "docs/plan.md")]);
    assert.deepEqual(edits("sed -i '' -e 's/a/b/' src/a.ts"), [resolve(cwd, "src/a.ts")]);
    assert.deepEqual(edits(`node -e "require('fs').writeFileSync('src/b.ts', s)"`), [resolve(cwd, "src/b.ts")]);
    assert.deepEqual(edits("echo x | tee notes.md"), [resolve(cwd, "notes.md")]);
    for (const command of ["prettier --write src/a.ts", "pnpm add left-pad", "mv a.ts b.ts", "touch c.ts", "curl -o d.json https://x", "echo hi > /dev/null"]) {
      assert.deepEqual(edits(command), [], command);
    }
  });

  it("keeps paths in the checkout, outside .git and node_modules", () => {
    const paths = ["/repo/a.md", "/repo/.git/config", "/repo/node_modules/x/y.js", "/tmp/x", "/repo"].map((path) => resolve(path));
    assert.deepEqual(repoEdits(paths, resolve("/repo")), ["a.md"]);
  });

  it("drops paths git ignores, and keeps all when git fails", () => {
    const root = gitRepo("ignored", { ".gitignore": "report.json\n" });
    assert.deepEqual(notIgnored(["report.json", "docs/plan.md"], root), ["docs/plan.md"]);
    assert.deepEqual(notIgnored(["a.md"], root, () => ({ status: 128, stdout: "" })), ["a.md"]);
    assert.deepEqual(notIgnored([], root, () => assert.fail("no spawn for nothing")), []);
  });
});

describe("shell-guard run", () => {
  const root = gitRepo("guard", { ".gitignore": "report.json\n" });
  const call = (command, config = {}, tool = "Bash") => runGuard({ tool_name: tool, tool_input: { command }, cwd: root }, config);

  it("asks with a reason that names the cause", () => {
    const out = call("pkill -f vite && git push --force").hookSpecificOutput;
    assert.equal(out.permissionDecision, "ask");
    assert.match(out.permissionDecisionReason, /`pkill`.*PID.*force push/);
  });

  it("notes a shell edit of a tracked path, naming Edit and Write, and runs it", () => {
    const out = call("printf 'x' >> docs/plan.md; echo y > report.json; echo z > /tmp/scratch.txt").hookSpecificOutput;
    assert.equal(out.permissionDecision, undefined);
    assert.match(out.additionalContext, /`docs\/plan\.md` from the shell.*Edit or Write/);
    assert.doesNotMatch(out.additionalContext, /report\.json|scratch/);
  });

  it("notes a shell edit when the cwd is reached through a symlink (review F4)", () => {
    const link = join(scratch, "guard-link");
    // A junction on Windows, which needs no privilege; the type is ignored elsewhere.
    symlinkSync(root, link, "junction");
    const out = runGuard({ tool_name: "Bash", tool_input: { command: "echo x >> docs/plan.md" }, cwd: link }, {});
    assert.match(out?.hookSpecificOutput.additionalContext ?? "", /`docs\/plan\.md`/);
  });

  it("is silent for ordinary calls, other tools, and when switched off", () => {
    assert.equal(call("git status && ls -la"), null);
    assert.equal(call("pkill node", { hooks: { off: ["shell-guard"] } }), null);
    assert.equal(runGuard({ tool_name: "Read", tool_input: {}, cwd: root }, {}), null);
  });
});

describe("shell-pre mergeOutputs", () => {
  const rtk = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecisionReason: "RTK auto-rewrite", updatedInput: { command: "rtk git push -f" } } };
  const ask = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "shell-guard: force push", additionalContext: "note A" } };

  it("keeps the strongest decision with its reason, RTK's rewrite and every context", () => {
    const merged = mergeOutputs(mergeOutputs(null, ask), rtk).hookSpecificOutput;
    assert.equal(merged.permissionDecision, "ask");
    assert.equal(merged.permissionDecisionReason, "shell-guard: force push");
    assert.deepEqual(merged.updatedInput, { command: "rtk git push -f" });
    assert.equal(merged.additionalContext, "note A");
    const allow = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", additionalContext: "note B" } };
    const both = mergeOutputs(ask, allow).hookSpecificOutput;
    assert.equal(both.permissionDecision, "ask");
    assert.equal(both.additionalContext, "note A\n\nnote B");
  });

  it("keeps RTK's decision-less reason when nothing decided", () => {
    assert.deepEqual(mergeOutputs(null, rtk), rtk);
    const note = { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: "n" } };
    assert.equal(mergeOutputs(note, rtk).hookSpecificOutput.permissionDecisionReason, "RTK auto-rewrite");
  });
});

describe("rtk-rewrite pipe hint (#103)", () => {
  it("finds the first top-level pipe stage and its consumer", () => {
    assert.deepEqual(firstPipeStage("pnpm exec vitest run 2>&1 | tail -20"), { stage: "pnpm exec vitest run", consumer: "tail" });
    assert.deepEqual(firstPipeStage("pnpm tsc |& head"), { stage: "pnpm tsc", consumer: "head" });
    assert.deepEqual(firstPipeStage("grep -E 'a|b' x | cut -f1"), { stage: "grep -E 'a|b' x", consumer: "cut" });
    for (const command of ["a || b", "echo $(x | y)", "cat <<EOF | tail\nx\nEOF", "ls", "| tail", "make >| build.log"]) assert.equal(firstPipeStage(command), null, command);
  });

  it("gives no hint when the pipe is the command's meaning, not a trim (review F1)", () => {
    const spawn = () => assert.fail("no rtk call for such a pipe");
    for (const command of ["git diff | git apply --check", "find . -name x | xargs rm", "ls | wc -l", "cat package.json | jq .version"]) {
      assert.equal(pipeHint(command, "/repo", spawn), null, command);
    }
  });

  const spawnAnswer = (status, stdout) => {
    const calls = [];
    return { calls, spawn: (cmd, args) => (calls.push([cmd, ...args]), { status, stdout }) };
  };

  it("names the bare form when RTK rewrites the first stage alone", () => {
    const { calls, spawn } = spawnAnswer(3, "rtk vitest\n");
    assert.match(pipeHint("pnpm exec vitest run 2>&1 | tail -20", "/repo", spawn), /because of `\| tail`.*`pnpm exec vitest run` reaches RTK as `rtk vitest`/);
    assert.deepEqual(calls, [["rtk", "rewrite", "--", "pnpm exec vitest run"]]);
  });

  it("says nothing when RTK cannot help, or for git in a .claude/worktrees checkout", () => {
    assert.equal(pipeHint("node build.mjs | tail", "/repo", spawnAnswer(1, "").spawn), null);
    assert.equal(pipeHint("echo x | tail", "/repo", spawnAnswer(0, "echo x").spawn), null);
    const { calls, spawn } = spawnAnswer(0, "rtk git log");
    assert.equal(pipeHint("git log --oneline | tail -3", "/repo/.claude/worktrees/x-1a2b", spawn), null);
    assert.equal(calls.length, 0);
    assert.notEqual(pipeHint("git log --oneline | tail -3", "/repo", spawn), null);
  });

  it("gives no hint when RTK's own hook rewrote the command", () => {
    const answer = { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: "ls | rtk grep x" } } };
    const calls = [];
    const spawn = (cmd, args) => (calls.push(args[0]), args[0] === "hook" ? { status: 0, stdout: JSON.stringify(answer) } : { status: 0, stdout: "rtk ls" });
    assert.deepEqual(runRtk({ tool_name: "Bash", tool_input: { command: "ls | grep x" }, cwd: "/repo" }, {}, { spawn, files: [] }), answer);
    assert.deepEqual(calls, ["hook"]);
    const raw = (cmd, args) => (args[0] === "hook" ? { status: 0, stdout: "" } : { status: 3, stdout: "rtk vitest" });
    const hinted = runRtk({ tool_name: "Bash", tool_input: { command: "pnpm exec vitest run | tail" }, cwd: "/repo" }, {}, { spawn: raw, files: [] });
    assert.match(hinted.hookSpecificOutput.additionalContext, /rtk vitest/);
  });
});

describe("secret-scan (#99)", () => {
  const root = gitRepo("secrets");
  const call = (command, spawn, config = {}) => runSecretScan({ tool_name: "Bash", tool_input: { command }, cwd: root }, config, { spawn });
  // A gitleaks JSON report as 8.30 writes it, secret redacted; the token itself never appears here.
  const report = JSON.stringify([{ RuleID: "github-pat", File: "config.js", StartLine: 1, Commit: "73e7ceb8a1b2", Secret: "REDACTED" }]);

  it("finds commit and push through wrappers and chains, once each", () => {
    assert.deepEqual(gitActions("git add a && git commit -m x && rtk git push"), ["commit", "push"]);
    assert.deepEqual(gitActions("git -C repo commit --amend; git commit -m y"), ["commit"]);
    assert.deepEqual(gitActions("git status && git log"), []);
    assert.deepEqual(gitleaksArgs("commit").slice(0, 3), ["git", "--pre-commit", "--staged"]);
    assert.deepEqual(gitleaksArgs("push").slice(0, 3), ["git", "--log-opts", "HEAD --not --remotes"]);
  });

  it("refuses a call whose scan finds a secret, naming each finding and not the secret", () => {
    const calls = [];
    const spawn = (cmd, args, options) => (calls.push([cmd, args[1], options.cwd]), { status: 1, stdout: report, stderr: "" });
    const out = call("git commit -m x && git push", spawn).hookSpecificOutput;
    assert.equal(out.permissionDecision, "deny");
    assert.match(out.permissionDecisionReason, /2 possible secret\(s\).*github-pat at config\.js:1 in commit 73e7ceb8 \(commit\); github-pat .*\(push\)/);
    assert.doesNotMatch(out.permissionDecisionReason, /REDACTED/);
    assert.deepEqual(calls.map(([cmd, scope]) => [cmd, scope]), [["gitleaks", "--pre-commit"], ["gitleaks", "--log-opts"]]);
    assert.equal(calls[0][2], root);
  });

  it("lets a clean call through, skips without gitleaks or when switched off, and says when it could not scan", () => {
    assert.equal(call("git commit -m x", () => ({ status: 0, stdout: "[]" })), null);
    const missing = Object.assign(new Error("spawnSync gitleaks ENOENT"), { code: "ENOENT" });
    assert.equal(call("git commit -m x", () => ({ status: null, error: missing })), null);
    assert.equal(call("git commit -m x", () => assert.fail("no scan when off"), { hooks: { off: ["secret-scan"] } }), null);
    assert.equal(call("ls", () => assert.fail("no scan without git")), null);
    const failed = call("git push", () => ({ status: 126, stdout: "", stderr: "bad config\nmore" })).hookSpecificOutput;
    assert.equal(failed.permissionDecision, undefined);
    assert.match(failed.additionalContext, /could not scan push \(bad config\)/);
  });

  it("drops RTK's rewrite of a refused call when the outputs merge", () => {
    const deny = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "secret-scan: x" } };
    const rtk = { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { command: "rtk git push" } } };
    assert.equal(mergeOutputs(deny, rtk).hookSpecificOutput.updatedInput, undefined);
  });

  const hasGitleaks = spawnSync("gitleaks", ["version"], { encoding: "utf8" }).status === 0;
  it("refuses a staged token with the real gitleaks", { skip: hasGitleaks ? false : "gitleaks is not on PATH" }, () => {
    const repo = gitRepo("real-leak");
    // Built at run time, so no token-shaped string sits in this file for a scanner to flag.
    writeFileSync(join(repo, "config.js"), `export const token = "${["ghp", "R7k2Lm9Qx4Vb8Nw3Pz6Ty1Hc5Jd0Fs2Ga7Ke"].join("_")}";\n`);
    spawnSync("git", ["add", "config.js"], { cwd: repo });
    const out = runSecretScan({ tool_name: "Bash", tool_input: { command: "git commit -m x" }, cwd: repo }, {});
    assert.equal(out?.hookSpecificOutput.permissionDecision, "deny");
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /config\.js:1/);
  });
});
