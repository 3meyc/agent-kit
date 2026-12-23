// `worktree-flow stale-remote` and `issues`: what origin and its forge say about landed work. Read-only
// there: neither deletes a branch nor closes an issue; both print the command to run on the user's word.
import { resolve } from "node:path";
import { changeLabel, closeIssueCommand, closingPattern, forgeOf, issueFacts, mergedChanges, orGitHub } from "../lib/forge.mjs";
import { gitOut, gitResult as git } from "../lib/git.mjs";
import { parseWorktrees } from "../lib/hook-utils.mjs";
import { countRange, current, fail, INTEGRATION_BRANCHES, kitOf } from "./worktree-facts.mjs";

/** Branch names never offered for deletion on the remote, whatever they hold. */
const PROTECTED_BRANCHES = ["main", "master", ...INTEGRATION_BRANCHES];

/**
 * Whether a branch on origin is stale: safe to delete there because a base already holds its work.
 * Pure, so the safety rule is tested. The order is the rule: a protected or checked-out branch is
 * kept even when merged; a squash-merged PR (an MR on GitLab, `kind`) counts only into this base and
 * only when origin's tip is the change's head, so a commit pushed after the merge is never lost.
 * @param {{ branch: string, base: string, protectedBy?: string | null, onRemote: boolean, checkedOutAt?: string | null, inRef?: string | null, ahead?: number | null, baseRef: string, pr?: { number: number, baseRefName: string, headMatches: boolean } | null, ghError?: string | null, kind?: "github" | "gitlab" | null }} f
 * @returns {{ stale: boolean, reason: string }}
 */
export function staleVerdict(f) {
  if (f.protectedBy) return { stale: false, reason: `protected: ${f.protectedBy}` };
  if (!f.onRemote) return { stale: false, reason: "not on origin" };
  if (f.checkedOutAt) return { stale: false, reason: `checked out in ${f.checkedOutAt}` };
  if (f.inRef) return { stale: true, reason: `in ${f.inRef}` };
  const behind = `${f.ahead ?? "?"} commit(s) not in ${f.baseRef}`;
  const change = f.pr ? changeLabel(f.kind ?? null, f.pr.number) : null;
  if (f.pr && f.pr.baseRefName !== f.base)
    return { stale: false, reason: `${behind}; ${change} merged into ${f.pr.baseRefName}, not ${f.base}` };
  if (f.pr && !f.pr.headMatches)
    return { stale: false, reason: `${behind}; ${change} merged, but origin has commits pushed after it` };
  if (f.pr) return { stale: true, reason: `${change} merged into ${f.base} (squash or rebase)` };
  return { stale: false, reason: `${behind}; ${f.ghError ?? `no merged ${f.kind === "gitlab" ? "MR" : "PR"}`}` };
}

/**
 * The forge origin lives on (`kit.json` `forge` for a host that does not say; GitHub when neither
 * does), with the CLI stand-in the tests set: `WORKTREE_FLOW_GH` for `gh`, `WORKTREE_FLOW_GLAB` for
 * `glab`. @param {string} cwd
 */
function originForge(cwd) {
  const root = gitOut(["rev-parse", "--show-toplevel"], cwd) ?? cwd;
  const forge = orGitHub(forgeOf(gitOut(["remote", "get-url", "origin"], cwd), kitOf(resolve(root)).forge));
  const override = forge.kind === "gitlab" ? process.env.WORKTREE_FLOW_GLAB : process.env.WORKTREE_FLOW_GH;
  return { forge, options: { cwd, override: override || null } };
}

/**
 * The merged change (PR or MR) of `branch`: one into `base` first, the one whose head is origin's
 * tip first among those.
 * @param {ReturnType<typeof originForge>} at
 * @returns {{ pr: { number: number, baseRefName: string, headMatches: boolean } | null, ghError: string | null }}
 */
function mergedPr(at, branch, base, tip) {
  const { changes, error } = mergedChanges(at.forge, branch, at.options);
  if (error) return { pr: null, ghError: /not found$/.test(error) ? `${error}, so a squash merge was not checked` : error };
  const prs = changes.map((c) => ({ number: c.number, baseRefName: c.base, headMatches: c.headSha === tip }));
  const rank = (pr) => (pr.baseRefName === base ? 0 : 2) + (pr.headMatches ? 0 : 1);
  return { pr: prs.sort((a, b) => rank(a) - rank(b))[0] ?? null, ghError: null };
}

/**
 * Every named branch on origin (all `claude/*` there when none is named), sorted into stale and
 * kept. Read-only on the remote: one `git fetch --prune origin` refreshes the remote-tracking refs.
 * With `landing`, HEAD counts as the base too, since landing fast-forwards the base to it and the
 * push brings it to origin: the list a close-out question shows before it lands.
 */
function staleRemote({ branches, base, landing }, cwd) {
  if (!gitOut(["remote", "get-url", "origin"], cwd)) fail("no origin remote");
  const fetched = git(["fetch", "--quiet", "--prune", "origin"], cwd);
  const baseRef = `origin/${base}`;
  if (!gitOut(["rev-parse", "--verify", "--quiet", `refs/remotes/${baseRef}`], cwd)) fail(`origin has no ${base}`);
  const remote = (gitOut(["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"], cwd) ?? "")
    .split("\n")
    .map((name) => name.replace(/^origin\//, ""))
    .filter((name) => name && name !== "HEAD" && name !== "origin");
  const names = branches.length ? [...new Set(branches)] : remote.filter((name) => name.startsWith("claude/"));
  const self = resolve(gitOut(["rev-parse", "--show-toplevel"], cwd) ?? cwd);
  const others = parseWorktrees(gitOut(["worktree", "list", "--porcelain"], cwd) ?? "").filter(
    (tree) => tree.branch && resolve(tree.path) !== self,
  );
  const upstreamOf = (branch) => gitOut(["rev-parse", "--abbrev-ref", `${branch}@{upstream}`], cwd);
  const defaultBranch = gitOut(["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], cwd)?.replace(/^origin\//, "");
  const at = originForge(cwd);
  const guarded = new Map([
    ...PROTECTED_BRANCHES.map((name) => [name, `${name} is an integration or release branch`]),
    [kitOf(self).baseBranch, "kit.json baseBranch"],
    [defaultBranch, "origin's default branch"],
    [base, "the base"],
  ]);
  const rows = names.map((branch) => {
    const tip = gitOut(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`], cwd);
    const holder = others.find((tree) => tree.branch === branch || upstreamOf(tree.branch) === `origin/${branch}`);
    const contains = (ref) => tip && git(["merge-base", "--is-ancestor", tip, ref], cwd).ok;
    const inRef = !tip ? null : contains(baseRef) ? baseRef : landing && contains("HEAD") ? `HEAD, which lands on ${base}` : null;
    const facts = {
      branch,
      base,
      baseRef,
      protectedBy: guarded.get(branch) ?? null,
      onRemote: Boolean(tip),
      // In the OS's own form, as the other paths it prints: git writes `C:/…` on Windows.
      checkedOutAt: holder ? resolve(holder.path) : null,
      inRef,
      ahead: tip ? countRange(`${baseRef}..${tip}`, cwd) : null,
    };
    const lookup = !guarded.has(branch) && tip && !holder && !inRef;
    const { pr, ghError } = lookup ? mergedPr(at, branch, base, tip) : { pr: null, ghError: null };
    return { branch, tip, ...staleVerdict({ ...facts, pr, ghError, kind: at.forge.kind }) };
  });
  return { base, baseRef, landing, fetched: fetched.ok, stale: rows.filter((r) => r.stale), kept: rows.filter((r) => !r.stale) };
}

export function cmdStaleRemote({ args, flags, values, cwd }) {
  const base = values["--base"] ?? current(cwd).me.base;
  if (!base) fail("no base found; pass --base <branch>");
  const report = staleRemote({ branches: args, base, landing: flags.has("--landing") }, cwd);
  if (flags.has("--json")) return console.log(JSON.stringify(report, null, 2));
  const when = report.landing ? ` once HEAD lands on ${base} and is pushed` : "";
  const fetch = report.fetched ? "" : " (fetch failed: from the last-fetched refs)";
  console.log(`${report.baseRef}: ${report.stale.length} stale${when}, ${report.kept.length} kept${fetch}`);
  for (const row of [...report.stale, ...report.kept]) console.log(`${row.stale ? "✓" : "·"} ${row.branch} — ${row.reason}`);
  if (report.stale.length)
    console.log(`to delete, on the user's word: git push origin --delete ${report.stale.map((r) => r.branch).join(" ")}`);
  return undefined;
}

/**
 * An issue reference: an issue URL (GitHub's `/issues/n`, GitLab's `/-/issues/n`), `owner/repo#n`
 * (GitLab's nested `group/sub/project#n` too), or `#n` not glued to a word before it. A GitLab
 * merge request is `!n`, so it never matches.
 */
const ISSUE_REF =
  /https?:\/\/[^\s/]+\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:-\/)?issues\/(\d+)|(?<![\w/#])(?:([\w.-]+(?:\/[\w.-]+)+))?#(\d+)\b/g;

/**
 * The issues one commit message names, `closes` when a closing keyword of the forge stands right
 * before the reference (the forge closes those once the commit reaches the default branch), else a
 * mention. A `Merge pull request #n` line and trailer lines (`Co-Authored-By: …`) name no issue. Pure.
 * @param {string} message @param {string | null} [repo] origin's repo path, which a bare `#n` means
 * @param {"github" | "gitlab" | null} [kind] the forge, whose closing keywords count
 * @returns {{ ref: string, repo: string | null, number: number, closes: boolean }[]}
 */
export function issueRefs(message, repo = null, kind = "github") {
  const closing = closingPattern(kind);
  const found = new Map();
  for (const line of message.split("\n")) {
    if (/^\s*Merge pull request #\d+/i.test(line) || /^[\w-]+-By:/i.test(line)) continue;
    for (const match of line.matchAll(ISSUE_REF)) {
      const owner = match[1] ?? match[3] ?? repo;
      const number = Number(match[2] ?? match[4]);
      const ref = `${owner ?? ""}#${number}`;
      const closes = closing.test(line.slice(0, match.index));
      const seen = found.get(ref);
      found.set(ref, { ref, repo: owner, number, closes: closes || Boolean(seen?.closes) });
    }
  }
  return [...found.values()];
}

/**
 * One line per issue the landing names, and what is left to do for it: an open issue a commit
 * closes stays open after the push unless the base is the default branch. Pure.
 * @param {{ ref: string, closes: boolean, subjects: string[], state?: string | null, title?: string | null, pull?: boolean, error?: string | null }[]} rows
 * @param {{ base: string, defaultBranch: string | null }} where
 */
export function issueLines(rows, { base, defaultBranch }) {
  const onDefault = defaultBranch !== null && base === defaultBranch;
  return rows
    .filter((row) => !row.pull)
    .map((row) => {
      const state = row.state ?? `state unknown${row.error ? ` (${row.error})` : ""}`;
      const how = row.closes ? "closes" : "mentions";
      const title = row.title ? ` "${row.title}"` : "";
      const by = (row.closes && row.closers?.length ? row.closers : row.subjects).map((s) => `"${s}"`).join(", ");
      let todo = "";
      if (row.state === "closed") todo = "already closed";
      else if (!row.closes) todo = "close by hand only if this work finishes it";
      else if (onDefault) todo = "the push closes it; confirm after";
      else todo = `stays open after the push (default branch: ${defaultBranch ?? "unknown"}); close by hand`;
      return `${row.closes && row.state !== "closed" ? "✓" : "·"} ${row.ref} ${state}${title} — ${how}: ${by} — ${todo}`;
    });
}

/**
 * The command line that closes an issue a landing fixed on a base that is not the default branch:
 * `gh issue close`, or on GitLab a `glab issue note` then `glab issue close`. The comment names the
 * base and the subjects of the commits that close it (a commit that only mentions the issue, a
 * changelog line say, is left out). Pure.
 * @param {{ number: number, repo: string | null, subjects: string[], closers?: string[] }} row @param {string} base
 * @param {import("../lib/forge.mjs").Forge} [forge] origin's forge; GitHub when not given
 */
export function closeCommand(row, base, forge = { kind: "github", host: "github.com", repo: row.repo, cli: "gh" }) {
  const branch = base.replace(/^origin\//, "");
  const by = row.closers?.length ? row.closers : row.subjects;
  return closeIssueCommand(forge, row.repo ?? "", row.number, `Fixed on ${branch} by: ${by.join("; ")}`);
}

/**
 * The issues the commits `<base>..HEAD` name, which is what landing brings to the base, merged
 * branches' commits included, each with its state on the forge when `gh` or `glab` can tell.
 * Read-only.
 */
export function cmdIssues({ flags, values, cwd }) {
  const base = values["--base"] ?? current(cwd).me.base;
  if (!base) fail("no base found; pass --base <branch>");
  const at = originForge(cwd);
  const { repo, kind } = at.forge;
  const log = gitOut(["log", "--format=%s%x1f%B%x1e", `${base}..HEAD`], cwd);
  if (log === null) fail(`cannot read ${base}..HEAD`);
  const byRef = new Map();
  for (const entry of log.split("\x1e").map((e) => e.trim()).filter(Boolean)) {
    const [subject, body = ""] = entry.split("\x1f");
    for (const ref of issueRefs(body, repo, kind)) {
      const row = byRef.get(ref.ref) ?? { ...ref, closes: false, subjects: [], closers: [] };
      row.closes ||= ref.closes;
      row.subjects.push(subject);
      if (ref.closes) row.closers.push(subject);
      byRef.set(ref.ref, row);
    }
  }
  const rows = [...byRef.values()].map((row) =>
    row.repo
      ? { ...row, ...issueFacts(at.forge, row.repo, row.number, at.options) }
      : { ...row, state: null, error: "origin names no GitHub or GitLab repo (kit.json forge, for a self-hosted host)" },
  );
  const defaultBranch =
    gitOut(["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], cwd)?.replace(/^origin\//, "") ?? null;
  if (flags.has("--json")) return console.log(JSON.stringify({ base, forge: kind, repo, defaultBranch, issues: rows }, null, 2));
  const branch = base.replace(/^origin\//, "");
  const lines = issueLines(rows, { base: branch, defaultBranch });
  console.log(`${base}..HEAD names ${lines.length} issue(s)${repo ? ` (${repo})` : ""}`);
  for (const line of lines) console.log(line);
  const toClose = rows.filter((r) => r.closes && r.state === "open" && !r.pull && branch !== defaultBranch);
  for (const row of toClose) console.log(`after the push, on the user's word: ${closeCommand(row, base, at.forge)}`);
  return undefined;
}
