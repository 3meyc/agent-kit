// GENERATED from shared/forge.mjs by scripts/vendor-shared.mjs. Edit shared/forge.mjs and run `npm run vendor`.
// The forge a checkout's origin lives on, GitHub or GitLab, and the few CLI calls the kit makes
// there: a branch's merged change (pull or merge request), an issue's state, a change's state, and
// the command that closes an issue. GitHub goes through `gh`, GitLab through `glab`; the answers come
// back in one shape, so a caller never branches on the forge. Node built-ins only; never throws.
import { spawnSync } from "node:child_process";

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
 * Run the forge's CLI. `override` replaces the command (tests): a `.mjs` stand-in runs under node,
 * since Windows cannot spawn a shebang script.
 * @param {Forge} forge @param {string[]} args
 * @param {{ cwd?: string, timeout?: number, override?: string | null }} [options]
 * @returns {{ ok: true, stdout: string } | { ok: false, missing: boolean, error: string }}
 */
export function runForge(forge, args, { cwd, timeout = 15000, override = null } = {}) {
  const cli = override || forge.cli;
  if (!cli) return { ok: false, missing: true, error: "no GitHub or GitLab remote" };
  const [command, argv] = /\.m?js$/.test(cli) ? [process.execPath, [cli, ...args]] : [cli, args];
  const result = spawnSync(command, argv, { cwd, encoding: "utf8", timeout });
  const name = forge.cli ?? cli;
  if (result.error) {
    const missing = /** @type {NodeJS.ErrnoException} */ (result.error).code === "ENOENT";
    return { ok: false, missing, error: missing ? `${name} not found` : `${name} failed (${result.error.message})` };
  }
  if (result.status !== 0) {
    const first = (result.stderr ?? "").trim().split("\n")[0];
    return { ok: false, missing: false, error: `${name} failed (${first || `exit ${result.status}`})` };
  }
  return { ok: true, stdout: result.stdout ?? "" };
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
