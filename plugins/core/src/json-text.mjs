// Edit JSON text in place: add a key or an array item where it belongs and leave every other
// byte as the file had it (#77). Re-serialising with `JSON.stringify` expands compact objects
// and drifts a formatted file from its formatter's output, so `kit adopt` adds its keys here.
//
// Strict JSON only (what `JSON.parse` reads); comments are not kept because none can be there.
import { existsSync, readFileSync } from "node:fs";

/**
 * A JSON file read for a report that says what is wrong with it: `{ value }`, `{ missing: true }`,
 * or `{ error }` when it does not parse. @param {string} file
 */
export function readJsonFile(file) {
  if (!existsSync(file)) return { missing: true };
  try {
    return { value: JSON.parse(readFileSync(file, "utf8")) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The value tree of a JSON text with offsets: `start`/`end` bound each value, and each object
 * member keeps the offset of its key. Throws on text that is not JSON.
 * @param {string} text
 */
export function parseTree(text) {
  let i = 0;
  const ws = () => {
    while (i < text.length && " \t\n\r".includes(text[i])) i += 1;
  };
  const fail = () => {
    throw new Error(`not JSON at offset ${i}`);
  };
  const expect = (ch) => {
    ws();
    if (text[i] !== ch) fail();
    i += 1;
  };
  const string = () => {
    const start = i;
    if (text[i] !== '"') fail();
    i += 1;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail();
    i += 1;
    return { type: "string", start, end: i, value: JSON.parse(text.slice(start, i)) };
  };
  const value = () => {
    ws();
    const start = i;
    if (text[i] === "{" || text[i] === "[") {
      const object = text[i] === "{";
      const close = object ? "}" : "]";
      const children = [];
      i += 1;
      ws();
      if (text[i] === close) {
        i += 1;
        return { type: object ? "object" : "array", start, end: i, children };
      }
      for (;;) {
        ws();
        if (object) {
          const key = string();
          expect(":");
          children.push({ key: key.value, start: key.start, value: value() });
        } else {
          const item = value();
          children.push({ start: item.start, value: item });
        }
        ws();
        if (text[i] === ",") {
          i += 1;
          continue;
        }
        expect(close);
        return { type: object ? "object" : "array", start, end: i, children };
      }
    }
    if (text[i] === '"') return string();
    const literal = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!literal) fail();
    i += literal[0].length;
    return { type: "literal", start, end: i };
  };
  const root = value();
  ws();
  if (i !== text.length) fail();
  return root;
}

/** The leading whitespace of the line that holds `offset`. */
function indentAt(text, offset) {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))[0];
}

/** `{ "a": 1 }` / `[1, 2]`: one line, spaced the way formatters print short JSON. */
function inline(value) {
  if (Array.isArray(value)) return `[${value.map(inline).join(", ")}]`;
  if (value && typeof value === "object") {
    const members = Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${inline(item)}`);
    return members.length ? `{ ${members.join(", ")} }` : "{}";
  }
  return JSON.stringify(value);
}

/**
 * Insert one entry (`"key": value` in an object, `value` in an array) as the container's last,
 * in the container's own layout: on a new line when its entries are on their own lines, after a
 * `, ` when it is on one line, and opened onto new lines when it is empty.
 */
function insertEntry(text, node, key, value, style) {
  const entry = (indent) => {
    const body = JSON.stringify(value, null, style.unit).split("\n").join(`${style.eol}${indent}`);
    return key === undefined ? body : `${JSON.stringify(key)}: ${body}`;
  };
  if (node.children.length === 0) {
    const outer = indentAt(text, node.start);
    const inner = outer + style.unit;
    return `${text.slice(0, node.start + 1)}${style.eol}${inner}${entry(inner)}${style.eol}${outer}${text.slice(node.end - 1)}`;
  }
  const first = node.children[0];
  const last = node.children[node.children.length - 1];
  const at = last.value.end;
  if (text.slice(node.start, first.start).includes("\n")) {
    const indent = indentAt(text, last.start);
    return `${text.slice(0, at)},${style.eol}${indent}${entry(indent)}${text.slice(at)}`;
  }
  const one = key === undefined ? inline(value) : `${JSON.stringify(key)}: ${inline(value)}`;
  return `${text.slice(0, at)}, ${one}${text.slice(at)}`;
}

/** The node at `path`, or the deepest object on the way and the path left below it. */
function locate(root, path) {
  let node = root;
  for (let depth = 0; depth < path.length; depth += 1) {
    if (node.type !== "object") throw new Error(`${path.slice(0, depth).join(".") || "the root"} is not an object`);
    const member = node.children.find((child) => child.key === path[depth]);
    if (!member) return { node, rest: path.slice(depth) };
    node = member.value;
  }
  return { node, rest: [] };
}

/** `{ a: { b: value } }` for rest `["a", "b"]`. */
const nest = (rest, value) => rest.reduceRight((inner, key) => ({ [key]: inner }), value);

/**
 * Apply edits to JSON text, each touching only the bytes it adds:
 * - `{ op: "set", path, value }` adds the key at `path` (and any missing parent object); the key
 *   must not exist yet;
 * - `{ op: "push", path, value }` appends to the array at `path`, creating it when missing.
 * Indent unit and line ending follow the text. Throws when a path runs through a non-object or a
 * `set` key exists.
 * @param {string} text
 * @param {{ op: "set" | "push", path: string[], value: unknown }[]} edits
 */
export function applyJsonEdits(text, edits) {
  const style = {
    eol: text.includes("\r\n") ? "\r\n" : "\n",
    unit: /\n([ \t]+)\S/.exec(text)?.[1] ?? "  ",
  };
  let out = text;
  for (const edit of edits) {
    const { node, rest } = locate(parseTree(out), edit.path);
    if (edit.op === "push" && rest.length === 0) {
      if (node.type !== "array") throw new Error(`${edit.path.join(".")} is not an array`);
      out = insertEntry(out, node, undefined, edit.value, style);
      continue;
    }
    if (rest.length === 0) throw new Error(`${edit.path.join(".")} exists`);
    const value = nest(rest.slice(1), edit.op === "push" ? [edit.value] : edit.value);
    out = insertEntry(out, node, rest[0], value, style);
  }
  return out;
}
