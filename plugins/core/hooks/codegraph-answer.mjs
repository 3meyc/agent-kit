/**
 * Shape the answer of `codegraph prompt-hook` before the `codegraph-prompt` hook passes it on.
 *
 * CodeGraph answers in one of two tiers. "Explore": any prompt with a structural word ("how",
 * "where", "call", …, in many languages) gets a full `codegraph_explore` block, verbatim
 * line-numbered source included, even when the matches are incidental words of a chat message.
 * "Related": prose words that match indexed symbol-name segments get a short list of symbols.
 *
 * The rule here: the full explore block passes only when the prompt names one of its matched
 * symbols or files exactly (see `namesExactly`). Any other answer becomes one pointer line that
 * names up to three matched symbols, or nothing when it matched none. CodeGraph's "results come
 * from a different git worktree" notice is dropped when the session's working folder and the
 * index root sit in the same worktree. All pure, so the hook stays fast and testable.
 */
import { realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const EXPLORE_TITLE = /^\*\*Exploration: /m;
const FILE_HEADER = /^\*\*`([^`]+)`\*\* — (.*)$/gm;
const BLAST_ROW = /^- `([^`]+)` \((.+?):\d+\)/gm;
const RELATED_ROW = /^\s+- (\S+) \([^()]*? — (.+?):\d+\)\s*$/gm;
const HEADER_ENTRY = /^([^\s(]+)\(([^)]*)\)$/;
const WORKTREE_NOTICE = /^⚠ CodeGraph results below come from a different git worktree\b.*\r?\n(?:\r?\n)?/m;
const POINTER_NAMES = 3;

/**
 * What a CodeGraph answer matched: its tier, the symbol names (most relevant first) and files.
 * @param {string} text
 * @returns {{ tier: "explore" | "related" | "other", symbols: string[], files: string[] }}
 */
export function parseAnswer(text) {
  const symbols = new Set();
  const files = new Set();
  if (EXPLORE_TITLE.test(text)) {
    for (const [, name, file] of text.matchAll(BLAST_ROW)) symbols.add(name), files.add(file);
    for (const [, file, entries] of text.matchAll(FILE_HEADER)) {
      files.add(file);
      for (const entry of entries.split(", ")) {
        const [, name, kind] = entry.trim().match(HEADER_ENTRY) ?? [];
        if (name && kind !== "imports") symbols.add(name);
      }
    }
    return { tier: "explore", symbols: [...symbols], files: [...files] };
  }
  for (const [, name, file] of text.matchAll(RELATED_ROW)) symbols.add(name), files.add(file);
  return { tier: symbols.size ? "related" : "other", symbols: [...symbols], files: [...files] };
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** camelCase, PascalCase with an inner capital, snake_case, or a digit or `$` in the name. */
const codeShaped = (name) => /[a-z][A-Z]|_|\d|\$/.test(name);

/**
 * Whether the prompt names a matched symbol or file exactly:
 * - a symbol name stands in the prompt as a whole identifier (no word character or `$` on either
 *   side) and is code-shaped (`parseToken`, `load_store`, `UserService`), or the prompt writes it
 *   as code (`` `plan` `` or `plan(`), so plain words like "plan" or "style" never count;
 * - a file's base name, with its extension, stands in the prompt as a path segment
 *   (`store.ts`, `src/lib/store.ts`, `src\lib\store.ts`).
 * @param {string} prompt @param {{ symbols: string[], files: string[] }} matched
 */
export function namesExactly(prompt, { symbols, files }) {
  const symbolNamed = symbols.some((name) => {
    const word = escape(name);
    if (!new RegExp(`(?<![\\w$])${word}(?![\\w$])`).test(prompt)) return false;
    return codeShaped(name) || new RegExp(`\`${word}\`|(?<![\\w$])${word}\\(`).test(prompt);
  });
  if (symbolNamed) return true;
  const slashed = prompt.replace(/\\/g, "/");
  return files.some((file) => {
    const base = file.replace(/\\/g, "/").split("/").pop() ?? "";
    if (!/.\../.test(base)) return false;
    return new RegExp(`(?<![\\w.-])${escape(base)}(?![\\w/-]|\\.\\w)`).test(slashed);
  });
}

/** One line naming up to three matched symbols, or "" when there are none. */
export function pointerLine(symbols) {
  if (symbols.length === 0) return "";
  const names = symbols.slice(0, POINTER_NAMES).map((name) => `\`${name}\``).join(", ");
  return `CodeGraph: this prompt loosely matches indexed symbols ${names}; call codegraph_explore with their exact names if their code matters.\n`;
}

/** Drop CodeGraph's "results come from a different git worktree" notice. */
export function dropWorktreeNotice(text) {
  return text.replace(WORKTREE_NOTICE, "");
}

/**
 * The nearest folder at or above `dir` that holds `.git` (a folder in a main checkout, a file in a
 * linked worktree), or null outside git.
 * @param {string} dir @param {(path: string) => boolean} exists
 */
export function worktreeRoot(dir, exists) {
  for (let current = resolve(dir); ; current = dirname(current)) {
    if (exists(join(current, ".git"))) return current;
    if (dirname(current) === current) return null;
  }
}

const realPath = (path) => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};

/**
 * Whether the working folder and the index root sit in the same git worktree, compared through
 * `realpathSync.native` (symlinked temp folders, Windows 8.3 short names). True outside git.
 * @param {string} cwd @param {string} indexRoot
 * @param {{ exists: (path: string) => boolean, realpath?: (path: string) => string }} deps
 */
export function sameWorktree(cwd, indexRoot, { exists, realpath = realPath }) {
  const here = worktreeRoot(cwd, exists);
  const there = worktreeRoot(indexRoot, exists);
  if (!here || !there) return true;
  return realpath(here) === realpath(there);
}

/**
 * The text to pass on for CodeGraph's answer `text` to `prompt`.
 * @param {string} text @param {string} prompt @param {{ sameWorktree: boolean }} where
 */
export function shapeAnswer(text, prompt, { sameWorktree: same }) {
  if (text.trim() === "") return "";
  const answer = same ? dropWorktreeNotice(text) : text;
  const matched = parseAnswer(answer);
  if (matched.tier === "explore") return namesExactly(prompt, matched) ? answer : pointerLine(matched.symbols);
  if (matched.tier === "related") return pointerLine(matched.symbols);
  return answer.includes("```") ? "" : answer;
}
