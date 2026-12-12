import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { EXIT, main, parseArgs } from "../plugins/session/scripts/forge-ci.mjs";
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
async function forgeCi(cwd, env, ...argv) {
  const saved = { gh: process.env.FORGE_CI_GH, glab: process.env.FORGE_CI_GLAB, proto: process.env.PROTO_HOME };
  process.env.FORGE_CI_GH = env.gh ?? join(root, "no-such-gh");
  process.env.FORGE_CI_GLAB = env.glab ?? join(root, "no-such-glab");
  process.env.PROTO_HOME = env.proto ?? join(root, "no-such-proto");
  const lines = [];
  try {
    const code = await main(argv, { cwd, out: (line) => lines.push(line) });
    return { code, out: lines.join("\n") };
  } finally {
    for (const [key, name] of [["gh", "FORGE_CI_GH"], ["glab", "FORGE_CI_GLAB"], ["proto", "PROTO_HOME"]]) {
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

  test("failed names each failed job's stage and the end of its log", async () => {
    const glab = standIn("glab-failed", {
      "ci get --pipeline-id 7 --with-job-details --status failed": [
        { id: 7, jobs: [{ id: 70, name: "lint", stage: "test", status: "failed" }, { id: 71, name: "unit", stage: "test", status: "success" }] },
      ],
      "ci trace 70": ["one\ntwo\nerror: max-lines\n"],
    });
    const { code, out } = await forgeCi(at.dir, { glab: glab.file }, "failed", "7", "--lines", "2");
    assert.equal(code, 0);
    assert.equal(out, "✗ lint — stage test\n  two\n  error: max-lines");
    assert.match(glab.calls(), new RegExp(`^ci trace 70 ${WHERE}$`, "m"));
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
    assert.match(gh.calls(), new RegExp(`^run list --commit ${at.head} --limit 20 --json databaseId,workflowName,status,conclusion,url,headSha$`, "m"));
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
            { name: "lint", status: "completed", conclusion: "failure", steps: [{ name: "Run lint", conclusion: "failure" }] },
            { name: "test", status: "completed", conclusion: "success", steps: [] },
          ],
        },
      ],
      "run view 5 --log-failed": ["lint\tRun lint\tline 1\nlint\tRun lint\terror: no-unused-vars\n"],
    });
    const { code, out } = await forgeCi(at.dir, { gh: gh.file }, "failed", "5");
    assert.equal(code, 0);
    assert.equal(out, "✗ lint — step Run lint\n  line 1\n  error: no-unused-vars");
  });

  test("a usage error exits 64 and names the help", async () => {
    const { code, out } = await forgeCi(at.dir, {}, "wait");
    assert.equal(code, EXIT.usage);
    assert.match(out, /forge-ci --help lists the commands$/);
  });
});
