// What is not on an evolution page yet, for `evolution status`: the changelog's `## Unreleased` lines,
// and the commits since the last release or the page's last_verified, sorted into process and features.
import { isUnreleasedHeading } from "../lib/changelog.mjs";
import { gitRaw, LARGE_OUTPUT } from "../lib/git.mjs";
import { isProcessPath } from "../lib/hook-utils.mjs";

/** Paths outside `PROCESS_PATHS` that also change the way of working. */
const EXTRA_PROCESS_PATHS = [".github/workflows", ".githooks", "lefthook.yml", ".husky"];

/**
 * Commits classified for the two pages. A commit that touches a process path belongs to the
 * process page; a `feat` commit that touches anything else belongs to the features page (both,
 * when it does both). Merges are skipped.
 * @param {Array<{ date: string, subject: string, files: string[] }>} commits
 * @param {string[]} extraProcess
 */
export function classifyCommits(commits, extraProcess = []) {
  const extra = [...EXTRA_PROCESS_PATHS, ...extraProcess];
  /** @type {{ process: typeof commits, features: typeof commits }} */
  const out = { process: [], features: [] };
  for (const commit of commits) {
    const processFiles = commit.files.filter((file) => isProcessPath(file, extra));
    if (processFiles.length > 0) out.process.push({ ...commit, files: processFiles });
    const isFeat = /^feat(\([^)]*\))?!?:/.test(commit.subject);
    if (isFeat && commit.files.some((file) => !isProcessPath(file, extra))) out.features.push(commit);
  }
  return out;
}

/** `git log` output with `%x1e%ad%x1f%s` and `--name-only`. @param {string} out */
export function parseLog(out) {
  return out
    .split("\x1e")
    .filter((chunk) => chunk.trim() !== "")
    .map((chunk) => {
      const [headLine, ...rest] = chunk.split("\n");
      const [date, subject] = headLine.split("\x1f");
      return { date: date.trim(), subject: (subject ?? "").trim(), files: rest.map((line) => line.trim()).filter(Boolean) };
    });
}

/** @param {string[]} args @param {string} cwd */
export const git = (args, cwd) => gitRaw(args, cwd, LARGE_OUTPUT);

/**
 * Commits in a range (`a..b`) or after a day, oldest first.
 * @param {string} root @param {{ range?: string, after?: string }} which
 */
export function commitsIn(root, { range, after }) {
  const args = ["log", "--no-merges", "--reverse", "--date=short", "--format=%x1e%ad%x1f%s", "--name-only"];
  if (range) args.push(range);
  // `--after` reads the committer date, which a rebase moves forward: a coarse filter, then the
  // author date (the one shown) decides.
  else if (after) args.push(`--after=${after} 00:00:00`);
  const out = git(args, root);
  if (out === null) return null;
  const commits = parseLog(out);
  return after && !range ? commits.filter((commit) => commit.date > after) : commits;
}

/**
 * The tag the last release moved or made: `kit.json` `release.tag`, else `stable`, when it exists;
 * else the newest tag reachable from HEAD; null without any.
 * @param {string} root @param {import("../lib/kit-config.mjs").Kit} kit
 */
export function releaseTag(root, kit) {
  const named = typeof kit.raw?.release?.tag === "string" && kit.raw.release.tag.trim() ? kit.raw.release.tag.trim() : "stable";
  if (git(["rev-parse", "--verify", "-q", `refs/tags/${named}^{commit}`], root) !== null) return named;
  return git(["describe", "--tags", "--abbrev=0"], root)?.trim() || null;
}

/**
 * The changelog the release notes go to: the first `kit.json` `release.notes` entry in changelog
 * format without a language, else `CHANGELOG.md`. Repo-relative.
 * @param {import("../lib/kit-config.mjs").Kit} kit
 */
export function changelogPath(kit) {
  const notes = Array.isArray(kit.raw?.release?.notes) ? kit.raw.release.notes : [];
  for (const entry of notes) {
    const item = typeof entry === "string" ? { path: entry } : entry ?? {};
    if (typeof item.path === "string" && item.path && (item.format ?? "changelog") === "changelog" && !item.lang) return item.path;
  }
  return "CHANGELOG.md";
}

/**
 * The items under `## Unreleased`: each top-level list item with its wrapped lines joined. These
 * are the release's triaged changes: someone judged each worth a line.
 * @param {string} text
 */
export function unreleasedItems(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex(isUnreleasedHeading);
  if (start === -1) return [];
  const items = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    const item = line.match(/^[-*]\s+(.*)$/);
    if (item) items.push(item[1].trim());
    else if (/^\s+\S/.test(line) && items.length > 0) items[items.length - 1] += ` ${line.trim()}`;
  }
  return items;
}

/** A long line cut at a word, for a list. @param {string} text @param {number} max */
export function clip(text, max = 140) {
  if (text.length <= max) return text;
  return `${text.slice(0, text.lastIndexOf(" ", max - 1) > 40 ? text.lastIndexOf(" ", max - 1) : max - 1)} …`;
}
