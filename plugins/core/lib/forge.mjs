// GENERATED from shared/forge.mjs by scripts/vendor-shared.mjs. Edit shared/forge.mjs and run `npm run vendor`.
// The forge a checkout's origin lives on, GitHub or GitLab, and the few CLI calls the kit makes
// there: a branch's merged change (pull or merge request), an issue's state, a change's state, and
// the command that closes an issue. GitHub goes through `gh`, GitLab through `glab`; the answers come
// back in one shape, so a caller never branches on the forge. Node built-ins only; never throws.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** @typedef {"github" | "gitlab"} ForgeKind */
/**
 * @typedef {{ kind: ForgeKind | null, host: string | null, repo: string | null, cli: string | null }} Forge
 * `repo`: `owner/repo` on GitHub, `group/…/project` on GitLab. `cli`: `gh` or `glab`; null when
 * the forge is unknown.
 */

/** The forges `kit.json` `forge` may name. */
export const FORGE_KINDS = /** @type {const} */ (["github", "gitlab"]);

const CLI = { github: "gh", gitlab: "glab" };
const KNOWN_HOSTS = { "github.com": "github", "gitlab.com": "gitlab" };

/**
 * Host and repository path of a git remote URL: HTTPS (`https://[user@]host[:port]/path`), SSH
 * (`ssh://git@host[:port]/path`) or scp-like (`git@host:path`). Pure.
 * @param {string | null | undefined} url
 * @returns {{ host: string, path: string } | null}
 */
export function parseRemote(url) {
  if (typeof url !== "string") return null;
  const text = url.trim();
  const full = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/.exec(text);
  const scp = full ? null : /^(?:[^@/]+@)?([^/:]+):(?!\/)(.+)$/.exec(text);
  const m = full ?? scp;
  if (!m) return null;
  const path = m[2].replace(/\/+$/, "").replace(/\.git$/, "");
  if (!/^[\w.-]+(?:\/[\w.-]+)+$/.test(path)) return null;
  return { host: m[1].toLowerCase(), path };
}

/**
 * The forge of a remote URL. github.com and gitlab.com are told by their host; any other host
 * (GitHub Enterprise, a self-hosted GitLab) only by `declared`, the project's `kit.json` `forge`.
 * A GitHub repo is the first two path parts; a GitLab one keeps every group. Pure.
 * @param {string | null | undefined} url @param {unknown} [declared]
 * @returns {Forge}
 */
export function forgeOf(url, declared = null) {
  const remote = parseRemote(url);
  const named = typeof declared === "string" && FORGE_KINDS.includes(/** @type {any} */ (declared)) ? declared : null;
  const kind = /** @type {ForgeKind | null} */ (remote ? (KNOWN_HOSTS[remote.host] ?? named) : null);
  if (!remote || !kind) return { kind: null, host: remote?.host ?? null, repo: null, cli: null };
  const repo = kind === "github" ? remote.path.split("/").slice(0, 2).join("/") : remote.path;
  if (kind === "github" && !repo.includes("/")) return { kind: null, host: remote.host, repo: null, cli: null };
  return { kind, host: remote.host, repo, cli: CLI[kind] };
}

/**
 * `forge`, or GitHub when its kind is unknown (a local-path origin, an unnamed self-hosted host):
 * the kit asked `gh` before it knew another forge, and a wrong guess only fails with `gh`'s reason.
 * Pure. @param {Forge} forge @returns {Forge}
 */
export function orGitHub(forge) {
  return forge.kind ? forge : { kind: "github", host: forge.host ?? "github.com", repo: null, cli: "gh" };
}

/** What a forge calls a change, for messages: `PR #12` or `MR !12`. Pure. @param {ForgeKind | null} kind */
export function changeLabel(kind, n, repo = null) {
  return kind === "gitlab" ? `MR ${repo ?? ""}!${n}` : `PR ${repo ?? ""}#${n}`;
}

/** `-R` for glab: the full URL, so a self-hosted host never falls back to glab's default host. */
const glabRepo = (forge, repo = forge.repo) => ["-R", `https://${forge.host}/${repo}`];

/**
 * Version-manager shims: a script on PATH that stands for a tool and resolves its version from the
 * folder it runs in, so it fails where nothing there declares the tool. Each entry: the manager,
 * the error that tells its shim failed to resolve, the file that declares a tool, and the binary
 * the manager installed for the whole machine, which runs the same from any folder.
 * @type {Array<{ manager: string, fails: RegExp, declares: string, binary: (cli: string, env?: NodeJS.ProcessEnv) => string }>}
 */
export const SHIMS = [
  {
    manager: "proto",
    fails: /\bproto::tool::\w+/,
    declares: ".prototools",
    binary: (cli, env = process.env) => join(env.PROTO_HOME || join(homedir(), ".proto"), "bin", process.platform === "win32" ? `${cli}.exe` : cli),
  },
];

/** The shim whose resolve error `stderr` holds, or null. Pure. @param {string | null | undefined} stderr */
export function shimOf(stderr) {
  return SHIMS.find((shim) => shim.fails.test(stderr ?? "")) ?? null;
}

/**
 * Why a shim stopped the CLI, and the fix. `binVar` names the variable that points the caller at
 * the binary, when it has one. Pure. @param {(typeof SHIMS)[number]} shim @param {string} name
 * @param {string} stderr @param {string} binary @param {string | null} binVar
 */
export function shimMessage(shim, name, stderr, binary, binVar) {
  const code = shim.fails.exec(stderr)?.[0] ?? "";
  const point = binVar ? `set ${binVar} to the ${name} binary` : `put the ${name} binary ahead of ${shim.manager}'s shims on PATH`;
  return `${name} on PATH is ${shim.manager}'s shim and cannot resolve ${name} in this folder (${code}), and ${binary} does not exist: declare ${name} in a ${shim.declares} here, or ${point}`;
}

/**
 * How much a CLI may print: a failed run's log (`gh run view --log-failed`) ran to some 17,000 lines
 * and past spawnSync's 1 MiB default, which ended the read with ENOBUFS and no log at all (U3). A
 * caller keeps only the tail it needs; past this, the error still says so.
 */
const CLI_MAX_BUFFER = 256 * 1024 * 1024;

/** @param {string} cli @param {string[]} args @param {string | undefined} cwd @param {number} timeout */
function spawnCli(cli, args, cwd, timeout) {
  const [command, argv] = /\.m?js$/.test(cli) ? [process.execPath, [cli, ...args]] : [cli, args];
  return spawnSync(command, argv, { cwd, encoding: "utf8", timeout, maxBuffer: CLI_MAX_BUFFER });
}

/**
 * Run the forge's CLI. `override` replaces the command (tests): a `.mjs` stand-in runs under node,
 * since Windows cannot spawn a shebang script. A version-manager shim that cannot resolve the CLI
 * in `cwd` (SHIMS) gets one retry through the manager's machine-wide binary; without one, the
 * error names the shim and the fix, `binVar` included when the caller reads one.
 * @param {Forge} forge @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, override?: string | null, binVar?: string | null }} [options]
 * @returns {{ ok: true, stdout: string } | { ok: false, missing: boolean, error: string }}
 */
export function runForge(forge, args, { cwd, timeout = 15000, override = null, binVar = null } = {}) {
  const cli = override || forge.cli;
  if (!cli) return { ok: false, missing: true, error: "no GitHub or GitLab remote" };
  const name = forge.cli ?? cli;
  let result = spawnCli(cli, args, cwd, timeout);
  const shim = result.error || result.status === 0 ? null : shimOf(result.stderr);
  if (shim) {
    const binary = shim.binary(name);
    if (!existsSync(binary)) return { ok: false, missing: false, error: shimMessage(shim, name, result.stderr, binary, binVar) };
    result = spawnCli(binary, args, cwd, timeout);
  }
  if (result.error) {
    const missing = /** @type {NodeJS.ErrnoException} */ (result.error).code === "ENOENT";
    return { ok: false, missing, error: missing ? `${name} not found` : `${name} failed (${result.error.message})` };
  }
  if (result.status !== 0) return { ok: false, missing: false, error: `${name} failed (${failureReason(result.stderr) || `exit ${result.status}`})` };
  return { ok: true, stdout: result.stdout ?? "" };
}

/**
 * A CLI's failure as one line: its stderr with the lines joined, a bare `ERROR` heading (glab
 * prints one above the cause) dropped, cut at 300 characters. Pure. @param {string | null | undefined} stderr
 */
export function failureReason(stderr) {
  const text = (stderr ?? "").replace(/^\s*ERROR\s*$/m, "").replace(/\s+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

/** @param {string} text */
function parseJson(text) {
  try {
    return JSON.parse(text || "null");
  } catch {
    return undefined;
  }
}

/**
 * The merged changes whose source branch is `branch`: `{ number, base, headSha }` each, or an error.
 * @param {Forge} forge @param {string} branch @param {Parameters<typeof runForge>[2]} [options]
 * @returns {{ changes: { number: number, base: string, headSha: string | null }[], error: string | null }}
 */
export function mergedChanges(forge, branch, options) {
  const args =
    forge.kind === "gitlab"
      ? ["mr", "list", "--source-branch", branch, "--merged", "--output", "json", "--per-page", "20", ...glabRepo(forge)]
      : ["pr", "list", "--head", branch, "--state", "merged", "--json", "number,baseRefName,headRefOid", "--limit", "20"];
  const run = runForge(forge, args, options);
  if (!run.ok) return { changes: [], error: run.error };
  const list = parseJson(run.stdout);
  if (!Array.isArray(list)) return { changes: [], error: `${forge.cli} answered something other than a JSON list` };
  const changes = list.map((c) =>
    forge.kind === "gitlab"
      ? { number: c.iid, base: c.target_branch, headSha: c.sha ?? null }
      : { number: c.number, base: c.baseRefName, headSha: c.headRefOid ?? null },
  );
  return { changes, error: null };
}

/**
 * An issue's state (`open` or `closed`), title, and whether the number is a pull request (GitHub
 * numbers both alike; GitLab's issues and merge requests are numbered apart).
 * @param {Forge} forge @param {string} repo @param {number} number @param {Parameters<typeof runForge>[2]} [options]
 * @returns {{ state: string | null, title?: string | null, pull?: boolean, error: string | null }}
 */
export function issueFacts(forge, repo, number, options) {
  const args =
    forge.kind === "gitlab"
      ? ["issue", "view", String(number), "--output", "json", ...glabRepo(forge, repo)]
      : ["api", `repos/${repo}/issues/${number}`, "--jq", "{state, title, pull: (.pull_request != null)}"];
  const run = runForge(forge, args, { timeout: 10000, ...options });
  if (!run.ok) return { state: null, error: run.error };
  const answer = parseJson(run.stdout);
  if (!answer || typeof answer !== "object") return { state: null, error: `${forge.cli} answered something other than JSON` };
  const state = answer.state === "opened" ? "open" : (answer.state ?? null);
  return { state, title: answer.title ?? null, pull: Boolean(answer.pull), error: null };
}

/**
 * A change's state, `MERGED`, `OPEN`, `CLOSED` or `UNKNOWN`, and when it merged; null when the CLI
 * is missing, so a caller stops asking.
 * @param {Forge} forge @param {{ repo: string | null, n: number }} ref @param {Parameters<typeof runForge>[2]} [options]
 * @returns {{ state: string, mergedAt: string | null } | null}
 */
export function changeState(forge, ref, options) {
  const args =
    forge.kind === "gitlab"
      ? ["mr", "view", String(ref.n), "--output", "json", ...glabRepo(forge, ref.repo ?? forge.repo)]
      : ["pr", "view", String(ref.n), "--json", "state,mergedAt", ...(ref.repo ? ["--repo", ref.repo] : [])];
  const run = runForge(forge, args, options);
  if (!run.ok) return run.missing ? null : { state: "UNKNOWN", mergedAt: null };
  const answer = parseJson(run.stdout);
  if (!answer || typeof answer !== "object") return { state: "UNKNOWN", mergedAt: null };
  if (forge.kind === "gitlab") {
    const state = { merged: "MERGED", opened: "OPEN", closed: "CLOSED", locked: "CLOSED" }[answer.state] ?? "UNKNOWN";
    return { state, mergedAt: answer.merged_at ?? null };
  }
  return { state: String(answer.state ?? "UNKNOWN"), mergedAt: answer.mergedAt ?? null };
}

/**
 * The command line that closes issue `number` with a comment. glab's `issue close` takes no comment,
 * so GitLab gets a note first. The comment is stripped of characters a shell reads inside double
 * quotes (bash, zsh and PowerShell alike); `;` joins the two steps in all three. Pure.
 * @param {Forge} forge @param {string} repo @param {number} number @param {string} comment
 */
export function closeIssueCommand(forge, repo, number, comment) {
  const text = comment.replace(/["`$\\]/g, "");
  if (forge.kind === "gitlab") {
    const where = glabRepo(forge, repo).join(" ");
    return `glab issue note ${number} ${where} --message "${text}"; glab issue close ${number} ${where}`;
  }
  return `gh issue close ${number} --repo ${repo} --comment "${text}"`;
}

/**
 * @typedef {"running" | "success" | "failed" | "cancelled" | "skipped" | "manual"} RunState
 * @typedef {{ id: number, name: string, workflow: string | null, state: RunState, sha: string | null, url: string | null }} Run
 * A CI run: a GitHub Actions workflow run, or a GitLab pipeline.
 */

/** One state for a GitHub run's status and conclusion. Pure. */
export function githubRunState(status, conclusion) {
  if (status !== "completed") return "running";
  if (conclusion === "success" || conclusion === "neutral") return "success";
  if (conclusion === "cancelled") return "cancelled";
  if (conclusion === "skipped") return "skipped";
  if (conclusion === "action_required") return "manual";
  return "failed";
}

/** One state for a GitLab pipeline or job status. Pure. */
export function gitlabRunState(status) {
  if (status === "success") return "success";
  if (status === "failed") return "failed";
  if (status === "canceled" || status === "canceling" || status === "cancelled") return "cancelled";
  if (status === "skipped") return "skipped";
  if (status === "manual") return "manual";
  return "running";
}

const GITHUB_RUN_FIELDS = "databaseId,workflowName,workflowDatabaseId,status,conclusion,url,headSha";

/** @returns {Run} */
function toRun(forge, r) {
  // `workflow`: what a later run must share to take this one's place. On GitHub, the workflow's own
  // id: two workflow files may carry the same `name:` (K1). A GitLab project has one pipeline
  // definition, so every pipeline of a branch shares it and none needs telling apart.
  return forge.kind === "gitlab"
    ? { id: r.id, name: r.name || `pipeline ${r.id}`, workflow: "pipeline", state: gitlabRunState(r.status), sha: r.sha ?? null, url: r.web_url ?? null }
    : {
        id: r.databaseId,
        name: r.workflowName ?? "",
        // No id, no workflow: a name alone cannot tell two workflow files apart, so such a run takes
        // no successor (N2).
        workflow: r.workflowDatabaseId == null ? null : String(r.workflowDatabaseId),
        state: githubRunState(r.status, r.conclusion),
        sha: r.headSha ?? null,
        url: r.url ?? null,
      };
}

/**
 * The CI runs of one commit (`sha`), or the newest `limit` of a branch (`ref`), newest first.
 * @param {Forge} forge @param {{ sha?: string, ref?: string, limit?: number }} which
 * @param {Parameters<typeof runForge>[2]} [options]
 * @returns {{ runs: Run[], error: string | null }}
 */
export function listRuns(forge, { sha, ref, limit = 20 }, options) {
  const args =
    forge.kind === "gitlab"
      ? ["ci", "list", ...(sha ? ["--sha", sha] : ["--ref", String(ref)]), "--per-page", String(limit), "--output", "json", ...glabRepo(forge)]
      : ["run", "list", ...(sha ? ["--commit", sha] : ["--branch", String(ref)]), "--limit", String(limit), "--json", GITHUB_RUN_FIELDS];
  const run = runForge(forge, args, options);
  if (!run.ok) return { runs: [], error: run.error };
  const list = parseJson(run.stdout);
  if (!Array.isArray(list)) return { runs: [], error: `${forge.cli} answered something other than a JSON list` };
  return { runs: list.map((r) => toRun(forge, r)), error: null };
}

/**
 * One CI run by id.
 * @param {Forge} forge @param {number | string} id @param {Parameters<typeof runForge>[2]} [options]
 * @returns {{ run: Run | null, error: string | null }}
 */
export function runState(forge, id, options) {
  const args =
    forge.kind === "gitlab"
      ? ["ci", "get", "--pipeline-id", String(id), "--output", "json", ...glabRepo(forge)]
      : ["run", "view", String(id), "--json", GITHUB_RUN_FIELDS];
  const run = runForge(forge, args, options);
  if (!run.ok) return { run: null, error: run.error };
  const answer = parseJson(run.stdout);
  if (!answer || typeof answer !== "object") return { run: null, error: `${forge.cli} answered something other than JSON` };
  return { run: toRun(forge, answer), error: null };
}

/**
 * @typedef {{
 *   id: number | null, name: string, state: RunState, where: string, started: boolean,
 *   allowFailure: boolean, reason: string | null,
 * }} Job
 * One job of a run. `where`: GitHub's failed steps or GitLab's stage. `started`: a runner took it
 * (GitHub lists steps, GitLab gives a start time); a job no runner picked up has neither.
 * `allowFailure`: GitLab's `allow_failure`, so its failure leaves the pipeline green. `reason`:
 * GitLab's `failure_reason` in words; GitHub's comes from the job's annotations (`jobDetails`).
 */

/** @returns {Job} */
function toJob(forge, job) {
  if (forge.kind === "gitlab") {
    return {
      id: job.id ?? null,
      name: job.name ?? "",
      state: gitlabRunState(job.status),
      where: `stage ${job.stage ?? "?"}`,
      started: Boolean(job.started_at),
      allowFailure: Boolean(job.allow_failure),
      reason: job.failure_reason ? String(job.failure_reason).replace(/_/g, " ") : null,
    };
  }
  const steps = Array.isArray(job.steps) ? job.steps : [];
  const failedSteps = steps.filter((s) => s.conclusion === "failure").map((s) => s.name);
  return {
    id: job.databaseId ?? null,
    name: job.name ?? "",
    state: githubRunState(job.status, job.conclusion),
    where: failedSteps.length ? `step ${failedSteps.join(", ")}` : "",
    started: steps.length > 0,
    allowFailure: false,
    reason: null,
  };
}

/**
 * Every job of a run, in the forge's order.
 * @param {Forge} forge @param {number | string} id @param {Parameters<typeof runForge>[2]} [options]
 * @returns {{ jobs: Job[], error: string | null }}
 */
export function runJobs(forge, id, options) {
  const args =
    forge.kind === "gitlab"
      ? ["ci", "get", "--pipeline-id", String(id), "--with-job-details", "--output", "json", ...glabRepo(forge)]
      : ["run", "view", String(id), "--json", "jobs"];
  const run = runForge(forge, args, options);
  if (!run.ok) return { jobs: [], error: run.error };
  const list = parseJson(run.stdout)?.jobs;
  return { jobs: (Array.isArray(list) ? list : []).map((job) => toJob(forge, job)), error: null };
}

/**
 * Whether a job did not succeed: failed, cancelled, never picked up. Skipped and manual jobs did
 * not run by design, and a job still `running` in a finished run never started. Pure. @param {Job} job
 */
export function notSucceeded(job) {
  return job.state !== "success" && job.state !== "skipped" && job.state !== "manual";
}

/**
 * The jobs that did not succeed, each with its reason and the last `lines` lines of its log. A job
 * no runner took has no log; its reason is the forge's own word: GitHub's failure annotation (one
 * `check-runs/<id>/annotations` call per job, the job id being its check run's), GitLab's
 * `failure_reason`. @param {Forge} forge @param {number | string} id @param {Job[]} jobs
 * @param {{ lines?: number } & Parameters<typeof runForge>[2]} [options]
 * @returns {(Job & { log: string[] })[]}
 */
export function jobDetails(forge, id, jobs, { lines = 40, ...options } = {}) {
  const tail = (text) => text.replace(/\s+$/, "").split("\n").slice(-lines);
  const failing = jobs.filter(notSucceeded);
  if (forge.kind === "gitlab") {
    return failing.map((job) => {
      if (!job.started || job.id === null) return { ...job, log: [] };
      const trace = runForge(forge, ["ci", "trace", String(job.id), ...glabRepo(forge)], options);
      return { ...job, log: trace.ok ? tail(trace.stdout) : [`(no log: ${trace.error})`] };
    });
  }
  // `--log-failed` prints `<job>\t<step>\t<line>` for every failed step of the run.
  const anyLog = failing.some((job) => job.started && job.state === "failed");
  const logs = anyLog ? runForge(forge, ["run", "view", String(id), "--log-failed"], options) : null;
  const byJob = new Map();
  for (const line of logs?.ok ? logs.stdout.split("\n") : []) {
    const [job, , ...rest] = line.split("\t");
    if (!job || !rest.length) continue;
    byJob.set(job, [...(byJob.get(job) ?? []), rest.join("\t")]);
  }
  return failing.map((job) => {
    const reason = job.id === null ? null : annotationOf(forge, job.id, options);
    if (!job.started || job.state !== "failed") return { ...job, reason, log: [] };
    const log = byJob.get(job.name) ?? [logs?.ok ? "(no failed-step log)" : `(no log: ${logs?.error})`];
    return { ...job, reason, log: log.slice(-lines) };
  });
}

/**
 * A GitHub job's annotation as its reason: a failure-level one first, else the first one; null
 * when it has none or the call fails. `{owner}/{repo}` is `gh`'s own placeholder for the checkout's repo.
 * @param {Forge} forge @param {number} jobId @param {Parameters<typeof runForge>[2]} [options]
 */
function annotationOf(forge, jobId, options) {
  const repo = forge.repo ?? "{owner}/{repo}";
  const run = runForge(forge, ["api", `repos/${repo}/check-runs/${jobId}/annotations`], options);
  const list = run.ok ? parseJson(run.stdout) : null;
  if (!Array.isArray(list) || list.length === 0) return null;
  const pick = list.find((a) => a?.annotation_level === "failure") ?? list[0];
  return typeof pick?.message === "string" ? pick.message.replace(/\s+/g, " ").trim() : null;
}

/**
 * One job's whole log, as the lines its steps printed (`logLines`), for `forge-ci proof`'s ciProof
 * check (#92). GitHub: `gh run view <run> --log --job <id>`; GitLab: the job's trace. An empty log is
 * an error, never a log in which a line was looked for and not found.
 * @param {Forge} forge @param {number | string} runId @param {Job} job @param {Parameters<typeof runForge>[2]} [options]
 * @returns {{ lines: string[], error: string | null }}
 */
export function jobLog(forge, runId, job, options) {
  if (job.id === null) return { lines: [], error: "the forge names no id for this job" };
  const args =
    forge.kind === "gitlab"
      ? ["ci", "trace", String(job.id), ...glabRepo(forge)]
      : ["run", "view", String(runId), "--log", "--job", String(job.id)];
  const run = runForge(forge, args, { timeout: 60000, ...options });
  if (!run.ok) return { lines: [], error: run.error };
  if (!run.stdout.trim()) return { lines: [], error: "the log is empty" };
  return { lines: logLines(forge.kind, run.stdout), error: null };
}

/** Colour codes, as ESC bytes or as gh's caret notation (the characters `^[[36;1m`). */
const COLOUR = /(?:\u001b|\^\[)\[[0-9;]*[A-Za-z]/g;

/**
 * The lines a job's steps printed, out of its raw log, for a pattern to meet the text alone. Pure.
 *
 * GitHub (`gh run view --log`): each line is `<job>\t<step>\t<timestamp> <text>`, the first of a
 * step with a BOM before its timestamp (X5); a line without two tabs is kept whole (X7). Colour
 * codes come in caret notation (X4). A step's own command is not its output (X6): the
 * `##[group]Run <command>` header and everything up to its `##[endgroup]` (the echoed script, its
 * shell line, its env block) are left out, as is every other `##[…]` workflow-command line. It reads
 * gh's `<timestamp> ##[group]Run ` shape as observed with gh 2.105 in this repo's run logs on
 * 2026-12-21. A `##[group]Run` header with no `##[endgroup]` of its own is closed by the next
 * `##[endgroup]` in the log, so whatever lies between is left out: a line lost there reads as a
 * missing line, never as a pass.
 *
 * GitLab (`glab ci trace`): a timestamped trace's `<ISO time> 00O ` prefix and the
 * `section_start:…`/`section_end:…` markers with their `\r ESC[0K` are taken off (X8), as GitLab's
 * job log documentation shows them; unverified against a live instance.
 * @param {ForgeKind | null} kind @param {string} text
 * @returns {string[]}
 */
export function logLines(kind, text) {
  const raw = text.replace(/\r\n/g, "\n").split("\n");
  if (kind === "gitlab") {
    return raw.map((line) =>
      line
        .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z \d{2}[OE]\+? ?/, "")
        .replace(/section_(?:start|end):\d+:[^\r\n]*?\r(?:\u001b\[0K)?/g, "")
        .replace(COLOUR, "")
        .replace(/\r$/, ""),
    );
  }
  const lines = [];
  let inEcho = false;
  for (const line of raw) {
    const fields = line.split("\t");
    const body = fields.length >= 3 ? fields.slice(2).join("\t") : line;
    const plain = body.replace(/^\ufeff/, "").replace(/^\d{4}-\d{2}-\d{2}T\S+Z ?/, "").replace(COLOUR, "").replace(/\r$/, "");
    if (plain.startsWith("##[group]Run ")) {
      inEcho = true;
      continue;
    }
    if (inEcho) {
      if (plain.startsWith("##[endgroup]")) inEcho = false;
      continue;
    }
    if (plain.startsWith("##[")) continue;
    lines.push(plain);
  }
  return lines;
}

/**
 * The jobs of a run that did not succeed (`notSucceeded`), with their reasons and logs.
 * @param {Forge} forge @param {number | string} id @param {{ lines?: number } & Parameters<typeof runForge>[2]} [options]
 * @returns {{ jobs: (Job & { log: string[] })[], error: string | null }}
 */
export function failedJobs(forge, id, { lines = 40, ...options } = {}) {
  const { jobs, error } = runJobs(forge, id, options);
  if (error) return { jobs: [], error };
  return { jobs: jobDetails(forge, id, jobs, { lines, ...options }), error: null };
}

/**
 * One line that sorts what did not succeed: failed, cancelled after it started, never started (no
 * runner took it: an outage or a queue, not a broken build), allowed to fail. Pure.
 * @param {Job[]} jobs the ones that did not succeed
 */
export function jobSummary(jobs) {
  const count = (test) => jobs.filter(test).length;
  const parts = [
    [count((j) => j.started && j.state === "failed" && !j.allowFailure), "failed"],
    [count((j) => j.started && j.state === "failed" && j.allowFailure), "failed but allowed to fail"],
    [count((j) => j.started && j.state !== "failed"), "cancelled"],
    [count((j) => !j.started), "never started"],
  ].filter(([n]) => n > 0);
  const text = parts.map(([n, what]) => `${n} ${what}`).join(", ");
  const outage = jobs.length > 0 && jobs.every((j) => !j.started);
  return `${jobs.length} job(s) did not succeed: ${text}${outage ? " (no runner took them: an outage or a queue, not a failed check)" : ""}`;
}

/** A job's state for a line: `failed, step X`, `cancelled, never started`, `failed (allowed to fail), stage test`. Pure. @param {Job} job */
export function jobState(job) {
  const state = `${job.state}${job.allowFailure && job.state === "failed" ? " (allowed to fail)" : ""}`;
  const where = !job.started && notSucceeded(job) ? "never started" : job.where;
  return where ? `${state}, ${where}` : state;
}

const GITHUB_CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+$/i;
const GITLAB_CLOSING = /\b(?:clos(?:e[sd]?|ing)|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|implement(?:s|ed|ing)?):?\s+$/i;

/**
 * The closing keywords before an issue reference that close it once the commit reaches the default
 * branch: GitHub's close, fix and resolve in any tense; GitLab's default pattern adds the -ing
 * forms and implement. An optional colon after. @param {ForgeKind | null} kind
 */
export function closingPattern(kind) {
  return kind === "gitlab" ? GITLAB_CLOSING : GITHUB_CLOSING;
}
