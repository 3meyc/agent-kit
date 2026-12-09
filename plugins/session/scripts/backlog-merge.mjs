/**
 * `<paths.sdlc>/backlog.md` merges by its rows, not by git's lines (#56).
 *
 * A union merge keeps both sides of a conflicting hunk, so rows one side removed (`/backlog pick`,
 * `expire`) came back when the other side appended a row beside them. The backlog now merges as
 * text, so such a merge conflicts, and `worktree-flow regenerate` resolves the conflict here: a
 * three-way merge of the table's rows keyed by **Source**, the first cell.
 *
 * A merge reads the attributes of the side checked out, so a branch cut before the project dropped
 * the union line would still merge by union. `ensureBacklogMerge` therefore sets `merge=text` for
 * the backlog in the clone's `info/attributes`, which outranks every `.gitattributes`; the
 * `worktree-setup` SessionStart hook and `worktree-flow conflicts` both call it.
 *
 * Node built-ins only.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { escapeRegExp, readKit } from "../lib/kit-config.mjs";

/** Lines of a text, each keeping its newline. @param {string} text */
function lines(text) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

const SEPARATOR = /^\|\s*:?-{3,}/;

/**
 * The text before the table, its header and separator lines, its rows and the text after it;
 * null when there is no table. An empty text (a side git has no copy of) is an empty file.
 * @param {string} text
 * @returns {{ pre: string, header: string, separator: string, rows: string[], tail: string } | null}
 */
function parse(text) {
  if (text === "") return { pre: "", header: "", separator: "", rows: [], tail: "" };
  const all = lines(text);
  const sep = all.findIndex((line) => SEPARATOR.test(line));
  if (sep < 1) return null;
  let end = sep + 1;
  while (end < all.length && all[end].startsWith("|")) end += 1;
  return { pre: all.slice(0, sep - 1).join(""), header: all[sep - 1], separator: all[sep], rows: all.slice(sep + 1, end), tail: all.slice(end).join("") };
}

/** A table line's cells, trimmed; `\|` stays inside its cell. @param {string} line */
const cellsOf = (line) =>
  line
    .replace(/\r?\n$/, "")
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());

/** A separator cell's alignment: `l`, `r`, `c` or `` (none). @param {string} cell */
const alignOf = (cell) => (cell.startsWith(":") ? (cell.endsWith(":") ? "c" : "l") : cell.endsWith(":") ? "r" : "");

/**
 * A table line without its padding, so a row Prettier re-padded is still the same row. Pure.
 * @param {string} line @param {boolean} [separator]
 */
const bare = (line, separator = false) => (line === "" ? "" : cellsOf(line).map((cell) => (separator ? alignOf(cell) : cell)).join("|"));

/** A row's Source, its first cell. @param {string} row */
const sourceOf = (row) => cellsOf(row)[0];

/** Columns a text takes in a monospace editor: wide East Asian and emoji count two, marks none. */
function widthOf(text) {
  let width = 0;
  for (const ch of text) {
    if (/[\p{M}​-‏︀-️]/u.test(ch)) continue;
    width += /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Emoji_Presentation}/u.test(ch) ? 2 : 1;
  }
  return width;
}

/**
 * The table laid out as Prettier pads a Markdown table: each column as wide as its widest cell
 * (at least 3), cells padded by the separator's alignment, the separator's dashes filling the
 * width. Null when a row's cell count differs from the header's, which Prettier would change. Pure.
 * @param {string} header @param {string} separator @param {string[]} rows @param {string} eol
 */
export function alignTable(header, separator, rows, eol = "\n") {
  const table = [cellsOf(header), ...rows.map(cellsOf)];
  const aligns = cellsOf(separator).map(alignOf);
  if (table.some((cells) => cells.length !== aligns.length)) return null;
  const widths = aligns.map((_, column) => Math.max(3, ...table.map((cells) => widthOf(cells[column]))));
  const pad = (cell, column) => {
    const spare = widths[column] - widthOf(cell);
    const left = aligns[column] === "r" ? spare : aligns[column] === "c" ? Math.floor(spare / 2) : 0;
    return " ".repeat(left) + cell + " ".repeat(spare - left);
  };
  const line = (cells) => `| ${cells.join(" | ")} |${eol}`;
  const dashes = widths.map((width, column) => {
    const align = aligns[column];
    return `${align === "l" || align === "c" ? ":" : "-"}${"-".repeat(width - 2)}${align === "r" || align === "c" ? ":" : "-"}`;
  });
  return [line(table[0].map(pad)), line(dashes), ...table.slice(1).map((cells) => line(cells.map(pad)))];
}

/** Whether a side's table is already laid out the way `alignTable` lays it out. */
function aligned(side) {
  if (side.header === "") return false;
  const eol = side.header.endsWith("\r\n") ? "\r\n" : "\n";
  const laid = alignTable(side.header, side.separator, side.rows, eol);
  const ended = (row) => (row.endsWith("\n") ? row : `${row}${eol}`);
  return laid !== null && laid.join("") === [side.header, side.separator, ...side.rows].map(ended).join("");
}

/** One block three ways: the side that changed it, or null when both changed it differently. */
function threeWay(base, ours, theirs) {
  if (ours === theirs || theirs === base) return ours;
  if (ours === base) return theirs;
  return null;
}

/** One table line three ways, compared without padding; the chosen side's own text. */
function threeWayLine(base, ours, theirs, separator = false) {
  const [b, o, t] = [bare(base, separator), bare(ours, separator), bare(theirs, separator)];
  const chosen = threeWay(b, o, t);
  return chosen === null ? null : chosen === o ? ours : theirs;
}

/**
 * Merge three copies of the backlog; null is a copy git does not have. A row either side removed
 * stays removed (a removal wins over an edit of the same row); a row either side added is added
 * once, ours first; a row only theirs edited takes theirs' text. Rows and the header compare
 * without their padding. The text around the table merges as whole blocks and is refused when
 * both sides changed it differently. When either side's table was padded the way Prettier pads
 * one, the merged table is padded again, so a formatter check passes on the merge commit (#78).
 * A missing base (add/add) is an empty file; a missing ours or theirs is a deletion, refused. Pure.
 * @param {{ base: string | null, ours: string | null, theirs: string | null }} sides
 * @returns {{ text: string } | { refused: string }}
 */
export function mergeBacklog({ base, ours, theirs }) {
  if (ours === null || theirs === null) return { refused: "one side deleted the file; resolve it by hand" };
  const [b, o, t] = [parse(base ?? ""), parse(ours), parse(theirs)];
  if (!b || !o || !t) return { refused: "a side has no table; resolve it by hand" };
  const pre = threeWay(b.pre, o.pre, t.pre);
  const header = threeWayLine(b.header, o.header, t.header);
  const separator = threeWayLine(b.separator, o.separator, t.separator, true);
  const tail = threeWay(b.tail, o.tail, t.tail);
  if (pre === null || header === null || separator === null || tail === null) {
    return { refused: "both sides changed the text outside the table; resolve it by hand" };
  }
  const bySource = (rows) => new Map(rows.map((row) => [sourceOf(row), row]));
  const [inBase, inOurs, inTheirs] = [bySource(b.rows), bySource(o.rows), bySource(t.rows)];
  const unchanged = (row) => inBase.has(sourceOf(row)) && bare(inBase.get(sourceOf(row))) === bare(row);
  const kept = o.rows
    .filter((row) => !(inBase.has(sourceOf(row)) && !inTheirs.has(sourceOf(row))))
    .map((row) => (unchanged(row) ? (inTheirs.get(sourceOf(row)) ?? row) : row));
  const added = t.rows.filter((row) => !inBase.has(sourceOf(row)) && !inOurs.has(sourceOf(row)));
  const rows = [...kept, ...added];
  const eol = o.header.endsWith("\r\n") ? "\r\n" : "\n";
  const padded = aligned(o) || aligned(t) ? alignTable(header, separator, rows, eol) : null;
  // A last row without its newline would run into the next one.
  const ended = (line) => (line.endsWith("\n") ? line : `${line}\n`);
  return { text: pre + (padded ?? [header, separator, ...rows].map(ended)).join("") + tail };
}

/** The backlog's path as git prints it, from `paths.sdlc`. Pure. @param {string} sdlc */
export function backlogPath(sdlc) {
  return `${sdlc.replace(/^\.\//, "").replace(/\/+$/, "")}/backlog.md`;
}

/** The path as a gitattributes pattern: C-quoted when it holds a space. @param {string} path */
const pattern = (path) => (/\s/.test(path) ? `"${path}"` : path);

/**
 * One attributes line for the backlog that sets `merge=<driver>`: the pattern, then a separate
 * `merge=<driver>` word on the same line (not `x-merge=`, never across a newline).
 * @param {string} sdlc @param {string} driver
 */
const backlogLine = (sdlc, driver) => {
  const path = backlogPath(sdlc);
  // A path with a space is the backlog's only when quoted; unquoted, git reads its first word.
  const [open, close] = /\s/.test(path) ? ['"', '"'] : ['("?)', "\\1"];
  return new RegExp(`^[ \\t]*${open}/?${escapeRegExp(path)}${close}[ \\t](?:[^\\n]*[ \\t])?merge=${driver}(?=[ \\t\\r]|$)`, "m");
};

/**
 * `info/attributes` text with the backlog's `merge=text` line added, or null when it is there.
 * Throws for a `paths.sdlc` holding a newline or a quote, which would write a broken or extra
 * attributes line. Pure. @param {string} text @param {string} sdlc
 */
export function withTextMerge(text, sdlc) {
  if (/[\r\n"]/.test(sdlc)) throw new Error(`paths.sdlc holds a newline or a quote; not writing an attributes line for it`);
  if (backlogLine(sdlc, "text").test(text)) return null;
  return `${text}${text && !text.endsWith("\n") ? "\n" : ""}${pattern(backlogPath(sdlc))} merge=text\n`;
}

/** Whether a `.gitattributes` text still merges the backlog by union. Pure. @param {string} text @param {string} sdlc */
export function hasUnionLine(text, sdlc) {
  return backlogLine(sdlc, "union").test(text);
}

/** The line `worktree-flow conflicts` prints while the union line is in `.gitattributes`. @param {string} sdlc */
export const unionLineNote = (sdlc) =>
  `backlog: .gitattributes still merges ${backlogPath(sdlc)} by union, which brings removed rows back; delete that line (/backlog does on its next triage, pick or expire)`;

/**
 * In a project with a `kit.json`: make sure the clone's `info/attributes` merges the backlog as
 * text, and say whether `.gitattributes` still holds the union line. Never throws.
 * @param {string} top the checkout's top folder
 * @returns {{ sdlc: string, error: string | null, union: boolean }}
 */
export function ensureBacklogMerge(top) {
  const sdlc = readKit(top).paths.sdlc;
  if (!existsSync(join(top, "kit.json"))) return { sdlc, error: null, union: false };
  let error = null;
  const common = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: top, encoding: "utf8" });
  if (common.status === 0) {
    const file = join(resolve(top, common.stdout.trim()), "info", "attributes");
    try {
      const next = withTextMerge(existsSync(file) ? readFileSync(file, "utf8") : "", sdlc);
      if (next !== null) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, next);
      }
    } catch (caught) {
      error = `backlog: could not set merge=text for ${JSON.stringify(backlogPath(sdlc))} in ${file}: ${caught instanceof Error ? caught.message : caught}`;
    }
  }
  let union = false;
  try {
    union = hasUnionLine(readFileSync(join(top, ".gitattributes"), "utf8"), sdlc);
  } catch {
    // No .gitattributes: nothing left over.
  }
  return { sdlc, error, union };
}
