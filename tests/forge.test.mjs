import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  changeLabel,
  changeState,
  closeIssueCommand,
  closingPattern,
  failureReason,
  forgeOf,
  issueFacts,
  mergedChanges,
  orGitHub,
  parseRemote,
} from "../shared/forge.mjs";

const GITHUB = forgeOf("https://github.com/my-org/my-app.git");
const GITLAB = forgeOf("git@git.example.com:my-group/sub/my-app.git", "gitlab");
const dir = mkdtempSync(join(tmpdir(), "forge-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * A `.mjs` stand-in for `gh` or `glab` that logs its arguments and prints `answer`; a node script,
 * since Windows cannot spawn a shebang one.
 */
function standIn(name, answer, status = 0) {
  const file = join(dir, `${name}.mjs`);
  writeFileSync(
    file,
    [
      'import { appendFileSync } from "node:fs";',
      `appendFileSync(${JSON.stringify(join(dir, `${name}-calls`))}, process.argv.slice(2).join(" ") + "\\n");`,
      status === 0 ? `console.log(${JSON.stringify(JSON.stringify(answer))});` : `console.error("HTTP 403"); process.exit(${status});`,
      "",
    ].join("\n"),
  );
  return file;
}
const calls = (name) => readFileSync(join(dir, `${name}-calls`), "utf8");

test("parseRemote reads HTTPS, SSH and scp-like remotes, and refuses a local path", () => {
  assert.deepEqual(parseRemote("https://token@GitHub.com/o/r.git/"), { host: "github.com", path: "o/r" });
  assert.deepEqual(parseRemote("ssh://git@git.example.com:2222/g/sub/p.git"), { host: "git.example.com", path: "g/sub/p" });
  assert.deepEqual(parseRemote("git@git.example.com:g/p"), { host: "git.example.com", path: "g/p" });
  assert.equal(parseRemote("/tmp/origin.git"), null);
  assert.equal(parseRemote("C:/repos/origin.git"), null);
  assert.equal(parseRemote(null), null);
});

test("forgeOf tells github.com and gitlab.com by host, any other host by kit.json forge only", () => {
  assert.deepEqual(GITHUB, { kind: "github", host: "github.com", repo: "my-org/my-app", cli: "gh" });
  assert.deepEqual(forgeOf("https://gitlab.com/g/sub/p.git"), { kind: "gitlab", host: "gitlab.com", repo: "g/sub/p", cli: "glab" });
  assert.deepEqual(GITLAB, { kind: "gitlab", host: "git.example.com", repo: "my-group/sub/my-app", cli: "glab" });
  assert.equal(forgeOf("https://git.example.com/g/p.git").kind, null);
  assert.equal(forgeOf("https://git.example.com/g/p.git", "bitbucket").kind, null);
  assert.equal(forgeOf("https://ghe.example.com/o/r.git", "github").repo, "o/r");
  // The host wins over a wrong declaration.
  assert.equal(forgeOf("https://github.com/o/r.git", "gitlab").kind, "github");
});

test("orGitHub keeps a known forge and falls back to gh for an unknown one", () => {
  assert.equal(orGitHub(GITLAB), GITLAB);
  assert.deepEqual(orGitHub(forgeOf("/tmp/origin.git")), { kind: "github", host: "github.com", repo: null, cli: "gh" });
});

test("changeLabel and closingPattern follow the forge", () => {
  assert.equal(changeLabel("github", 7), "PR #7");
  assert.equal(changeLabel("gitlab", 7, "g/p"), "MR g/p!7");
  assert.equal(closingPattern("github").test("Fixes "), true);
  assert.equal(closingPattern("github").test("Implements "), false);
  assert.equal(closingPattern("gitlab").test("Implements: "), true);
  assert.equal(closingPattern("gitlab").test("resolving "), true);
});

test("failureReason keeps glab's cause, below its bare ERROR line, on one line", () => {
  const stderr = "   ERROR  \n          \n  GET https://git.example.com/api/v4/projects/g%2Fp/pipelines: 403 {error:\n  insufficient_granular_scope}, [Pipeline: Read].}.\n";
  assert.equal(failureReason(stderr), "GET https://git.example.com/api/v4/projects/g%2Fp/pipelines: 403 {error: insufficient_granular_scope}, [Pipeline: Read].}.");
  assert.equal(failureReason("x".repeat(400)).length, 300);
  assert.equal(failureReason(""), "");
});

test("closeIssueCommand strips shell quoting and notes first on GitLab", () => {
  assert.equal(closeIssueCommand(GITHUB, "o/r", 5, 'say "$HOME" `x`'), 'gh issue close 5 --repo o/r --comment "say HOME x"');
  assert.equal(
    closeIssueCommand(GITLAB, "g/p", 5, "done"),
    'glab issue note 5 -R https://git.example.com/g/p --message "done"; glab issue close 5 -R https://git.example.com/g/p',
  );
});

test("mergedChanges maps both CLIs' lists to one shape", () => {
  const gh = standIn("gh-list", [{ number: 7, baseRefName: "dev", headRefOid: "abc" }]);
  assert.deepEqual(mergedChanges(GITHUB, "claude/x", { override: gh }), {
    changes: [{ number: 7, base: "dev", headSha: "abc" }],
    error: null,
  });
  assert.match(calls("gh-list"), /^pr list --head claude\/x --state merged --json number,baseRefName,headRefOid --limit 20$/m);
  const glab = standIn("glab-list", [{ iid: 9, target_branch: "dev", sha: "def" }]);
  assert.deepEqual(mergedChanges(GITLAB, "claude/x", { override: glab }), {
    changes: [{ number: 9, base: "dev", headSha: "def" }],
    error: null,
  });
  assert.match(
    calls("glab-list"),
    /^mr list --source-branch claude\/x --merged --output json --per-page 20 -R https:\/\/git\.example\.com\/my-group\/sub\/my-app$/m,
  );
});

test("issueFacts reads GitLab's opened as open, and reports a refusal with its first line", () => {
  const glab = standIn("glab-issue", { state: "opened", title: "Bug" });
  assert.deepEqual(issueFacts(GITLAB, "g/p", 3, { override: glab }), { state: "open", title: "Bug", pull: false, error: null });
  const denied = standIn("glab-denied", null, 1);
  assert.deepEqual(issueFacts(GITLAB, "g/p", 3, { override: denied }), { state: null, error: "glab failed (HTTP 403)" });
  assert.deepEqual(issueFacts(GITLAB, "g/p", 3, { override: join(dir, "no-such-glab") }), { state: null, error: "glab not found" });
});

test("changeState maps GitLab's states, says UNKNOWN on a failure and null when the CLI is missing", () => {
  const glab = standIn("glab-mr", { state: "merged", merged_at: "2026-11-07T09:00:00Z" });
  assert.deepEqual(changeState(GITLAB, { repo: null, n: 4 }, { override: glab }), { state: "MERGED", mergedAt: "2026-11-07T09:00:00Z" });
  const gh = standIn("gh-pr", { state: "OPEN", mergedAt: null });
  assert.deepEqual(changeState(GITHUB, { repo: "o/r", n: 4 }, { override: gh }), { state: "OPEN", mergedAt: null });
  assert.match(calls("gh-pr"), /^pr view 4 --json state,mergedAt --repo o\/r$/m);
  assert.deepEqual(changeState(GITLAB, { repo: null, n: 4 }, { override: standIn("glab-403", null, 1) }), {
    state: "UNKNOWN",
    mergedAt: null,
  });
  assert.equal(changeState(GITLAB, { repo: null, n: 4 }, { override: join(dir, "no-such-glab") }), null);
});
