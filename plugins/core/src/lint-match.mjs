// Helpers for the `lint-edited-file` hook: which edited files `kit.json` `lintOnEdit.match` selects,
// the shell command for one file, and the generated declarations an edited file still waits for.
// The kit.json reader itself is `lib/kit-config.mjs`.
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { matchesAny } from "../lib/globs.mjs";

export { globMatcher, matchesAny } from "../lib/globs.mjs";

/** Module specifiers in JS/TS source: `from "x"`, `import "x"`, `import("x")`, `require("x")`. */
const SPECIFIERS = /\bfrom\s*["']([^"']+)["']|\bimport\s*\(?\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']/g;

/**
 * The declaration path a `generated` pair names for one imported file. Pure.
 * @param {string} template `{file}`, `{base}`, `{ext}` @param {string} imported absolute
 */
export function declarationPath(template, imported) {
  const ext = extname(imported);
  return template.replaceAll("{file}", imported).replaceAll("{base}", ext ? imported.slice(0, -ext.length) : imported).replaceAll("{ext}", ext.slice(1));
}

/**
 * The declarations a build has not generated yet for what `file` imports: for each relative import
 * whose file name matches a pair's `import` glob, the pair's `declaration` when it does not exist.
 * Repo-relative POSIX paths; empty when there are no pairs or the file cannot be read.
 * @param {string} root @param {string} file repo-relative @param {Array<{ import: string, declaration: string }>} generated
 * @param {(path: string) => boolean} [exists]
 */
export function missingDeclarations(root, file, generated, exists = existsSync) {
  if (!generated?.length) return [];
  const absolute = resolve(root, file);
  let source;
  try {
    source = readFileSync(absolute, "utf8");
  } catch {
    return [];
  }
  const missing = new Set();
  for (const match of source.matchAll(SPECIFIERS)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (!/^\.\.?\//.test(specifier)) continue;
    const imported = resolve(dirname(absolute), specifier);
    for (const pair of generated) {
      if (!matchesAny(specifier.split("/").pop(), [pair.import])) continue;
      const declaration = declarationPath(pair.declaration, imported);
      if (!exists(declaration)) missing.add(relative(root, declaration).split("\\").join("/"));
    }
  }
  return [...missing];
}

/** POSIX-shell single quoting for one argument. */
export function shellQuote(value) {
  return /^[A-Za-z0-9_./:@%+=-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * cmd.exe double quoting for one argument (a Windows file name cannot hold `"`). Bare only when it
 * holds none of the characters cmd or a `.cmd` shim treats specially (`%`, `=`, `,`, `;`, space…).
 */
export function cmdQuote(value) {
  return /^[A-Za-z0-9_./:\\@+-]+$/.test(value) ? value : `"${value}"`;
}

/**
 * The command with `{file}` replaced by the quoted path, or the quoted path appended when absent.
 * Quoted for the shell `spawnSync(..., { shell: true })` runs it in: cmd.exe on Windows, sh elsewhere.
 */
export function withFile(command, file, platform = process.platform) {
  const quoted = platform === "win32" ? cmdQuote(file) : shellQuote(file);
  return command.includes("{file}") ? command.replaceAll("{file}", quoted) : `${command} ${quoted}`;
}
