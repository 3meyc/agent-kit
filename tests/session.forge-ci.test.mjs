import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { EXIT, main, parseArgs, pollInterval } from "../plugins/session/scripts/forge-ci.mjs";
import { githubRunState, gitlabRunState } from "../shared/forge.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "forge-ci-")));
after(() => rmSync(root, { recursive: true, force: true }));
// No network: a fetch of the fake https origins fails at once instead of resolving a host.
process.env.GIT_ALLOW_PROTOCOL = "file";

/** A repo with two commits and the given origin URL and kit.json. */
function repo(name, url, kit = { project: name }) {
  const dir = join(root, name);
  mkdirSync(dir);
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout.trim();
  git("init", "-q", "-b", "dev");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("config", "commit.gpgsign", "false");
  git("remote", "add", "origin", url);
  writeFileSync(join(dir, "kit.json"), JSON.stringify(kit));
  git("add", "kit.json");
  git("commit", "-q", "-m", "one");
  git("commit", "-q", "--allow-empty", "-m", "two");
  return { dir, head: git("rev-parse", "HEAD"), parent: git("rev-parse", "HEAD~1") };
}

/**
 * A `.mjs` stand-in for `gh` or `glab` (a node script: Windows cannot spawn a shebang one). It
 * logs its arguments and answers by the longest key its arguments start with, one answer per call
 * from that key's list (the last one repeats); `{ fail: "…" }` exits 1 with that on stderr.
 */
function standIn(name, answers) {
  const file = join(root, `${name}.mjs`);
  const state = join(root, `${name}.state.json`);
  writeFileSync(state, "{}");
  writeFileSync(
    file,
    [
      'import { appendFileSync, readFileSync, writeFileSync } from "node:fs";',
      'const args = process.argv.slice(2).join(" ");',
      `appendFileSync(${JSON.stringify(join(root, `${name}.calls`))}, args + "\\n");`,
      `const answers = ${JSON.stringify(answers)};`,
      "const key = Object.keys(answers).filter((k) => args.startsWith(k)).sort((a, b) => b.length - a.length)[0];",
      'if (!key) { console.error("HTTP 404: Not Found"); process.exit(1); }',
      `const state = JSON.parse(readFileSync(${JSON.stringify(state)}, "utf8"));`,
      "const n = state[key] ?? 0;",
      "state[key] = n + 1;",
      `writeFileSync(${JSON.stringify(state)}, JSON.stringify(state));`,
      "const list = answers[key];",
      "const answer = list[Math.min(n, list.length - 1)];",
      "if (answer && answer.fail) { console.error(answer.fail); process.exit(1); }",
      'process.stdout.write(typeof answer === "string" ? answer : JSON.stringify(answer));',
      "",
    ].join("\n"),
  );
  return { file, calls: () => readFileSync(join(root, `${name}.calls`), "utf8") };
}

/** `main` with a stand-in, collecting what it prints; `proto` is PROTO_HOME (none by default). */
const PROGRESS = /^(waiting for \d+ run\(s\) of |  … )/;

async function forgeCi(cwd, env, ...argv) {
  const saved = { gh: process.env.FORGE_CI_GH, glab: process.env.FORGE_CI_GLAB, proto: process.env.PROTO_HOME, min: process.env.FORGE_CI_MIN_INTERVAL };
  process.env.FORGE_CI_GH = env.gh ?? join(root, "no-such-gh");
  process.env.FORGE_CI_GLAB = env.glab ?? join(root, "no-such-glab");
  process.env.PROTO_HOME = env.proto ?? join(root, "no-such-proto");
  // The stand-ins answer at once: no need for the 1 s floor between reads.
  process.env.FORGE_CI_MIN_INTERVAL = "0";
  const lines = [];
  try {
    const code = await main(argv, { cwd, out: (line) => lines.push(line) });
    // `proof`'s progress lines (what it waits for, a line a minute, a line as each run ends) are
    // kept apart, so the report and its verdict are compared as before.
    const isProgress = (line) => PROGRESS.test(line);
    return { code, out: lines.filter((line) => !isProgress(line)).join("\n"), progress: lines.filter(isProgress) };
  } finally {
    for (const [key, name] of [["gh", "FORGE_CI_GH"], ["glab", "FORGE_CI_GLAB"], ["proto", "PROTO_HOME"], ["min", "FORGE_CI_MIN_INTERVAL"]]) {
      if (saved[key] === undefined) delete process.env[name];
      else process.env[name] = saved[key];
    }
  }
}

test("states: each forge's statuses map to one set", () => {
  assert.equal(githubRunState("in_progress", null), "running");
  assert.equal(githubRunState("completed", "success"), "success");
  assert.equal(githubRunState("completed", "timed_out"), "failed");
  assert.equal(githubRunState("completed", "cancelled"), "cancelled");
  assert.equal(gitlabRunState("pending"), "running");
  assert.equal(gitlabRunState("canceled"), "cancelled");
  assert.equal(gitlabRunState("manual"), "manual");
  assert.equal(gitlabRunState("failed"), "failed");
});

test("parseArgs takes values after their flag and keeps the rest positional", () => {
  const { positional, values, flags } = parseArgs(["dev", "--contains", "HEAD", "--json"]);
  assert.deepEqual(positional, ["dev"]);
  assert.equal(values["--contains"], "HEAD");
  assert.deepEqual([...flags], ["--json"]);
});

describe("on a self-hosted GitLab (kit.json forge)", () => {
  const WHERE = "-R https://git.example.com/grp/app";
  let at;
  before(() => {
    at = repo("gitlab", "https://git.example.com/grp/app.git", { project: "app", forge: "gitlab" });
  });

  test("runs lists the commit's pipelines, looking once more when none shows yet", async () => {
    const glab = standIn("glab-runs", {
      "ci list --sha": [[], [{ id: 7, status: "running", sha: at.head, web_url: "https://git.example.com/grp/app/-/pipelines/7" }]],
    });
    const { code, out } = await forgeCi(at.dir, { glab: glab.file }, "runs", "HEAD", "--retry", "0");
    assert.equal(code, 0);
    assert.match(out, /^\w{7}: 1 run\(s\) on gitlab$/m);
    assert.match(out, /^7 running pipeline 7 — https:\/\/git\.example\.com\/grp\/app\/-\/pipelines\/7$/m);
    assert.match(glab.calls(), new RegExp(`^ci list --sha ${at.head} --per-page 20 --output json ${WHERE}$`, "m"));
  });

  test("runs says when the commit has no pipeline", async () => {
    const glab = standIn("glab-none", { "ci list --sha": [[]] });
    const { code, out } = await forgeCi(at.dir, { glab: glab.file }, "runs", "HEAD", "--retry", "0");
    assert.equal(code, 1);
    assert.match(out, /^no CI run for \w{7} on gitlab$/);
  });

  test("wait reads the pipeline until it ends, and its exit tells the result", async () => {
    const cases = [
      ["success", EXIT.success],
      ["failed", EXIT.failed],
      ["canceled", EXIT.cancelled],
      ["manual", EXIT.other],
    ];
    for (const [status, exit] of cases) {
      const glab = standIn(`glab-wait-${status}`, {
        "ci get --pipeline-id 7": [{ id: 7, status: "pending" }, { id: 7, status: "running" }, { id: 7, status, web_url: "u" }],
      });
      const { code, out } = await forgeCi(at.dir, { glab: glab.file }, "wait", "7", "--interval", "0");
      assert.equal(code, exit, status);
      assert.equal(glab.calls().trim().split("\n").length, 3);
      assert.match(out, new RegExp(`^7 ${status === "canceled" ? "cancelled" : status} pipeline 7 — u$`));
    }
  });

  test("wait survives one failed read, gives up after three in a row, and times out", async () => {
    const blip = standIn("glab-blip", { "ci get --pipeline-id 7": [{ fail: "connection reset" }, { id: 7, status: "success" }] });
    assert.equal((await forgeCi(at.dir, { glab: blip.file }, "wait", "7", "--interval", "0")).code, EXIT.success);
    const denied = standIn("glab-403", { "ci get --pipeline-id 7": [{ fail: "403 Forbidden: insufficient_granular_scope" }] });
    const refused = await forgeCi(at.dir, { glab: denied.file }, "wait", "7", "--interval", "0");
    assert.equal(refused.code, EXIT.unseen);
    assert.equal(refused.out, "cannot read run 7: glab failed (403 Forbidden: insufficient_granular_scope)");
    const slow = standIn("glab-slow", { "ci get --pipeline-id 7": [{ id: 7, status: "running", web_url: "u" }] });
    const late = await forgeCi(at.dir, { glab: slow.file }, "wait", "7", "--interval", "0", "--timeout", "0");
    assert.equal(late.code, EXIT.timeout);
    assert.equal(late.out, "run 7 still running after 0 min — u");
  });

  test("wait without glab says so", async () => {
    const { code, out } = await forgeCi(at.dir, {}, "wait", "7", "--interval", "0");
    assert.equal(code, EXIT.unseen);
    assert.equal(out, "cannot read run 7: glab not found");
  });

  // What proto's shim prints where no .prototools declares the tool (#84).
  const PROTO_FAIL = '{"code":"proto::tool::unknown_id","message":"Unable to proceed, glab is not a built-in plugin and has not been configured with [plugins] in a .prototools file."}';

  test("a proto shim that cannot resolve glab here, with no proto binary, exits 3 naming the shim and the fix", async () => {
    const shim = standIn("glab-shim", { ci: [{ fail: PROTO_FAIL }] });
    const proto = join(root, "proto-empty");
    const { code, out } = await forgeCi(at.dir, { glab: shim.file, proto }, "runs", "HEAD", "--retry", "0");
    assert.equal(code, EXIT.unseen);
    assert.match(out, /^cannot list the runs of \w{7}: glab on PATH is proto's shim and cannot resolve glab in this folder \(proto::tool::unknown_id\)/);
    assert.match(out, /declare glab in a \.prototools here, or set FORGE_CI_GLAB to the glab binary$/);
  });

  // proto's bin holds a real executable, not a `.mjs`: a shell wrapper, which Windows cannot spawn.
  test("a proto shim that cannot resolve glab here is retried through proto's own binary", { skip: process.platform === "win32" }, async () => {
    const shim = standIn("glab-shim-retry", { ci: [{ fail: PROTO_FAIL }] });
    const real = standIn("glab-real", { "ci list --sha": [[{ id: 7, status: "success", sha: at.head }]] });
    const proto = join(root, "proto-home");
    mkdirSync(join(proto, "bin"), { recursive: true });
    writeFileSync(join(proto, "bin", "glab"), `#!/bin/sh\nexec "${process.execPath}" "${real.file}" "$@"\n`);
    chmodSync(join(proto, "bin", "glab"), 0o755);
    const { code, out } = await forgeCi(at.dir, { glab: shim.file, proto }, "runs", "HEAD", "--retry", "0");
    assert.equal(code, 0);
    assert.match(out, /^7 success pipeline 7$/m);
    assert.match(real.calls(), new RegExp(`^ci list --sha ${at.head} `, "m"));
  });

  test("failed names every job that did not succeed: its stage, the forge's reason and the end of its log", async () => {
    const started = "2026-12-16T10:00:00Z";
    const glab = standIn("glab-failed", {
      "ci get --pipeline-id 7 --with-job-details": [
        {
          id: 7,
          jobs: [
            { id: 70, name: "lint", stage: "test", status: "failed", started_at: started, failure_reason: "script_failure" },
            { id: 71, name: "unit", stage: "test", status: "success", started_at: started },
            { id: 72, name: "gate", stage: "test", status: "failed", started_at: started, allow_failure: true },
            { id: 73, name: "e2e", stage: "test", status: "canceled", failure_reason: "stuck_or_timeout_failure" },
            { id: 74, name: "deploy", stage: "deploy", status: "skipped" },
          ],
        },
      ],
      "ci trace 70": ["one\ntwo\nerror: max-lines\n"],
      "ci trace 72": ["Quality gate failed\n"],
    });
    const { code, out } = await forgeCi(at.dir, { glab: glab.file }, "failed", "7", "--lines", "2");
    assert.equal(code, 0);
    assert.equal(
      out,
      [
        "✗ lint — failed, stage test",
        "  reason: script failure",
        "  two",
        "  error: max-lines",
        "✗ gate — failed (allowed to fail), stage test",
        "  Quality gate failed",
        "✗ e2e — cancelled, never started",
        "  reason: stuck or timeout failure",
        "run 7: 3 job(s) did not succeed: 1 failed, 1 failed but allowed to fail, 1 never started",
      ].join("\n"),
    );
    assert.match(glab.calls(), new RegExp(`^ci get --pipeline-id 7 --with-job-details --output json ${WHERE}$`, "m"));
    assert.match(glab.calls(), new RegExp(`^ci trace 70 ${WHERE}$`, "m"));
    assert.doesNotMatch(glab.calls(), /^ci trace 73/m, "no log for a job that never started");
  });

  // #92: a gate allowed to fail leaves the pipeline green; the proof still names it.
  test("proof marks a job allowed to fail that failed, in a green pipeline", async () => {
    const started = "2026-12-16T10:00:00Z";
    const glab = standIn("glab-proof-gate", {
      "ci list --sha": [[{ id: 7, status: "success", sha: at.head, web_url: "u" }]],
      "ci get --pipeline-id 7 --output": [{ id: 7, status: "success", web_url: "u" }],
      "ci get --pipeline-id 7 --with-job-details": [
        {
          id: 7,
          jobs: [
            { id: 70, name: "build&test", stage: "test", status: "success", started_at: started },
            { id: 71, name: "quality_gate", stage: "test", status: "failed", started_at: started, allow_failure: true },
          ],
        },
      ],
      "ci trace 71": ["Quality gate failed (3 issues)\n"],
    });
    const { code, out } = await forgeCi(at.dir, { glab: glab.file }, "proof", "HEAD", "--interval", "0", "--retry", "0");
    assert.equal(code, EXIT.success);
    assert.equal(
      out,
      [
        "7 success pipeline 7 — u",
        "  ✓ build&test",
        "  ⚠︎ quality_gate — failed (allowed to fail), stage test",
        "✗ quality_gate — failed (allowed to fail), stage test",
        "  Quality gate failed (3 issues)",
        "run 7: 1 job(s) did not succeed: 1 failed but allowed to fail",
        `proof for ${at.head.slice(0, 7)}: ✓ green (1 run(s): pipeline 7); allowed to fail and failed: quality_gate`,
      ].join("\n"),
    );
  });

  // V4: the same check on GitLab, reading the job's trace.
  test("proof checks a ciProof line in a GitLab job's trace, and exits 7 when a green job lacks it", async () => {
    const kitRepo = repo("gitlab-ciproof", "https://git.example.com/grp/app2.git", { project: "k", forge: "gitlab", ciProof: { quality_gate: "Quality gate passed" } });
    const started = "2026-12-16T10:00:00Z";
    const answers = (trace) => ({
      "ci list --sha": [[{ id: 7, status: "success", sha: kitRepo.head, web_url: "u" }]],
      "ci get --pipeline-id 7 --output": [{ id: 7, status: "success", web_url: "u" }],
      "ci get --pipeline-id 7 --with-job-details": [{ id: 7, jobs: [{ id: 71, name: "quality_gate", stage: "test", status: "success", started_at: started }] }],
      "ci trace 71": [trace],
    });
    const passed = await forgeCi(kitRepo.dir, { glab: standIn("glab-ciproof-ok", answers("\u001b[32mQuality gate passed (3 checks)\u001b[0m\n")).file }, "proof", "HEAD", "--interval", "0", "--retry", "0");
    assert.equal(passed.code, EXIT.success);
    assert.match(passed.out, /^  ✓ proof: quality_gate in quality_gate — "Quality gate passed \(3 checks\)"$/m);
    const missing = await forgeCi(kitRepo.dir, { glab: standIn("glab-ciproof-missing", answers("Quality gate failed (2 issues)\n")).file }, "proof", "HEAD", "--interval", "0", "--retry", "0");
    assert.equal(missing.code, EXIT.gateMissing);
    // X8: section markers and timestamped lines, as GitLab's job log docs show them (unverified against a live instance).
    const sectioned = [
      "2024-04-11T13:40:46.012345Z 00O section_start:1712843000:step_script\r\u001b[0K\u001b[0K\u001b[36;1mExecuting \"step_script\" stage\u001b[0;m",
      "2024-04-11T13:40:46.112345Z 01O Quality gate passed (3 checks)",
      "2024-04-11T13:40:46.212345Z 00O section_end:1712843001:step_script\r\u001b[0K",
      "",
    ].join("\n");
    const marked = await forgeCi(kitRepo.dir, { glab: standIn("glab-ciproof-sections", answers(sectioned)).file }, "proof", "HEAD", "--interval", "0", "--retry", "0");
    assert.equal(marked.code, EXIT.success);
    assert.match(marked.out, /^  ✓ proof: quality_gate in quality_gate — "Quality gate passed \(3 checks\)"$/m);
  });

  // X1 on GitLab: a named job allowed to fail that failed, in a green pipeline, did not run its gate.
  test("proof says a GitLab job allowed to fail did not run its gate, exit 7", async () => {
    const kitRepo = repo("gitlab-ciproof-allowed", "https://git.example.com/grp/app3.git", { project: "k", forge: "gitlab", ciProof: { quality_gate: "Quality gate passed" } });
    const glab = standIn("glab-ciproof-allowed", {
      "ci list --sha": [[{ id: 7, status: "success", sha: kitRepo.head, web_url: "u" }]],
      "ci get --pipeline-id 7 --output": [{ id: 7, status: "success", web_url: "u" }],
      "ci get --pipeline-id 7 --with-job-details": [{ id: 7, jobs: [{ id: 71, name: "quality_gate", stage: "test", status: "failed", allow_failure: true, started_at: "2026-12-16T10:00:00Z" }] }],
      "ci trace 71": ["Quality gate failed\n"],
    });
    const { code, out } = await forgeCi(kitRepo.dir, { glab: glab.file }, "proof", "HEAD", "--interval", "0", "--retry", "0");
    assert.equal(code, EXIT.gateMissing);
    assert.match(out, /^  ✗ proof: quality_gate in quality_gate — did not run its gate: failed, allowed to fail$/m);
    // Z8: a manual job may carry allow_failure without having failed: its own state comes first.
    const manual = standIn("glab-ciproof-manual", {
      "ci list --sha": [[{ id: 7, status: "success", sha: kitRepo.head, web_url: "u" }]],
      "ci get --pipeline-id 7 --output": [{ id: 7, status: "success", web_url: "u" }],
      "ci get --pipeline-id 7 --with-job-details": [{ id: 7, jobs: [{ id: 72, name: "quality_gate", stage: "test", status: "manual", allow_failure: true }] }],
    });
    const waiting = await forgeCi(kitRepo.dir, { glab: manual.file }, "proof", "HEAD", "--interval", "0", "--retry", "0");
    assert.equal(waiting.code, EXIT.gateMissing);
    assert.match(waiting.out, /^  ✗ proof: quality_gate in quality_gate — did not run its gate: manual, allowed to fail$/m);
  });

  test("newest takes the newest pipeline on the base and checks it holds the pushed commit", async () => {
    const holds = standIn("glab-newest", { "ci list --ref dev": [[{ id: 9, status: "running", sha: at.head }]] });
    const yes = await forgeCi(at.dir, { glab: holds.file }, "newest", "origin/dev", "--contains", "HEAD~1");
    assert.equal(yes.code, 0);
    assert.match(yes.out, /^newest run on dev: 9 running pipeline 9 — holds \w{7}: yes$/);
    assert.match(holds.calls(), new RegExp(`^ci list --ref dev --per-page 1 --output json ${WHERE}$`, "m"));
    const older = standIn("glab-older", { "ci list --ref dev": [[{ id: 8, status: "success", sha: at.parent }]] });
    assert.match((await forgeCi(at.dir, { glab: older.file }, "newest", "dev", "--contains", "HEAD")).out, /holds \w{7}: no$/);
    const gone = standIn("glab-gone", { "ci list --ref dev": [[{ id: 8, status: "success", sha: "f".repeat(40) }]] });
    const unknown = await forgeCi(at.dir, { glab: gone.file }, "newest", "dev", "--contains", "HEAD");
    assert.equal(unknown.code, 1);
    assert.match(unknown.out, /holds \w{7}: unknown \(fffffff not fetched\)$/);
  });
});

describe("on GitHub", () => {
  let at;
  before(() => {
    at = repo("github", "https://github.com/my-org/my-app.git");
  });

  test("runs lists the commit's workflow runs through gh", async () => {
    const gh = standIn("gh-runs", {
      "run list --commit": [[{ databaseId: 5, workflowName: "Checks", status: "completed", conclusion: "success", url: "u5", headSha: at.head }]],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "runs", "HEAD");
    assert.equal(code, 0);
    assert.match(out, /^5 success Checks — u5$/m);
    assert.match(gh.calls(), new RegExp(`^run list --commit ${at.head} --limit 20 --json databaseId,workflowName,workflowDatabaseId,status,conclusion,url,headSha$`, "m"));
  });

  test("wait ends on a failed run with exit 1", async () => {
    const gh = standIn("gh-wait", {
      "run view 5 --json": [
        { databaseId: 5, workflowName: "Checks", status: "in_progress" },
        { databaseId: 5, workflowName: "Checks", status: "completed", conclusion: "failure", url: "u5" },
      ],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "wait", "5", "--interval", "0");
    assert.equal(code, EXIT.failed);
    assert.equal(out, "5 failed Checks — u5");
  });

  test("failed names the failed steps and the end of their log", async () => {
    const gh = standIn("gh-failed", {
      "run view 5 --json jobs": [
        {
          jobs: [
            { databaseId: 51, name: "lint", status: "completed", conclusion: "failure", steps: [{ name: "Run lint", conclusion: "failure" }] },
            { databaseId: 52, name: "test", status: "completed", conclusion: "success", steps: [{ name: "Run", conclusion: "success" }] },
          ],
        },
      ],
      "run view 5 --log-failed": ["lint\tRun lint\tline 1\nlint\tRun lint\terror: no-unused-vars\n"],
      "api repos/my-org/my-app/check-runs/51/annotations": [[]],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "failed", "5");
    assert.equal(code, 0);
    assert.equal(out, "✗ lint — failed, step Run lint\n  line 1\n  error: no-unused-vars\nrun 5: 1 job(s) did not succeed: 1 failed");
  });

  // U3: a real run's failed log ran past spawnSync's default buffer and printed "(no log: … ENOBUFS)".
  test("failed reads a failed log larger than the default buffer and keeps its last lines", async () => {
    const noise = Array.from({ length: 20000 }, (_, i) => `lint\tRun lint\tnoise line ${i} ${"x".repeat(60)}`).join("\n");
    const gh = standIn("gh-big-log", {
      "run view 7 --json jobs": [
        { jobs: [{ databaseId: 71, name: "lint", status: "completed", conclusion: "failure", steps: [{ name: "Run lint", conclusion: "failure" }] }] },
      ],
      "run view 7 --log-failed": [`${noise}\nlint\tRun lint\terror: the real failure\n`],
      "api repos/my-org/my-app/check-runs/71/annotations": [[]],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "failed", "7", "--lines", "2");
    assert.equal(code, 0);
    assert.doesNotMatch(out, /ENOBUFS|no log/);
    assert.match(out, /^  error: the real failure$/m);
  });

  // #113: a macOS job no hosted runner picked up ends the run red with no failed step.
  test("failed names a job no runner picked up, with the forge's annotation, as an outage", async () => {
    const gh = standIn("gh-outage", {
      "run view 6 --json jobs": [
        {
          jobs: [
            { databaseId: 61, name: "check (ubuntu-latest)", status: "completed", conclusion: "success", steps: [{ name: "Run", conclusion: "success" }] },
            { databaseId: 62, name: "check (macos-latest)", status: "completed", conclusion: "failure", steps: [] },
          ],
        },
      ],
      "api repos/my-org/my-app/check-runs/62/annotations": [
        [{ annotation_level: "failure", message: "The job was not acquired by Runner of type hosted even after multiple attempts" }],
      ],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "failed", "6");
    assert.equal(code, 0);
    assert.equal(
      out,
      [
        "✗ check (macos-latest) — failed, never started",
        "  reason: The job was not acquired by Runner of type hosted even after multiple attempts",
        "run 6: 1 job(s) did not succeed: 1 never started (no runner took them: an outage or a queue, not a failed check)",
      ].join("\n"),
    );
    assert.doesNotMatch(gh.calls(), /--log-failed/, "no failed-step log to read when nothing ran");
  });

  const run5 = (status, conclusion) => ({ databaseId: 5, workflowName: "Checks", workflowDatabaseId: 100, status, conclusion, url: "u5", headSha: at.head });
  const okJobs = { jobs: [{ databaseId: 51, name: "lint", status: "completed", conclusion: "success", steps: [{ name: "Run", conclusion: "success" }] }] };

  // #92: one call gives the whole CI proof of a pushed commit.
  test("proof waits for the commit's run and prints one line per job", async () => {
    const gh = standIn("gh-proof", {
      "run list --commit": [[run5("in_progress", null)]],
      "run view 5 --json databaseId": [run5("in_progress", null), run5("completed", "success")],
      "run view 5 --json jobs": [okJobs],
    });
    const { code, out, progress } = await forgeCi(at.dir, { gh: gh.file }, "proof", "dev", "--interval", "0", "--retry", "0");
    assert.equal(code, EXIT.success);
    assert.equal(out, `5 success Checks — u5\n  ✓ lint\nproof for ${at.head.slice(0, 7)}: ✓ green (1 run(s): Checks)`);
    // It says what it waits for before the wait, and when each run ends; the verdict stays last.
    assert.equal(progress[0], `waiting for 1 run(s) of ${at.head.slice(0, 7)}: Checks`);
    assert.match(progress[1], /^  … Checks ended success at \d+:\d\d$/);
  });

  test("proof follows a run cancelled for a newer push to the same workflow's run on the newer commit", async () => {
    const onParent = (status, conclusion) => ({ ...run5(status, conclusion), headSha: at.parent });
    const gh = standIn("gh-proof-handover", {
      "run list --commit": [[onParent("in_progress", null)]],
      "run view 5 --json databaseId": [onParent("completed", "cancelled")],
      // The newer commit's quick Docs run is newest; it must not stand in for Checks.
      "run list --branch dev": [
        [
          { databaseId: 9, workflowName: "Docs", workflowDatabaseId: 300, status: "completed", conclusion: "success", url: "u9", headSha: at.head },
          { databaseId: 8, workflowName: "Checks", workflowDatabaseId: 100, status: "in_progress", url: "u8", headSha: at.head },
        ],
      ],
      "run view 8 --json databaseId": [{ databaseId: 8, workflowName: "Checks", status: "completed", conclusion: "failure", url: "u8" }],
      "run view 8 --json jobs": [
        { jobs: [{ databaseId: 81, name: "lint", status: "completed", conclusion: "failure", steps: [{ name: "Run lint", conclusion: "failure" }] }] },
      ],
      "run view 8 --log-failed": ["lint\tRun lint\terror: no-unused-vars\n"],
      "api repos/my-org/my-app/check-runs/81/annotations": [[]],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "proof", "HEAD~1", "--base", "dev", "--interval", "0", "--retry", "0");
    assert.equal(code, EXIT.failed);
    const short = at.parent.slice(0, 7);
    assert.equal(
      out,
      [
        `5 cancelled Checks — u5: cancelled for a newer push; run 8 of Checks on dev holds ${short}, waiting for it`,
        "8 failed Checks — u8",
        "  ✗ lint — failed, step Run lint",
        "✗ lint — failed, step Run lint",
        "  error: no-unused-vars",
        "run 8: 1 job(s) did not succeed: 1 failed",
        `proof for ${short}: ✗ red (1 run(s): Checks (run 8 of newer ${at.head.slice(0, 7)}))`,
      ].join("\n"),
    );
  });

  // J1: a cancelled run is never proven by another workflow's run, nor by a run of its own commit.
  test("proof keeps a cancelled run cancelled when only another workflow's run is green", async () => {
    const short = at.head.slice(0, 7);
    const docs = (status, conclusion) => ({ databaseId: 6, workflowName: "Docs", status, conclusion, url: "u6", headSha: at.head });
    const sameCommit = standIn("gh-proof-two-workflows", {
      "run list --commit": [[run5("in_progress", null), docs("completed", "success")]],
      "run view 5 --json databaseId": [run5("completed", "cancelled")],
      "run view 6 --json databaseId": [docs("completed", "success")],
      "run list --branch dev": [[docs("completed", "success"), run5("completed", "cancelled")]],
      "run view 5 --json jobs": [{ jobs: [{ databaseId: 51, name: "lint", status: "completed", conclusion: "cancelled", steps: [{ name: "Run", conclusion: "cancelled" }] }] }],
      "run view 6 --json jobs": [okJobs],
      "api repos/my-org/my-app/check-runs/51/annotations": [[]],
    });
    const one = await forgeCi(at.dir, { gh: sameCommit.file }, "proof", "dev", "--interval", "0", "--retry", "0");
    assert.equal(one.code, EXIT.cancelled);
    assert.doesNotMatch(one.out, /cancelled for a newer push/);
    assert.match(one.out, new RegExp(`^proof for ${short}: cancelled \\(2 run\\(s\\): Checks, Docs\\)$`, "m"));

    // A real newer push whose only finished run is its quick Docs one.
    const onParent = (status, conclusion) => ({ ...run5(status, conclusion), headSha: at.parent });
    const newerDocsOnly = standIn("gh-proof-newer-docs", {
      "run list --commit": [[onParent("in_progress", null)]],
      "run view 5 --json databaseId": [onParent("completed", "cancelled")],
      "run list --branch dev": [[docs("completed", "success"), onParent("completed", "cancelled")]],
      "run view 5 --json jobs": [okJobs],
    });
    const two = await forgeCi(at.dir, { gh: newerDocsOnly.file }, "proof", "HEAD~1", "--base", "dev", "--interval", "0", "--retry", "0");
    assert.equal(two.code, EXIT.cancelled);
    assert.doesNotMatch(two.out, /run 6/);
  });

  // K1: two workflow files may share a `name:`; only the same workflow's id takes over.
  test("proof never hands a cancelled run to another workflow file that shares its name", async () => {
    const ci = (id, workflowDatabaseId, sha, status, conclusion) => ({ databaseId: id, workflowName: "CI", workflowDatabaseId, status, conclusion, url: `u${id}`, headSha: sha });
    const gh = standIn("gh-proof-same-name", {
      "run list --commit": [[ci(5, 100, at.parent, "in_progress", null)]],
      "run view 5 --json databaseId": [ci(5, 100, at.parent, "completed", "cancelled")],
      "run list --branch dev": [[ci(9, 200, at.head, "completed", "success"), ci(5, 100, at.parent, "completed", "cancelled")]],
      "run view 5 --json jobs": [okJobs],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "proof", "HEAD~1", "--base", "dev", "--interval", "0", "--retry", "0");
    assert.equal(code, EXIT.cancelled);
    assert.doesNotMatch(out, /run 9/);
  });

  // N2: with no workflow id, nothing tells two workflow files apart, so nothing takes over.
  test("proof keeps a cancelled run cancelled when the forge gives no workflow id", async () => {
    const bare = (id, sha, status, conclusion) => ({ databaseId: id, workflowName: "CI", status, conclusion, url: `u${id}`, headSha: sha });
    const gh = standIn("gh-proof-no-id", {
      "run list --commit": [[bare(5, at.parent, "in_progress", null)]],
      "run view 5 --json databaseId": [bare(5, at.parent, "completed", "cancelled")],
      "run list --branch dev": [[bare(9, at.head, "completed", "success")]],
      "run view 5 --json jobs": [okJobs],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "proof", "HEAD~1", "--base", "dev", "--interval", "0", "--retry", "0");
    assert.equal(code, EXIT.cancelled);
    assert.doesNotMatch(out, /run 9/);
  });

  test("proof stood for by a newer commit names the workflows it covers and where they came from", async () => {
    const docs = { databaseId: 6, workflowName: "Docs", workflowDatabaseId: 300, status: "completed", conclusion: "success", url: "u6", headSha: at.head };
    const gh = standIn("gh-proof-stood-for", {
      [`run list --commit ${at.parent}`]: [[]],
      "run list --branch dev": [[docs]],
      [`run list --commit ${at.head}`]: [[docs]],
      "run view 6 --json databaseId": [docs],
      "run view 6 --json jobs": [okJobs],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "proof", "HEAD~1", "--base", "dev", "--interval", "0", "--retry", "0");
    assert.equal(code, EXIT.success);
    assert.match(out, new RegExp(`✓ green \\(1 run\\(s\\): Docs, ${at.head.slice(0, 7)}'s runs as listed when read\\)$`));
  });

  test("proof with no run for the commit says there is no CI proof, never green", async () => {
    const gh = standIn("gh-proof-none", { "run list --commit": [[]], "run list --branch dev": [[]] });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "proof", "dev", "--retry", "0");
    assert.equal(code, EXIT.none);
    assert.match(out, /^no CI run for \w{7} on github: no CI proof for this push/);
    assert.equal(gh.calls().split("\n").filter((line) => line.startsWith("run list --commit")).length, 4, "looks three more times");
  });

  // J9: --base reaches git fetch; a 0 interval would spin on the API; continue-on-error needs a word.
  test("proof refuses a --base git would read as an option, and floors the interval at a second", async () => {
    const refused = await forgeCi(at.dir, {}, "proof", "HEAD", "--base", "--upload-pack=x");
    assert.equal(refused.code, EXIT.usage);
    const odd = await forgeCi(at.dir, {}, "proof", "HEAD", "--base", "-x");
    assert.equal(odd.code, EXIT.usage);
    assert.match(odd.out, /--base -x is not a branch name/);
    assert.equal(pollInterval("0", 1), 1);
    assert.equal(pollInterval(undefined, 1), 15);
    assert.equal(pollInterval("30", 1), 30);
  });

  test("proof marks a GitHub job that failed in a green run (continue-on-error) as allowed to fail", async () => {
    const gh = standIn("gh-proof-continue", {
      "run list --commit": [[run5("completed", "success")]],
      "run view 5 --json databaseId": [run5("completed", "success")],
      "run view 5 --json jobs": [
        {
          jobs: [
            { databaseId: 51, name: "lint", status: "completed", conclusion: "success", steps: [{ name: "Run", conclusion: "success" }] },
            { databaseId: 52, name: "audit", status: "completed", conclusion: "failure", steps: [{ name: "Run audit", conclusion: "failure" }] },
          ],
        },
      ],
      "run view 5 --log-failed": ["audit\tRun audit\t1 high severity\n"],
      "api repos/my-org/my-app/check-runs/52/annotations": [[]],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "proof", "dev", "--interval", "0", "--retry", "0");
    assert.equal(code, EXIT.success);
    assert.match(out, /^  ⚠︎ audit — failed \(allowed to fail\), step Run audit$/m);
    assert.match(out, /✓ green \(1 run\(s\): Checks\); allowed to fail and failed: audit$/);
  });

  // V1, V2: kit.json ciProof names the line a job prints when its gate passed; a green job without it is not proof.
  describe("with kit.json ciProof", () => {
    let kitRepo;
    const green = (id, name) => ({ databaseId: id, name, status: "completed", conclusion: "success", steps: [{ name: "Run", conclusion: "success" }] });
    const runOk = () => ({ databaseId: 5, workflowName: "Checks", workflowDatabaseId: 100, status: "completed", conclusion: "success", url: "u5", headSha: kitRepo.head });
    const logLine = (job, text) => `${job}\tRun gate\t2026-12-21T12:00:00.0000000Z ${text}\n`;
    const proof = (ciProof, answers) => {
      writeFileSync(join(kitRepo.dir, "kit.json"), typeof ciProof === "string" ? ciProof : JSON.stringify({ project: "k", ciProof }));
      const gh = standIn(`gh-ciproof-${Object.keys(answers).length}-${Math.random().toString(36).slice(2, 8)}`, {
        "run list --commit": [[runOk()]],
        "run view 5 --json databaseId": [runOk()],
        ...answers,
      });
      return forgeCi(kitRepo.dir, { gh: gh.file }, "proof", "HEAD", "--interval", "0", "--retry", "0");
    };
    before(() => {
      kitRepo = repo("github-ciproof", "https://github.com/my-org/my-app.git", { project: "k" });
    });

    test("proves a green job by its passing line, quoting it, and checks every matrix leg of a name", async () => {
      const { code, out } = await proof(
        { gate: "^Quality gate passed", check: "Tests \\d+ passed" },
        {
          "run view 5 --json jobs": [{ jobs: [green(51, "gate"), green(52, "check (ubuntu-latest)"), green(53, "check (macos-latest)")] }],
          "run view 5 --log --job 51": [logLine("gate", "Quality gate passed (17 passed, 0 failed)")],
          "run view 5 --log --job 52": [logLine("check (ubuntu-latest)", "Tests 120 passed, 0 failed")],
          "run view 5 --log --job 53": [logLine("check (macos-latest)", "Tests 120 passed, 0 failed")],
        },
      );
      assert.equal(code, EXIT.success);
      assert.match(out, /^  ✓ proof: gate in gate — "Quality gate passed \(17 passed, 0 failed\)"$/m);
      assert.match(out, /^  ✓ proof: check in check \(macos-latest\) — "Tests 120 passed, 0 failed"$/m);
      assert.match(out, /✓ green \(1 run\(s\): Checks\)$/);
    });

    test("a green job without its passing line is not proof: exit 7, and a leg that lacks it is named", async () => {
      const { code, out } = await proof(
        { check: "Tests \\d+ passed" },
        {
          "run view 5 --json jobs": [{ jobs: [green(52, "check (ubuntu-latest)"), green(53, "check (windows-latest)")] }],
          "run view 5 --log --job 52": [logLine("check (ubuntu-latest)", "Tests 120 passed, 0 failed")],
          "run view 5 --log --job 53": [logLine("check (windows-latest)", "Quality gate skipped")],
        },
      );
      assert.equal(code, EXIT.gateMissing);
      assert.match(out, /^  ✗ proof: check in check \(windows-latest\) — green, but no line matches \/Tests \\d\+ passed\/$/m);
      assert.match(out, /green, but a gate line is missing/);
    });

    test("osProof lines say per OS where the proof comes from, and change neither the exit nor the verdict (F24)", async () => {
      const kit = JSON.stringify({ project: "k", ciProof: { check: "Tests \\d+ passed" }, osProof: { want: ["linux", "macos", "windows"], ci: ["linux", "windows"] } });
      const { code, out } = await proof(kit, {
        "run view 5 --json jobs": [{ jobs: [green(52, "check (ubuntu-latest)")] }],
        "run view 5 --log --job 52": [logLine("check (ubuntu-latest)", "Quality gate skipped")],
      });
      // The gate line is missing: exit 7, as without osProof; the runs themselves were green.
      assert.equal(code, EXIT.gateMissing);
      assert.match(out, /^OS proof \(kit\.json osProof, apart from the CI verdict\): hosted CI covers linux, windows/m);
      assert.match(out, /^  ✓ linux: hosted CI, the commit's run is green$/m);
      assert.match(out, /^  ✗ unproven on macos: hosted CI does not cover it/m);
      assert.match(out.trimEnd().split("\n").at(-1), /^proof for [0-9a-f]{7}: green, but a gate line is missing/);
    });

    test("a log that cannot be read, an invalid pattern, or a name no job has: could not check, exit 8", async () => {
      const unread = await proof({ gate: "passed" }, {
        "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }],
        "run view 5 --log --job 51": [{ fail: "HTTP 410: log expired" }],
      });
      assert.equal(unread.code, EXIT.gateUnchecked);
      assert.match(unread.out, /^  ⚠︎ proof: gate in gate — could not check: gh failed \(HTTP 410: log expired\)$/m);
      assert.match(unread.out, /could not check a gate line/);
      const bad = await proof({ gate: "(unclosed" }, { "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }] });
      assert.equal(bad.code, EXIT.gateUnchecked);
      assert.match(bad.out, /^  ⚠︎ proof: gate — could not check: invalid pattern \/\(unclosed\/: /m);
      const unknown = await proof({ deploy: "deployed" }, { "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }] });
      assert.equal(unknown.code, EXIT.gateUnchecked);
      assert.match(unknown.out, /^  ⚠︎ proof: deploy — could not check: no job named deploy in this proof's runs$/m);
    });

    // X1: every job a key names must show its line; a skipped or allowed-to-fail one in a green run did not run its gate.
    test("a named job skipped, or failed but allowed to fail, in a green run did not run its gate: exit 7, each leg named", async () => {
      const skipped = (id, name) => ({ databaseId: id, name, status: "completed", conclusion: "skipped", steps: [] });
      const failed = (id, name) => ({ databaseId: id, name, status: "completed", conclusion: "failure", steps: [{ name: "Run gate", conclusion: "failure" }] });
      const one = await proof({ gate: "passed" }, { "run view 5 --json jobs": [{ jobs: [skipped(51, "gate")] }] });
      assert.equal(one.code, EXIT.gateMissing);
      assert.match(one.out, /^  ✗ proof: gate in gate — did not run its gate: skipped$/m);
      const allowed = await proof({ gate: "passed" }, {
        "run view 5 --json jobs": [{ jobs: [failed(51, "gate")] }],
        "run view 5 --log-failed": ["gate\tRun gate\tgate failed\n"],
        "api repos/my-org/my-app/check-runs/51/annotations": [[]],
      });
      assert.equal(allowed.code, EXIT.gateMissing);
      assert.match(allowed.out, /^  ✗ proof: gate in gate — did not run its gate: failed, allowed to fail$/m);
      const leg = await proof({ check: "Tests \\d+ passed" }, {
        "run view 5 --json jobs": [{ jobs: [green(52, "check (a)"), skipped(53, "check (b)")] }],
        "run view 5 --log --job 52": [logLine("check (a)", "Tests 3 passed")],
      });
      assert.equal(leg.code, EXIT.gateMissing);
      assert.match(leg.out, /^  ✓ proof: check in check \(a\)/m);
      assert.match(leg.out, /^  ✗ proof: check in check \(b\) — did not run its gate: skipped$/m);
    });

    // X2, X3: a check that cannot read its own settings is no pass.
    test("a kit.json that does not parse, or a ciProof entry that is not a pattern, could not check: exit 8, named", async () => {
      const broken = await proof('{ "project": "k", "ciProof": { "gate": "never printed" }, }', { "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }] });
      assert.equal(broken.code, EXIT.gateUnchecked);
      assert.match(broken.out, /could not check: kit\.json does not parse \(/);
      // Z6: the verdict says what failed, for a project with or without a ciProof.
      assert.match(broken.out, /proof for \w{7}: could not read kit\.json \(/);
      // Z4a, Z4b: a pattern that matches an empty line, and an empty job name, prove nothing.
      const emptyMatch = await proof({ gate: "x*" }, { "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }] });
      assert.equal(emptyMatch.code, EXIT.gateUnchecked);
      assert.match(emptyMatch.out, /^  ⚠︎ proof: gate — could not check: the pattern \/x\*\/ matches an empty line$/m);
      const emptyKey = await proof({ "": "passed" }, { "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }] });
      assert.equal(emptyKey.code, EXIT.gateUnchecked);
      assert.match(emptyKey.out, /^  ⚠︎ proof: "" — could not check: an empty job name$/m);
      for (const value of [["x"], 7, ""]) {
        const bad = await proof({ gate: value }, { "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }] });
        assert.equal(bad.code, EXIT.gateUnchecked, JSON.stringify(value));
        assert.match(bad.out, /^  ⚠︎ proof: gate — could not check: its pattern is not a non-empty string$/m);
      }
      const notObject = await proof(["gate"], { "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }] });
      assert.equal(notObject.code, EXIT.gateUnchecked);
      assert.match(notObject.out, /could not check: kit\.json ciProof is not an object of job names and patterns/);
    });

    // X4, X5, X6, X7: the log as gh really prints it.
    test("reads gh's log as printed: caret colours and a BOM stripped, the command echo excluded, short lines kept", async () => {
      const bomLine = (job, text) => `${job}\tRun gate\t\ufeff2026-12-21T12:20:56.1072499Z ${text}\n`;
      const caret = await proof({ gate: "^Quality gate passed$" }, {
        "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }],
        "run view 5 --log --job 51": [logLine("gate", "^[[36;1mQuality gate passed^[[0m")],
      });
      assert.equal(caret.code, EXIT.success);
      assert.match(caret.out, /^  ✓ proof: gate in gate — "Quality gate passed"$/m);
      const bom = await proof({ gate: "^Quality gate passed" }, {
        "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }],
        "run view 5 --log --job 51": [bomLine("gate", "Quality gate passed (3)")],
      });
      assert.equal(bom.code, EXIT.success);
      assert.match(bom.out, /— "Quality gate passed \(3\)"$/m);
      // The step's own command holds the text; only its output may prove it (X6), as GitHub logs a Run step.
      const echo = [
        bomLine("gate", '##[group]Run ./gate.sh && echo "Quality gate passed"'),
        logLine("gate", '^[[36;1m./gate.sh && echo "Quality gate passed"^[[0m'),
        logLine("gate", "shell: /usr/bin/bash --noprofile --norc -e -o pipefail {0}"),
        logLine("gate", "##[endgroup]"),
        logLine("gate", "gate: 2 issues"),
        logLine("gate", "##[error]Process completed with exit code 1."),
      ].join("");
      const echoed = await proof({ gate: "Quality gate passed" }, {
        "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }],
        "run view 5 --log --job 51": [echo],
      });
      assert.equal(echoed.code, EXIT.gateMissing);
      const short = await proof({ gate: "^plain line$" }, {
        "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }],
        "run view 5 --log --job 51": ["plain line\n"],
      });
      assert.equal(short.code, EXIT.success);
      const empty = await proof({ gate: "passed" }, {
        "run view 5 --json jobs": [{ jobs: [green(51, "gate")] }],
        "run view 5 --log --job 51": [""],
      });
      assert.equal(empty.code, EXIT.gateUnchecked);
      assert.match(empty.out, /could not check: the log is empty/);
    });
  });

  test("a usage error exits 64 and names the help", async () => {
    const { code, out } = await forgeCi(at.dir, {}, "wait");
    assert.equal(code, EXIT.usage);
    assert.match(out, /forge-ci --help lists the commands$/);
  });
});
