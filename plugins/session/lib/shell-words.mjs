// GENERATED from shared/shell-words.mjs by scripts/vendor-shared.mjs. Edit shared/shell-words.mjs and run `npm run vendor`.
// A shell command line read into words, as sh or PowerShell would split it: here-doc bodies cut,
// quotes resolved, wrappers (`sudo`, `npx`, `xargs`, `pnpm exec`) taken off the front. What the shell
// hooks need to know which command runs; `shell-edits.mjs` builds on it to say what the command writes.
import { basename } from "node:path";

/** Words that wrap another command and carry no write of their own. */
const WRAPPERS = new Set(["rtk", "sudo", "time", "nohup", "env", "command", "exec", "builtin", "pnpx", "bunx"]);

/** Shell keywords that may precede a command in a loop or a condition (`do sed -i …`, `then rm …`). */
const KEYWORDS = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{"]);

/** Stands in for the operands `xargs` reads from stdin: unresolvable, so a writer fed by it is opaque. */
const XARGS_OPERAND = "$XARGS";

/** Package-manager subcommands that rewrite the manifest and the lockfile. */
export const DEPENDENCY_SUBCOMMANDS = {
  pnpm: {
    sub: new Set([
      "add",
      "remove",
      "rm",
      "un",
      "uninstall",
      "install",
      "i",
      "update",
      "up",
      "upgrade",
      "dedupe",
      "link",
      "unlink",
      "import",
      "prune",
      "patch-commit",
    ]),
    lock: "pnpm-lock.yaml",
  },
  npm: {
    sub: new Set([
      "add",
      "install",
      "i",
      "in",
      "ins",
      "isntall",
      "uninstall",
      "unlink",
      "remove",
      "rm",
      "r",
      "un",
      "update",
      "up",
      "upgrade",
      "ci",
      "dedupe",
      "ddp",
      "prune",
      "link",
      "ln",
    ]),
    lock: "package-lock.json",
  },
  yarn: {
    sub: new Set(["add", "remove", "install", "up", "upgrade", "dedupe", "import", "link", "unlink"]),
    lock: "yarn.lock",
  },
  bun: { sub: new Set(["add", "remove", "rm", "install", "i", "update", "link", "unlink"]), lock: "bun.lock" },
};

/** Package-manager verbs whose argument is another command; the inner command is classified instead. */
const PM_EXEC_VERBS = new Set(["exec", "dlx", "x"]);

/**
 * Cut here-doc bodies (`<<EOF … EOF`, `<<-'EOF'`, `<<"EOF"`) out of a command so their text is
 * not read as shell. The `<<EOF` operator and the rest of its line stay, so a trailing `> file`
 * on that line is still seen.
 * @param {string} command
 */
export function stripHeredocs(command) {
  const opener = /(?<!<)<<(?!<)-?\s*(["']?)([A-Za-z_][\w.-]*)\1/g;
  let out = "";
  let pos = 0;
  let match;
  while ((match = opener.exec(command))) {
    const lineEnd = command.indexOf("\n", match.index + match[0].length);
    if (lineEnd === -1) break;
    const bodyStart = lineEnd + 1;
    const terminator = new RegExp(`^[ \\t]*${match[2].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ \\t]*\\r?$`, "m");
    const found = terminator.exec(command.slice(bodyStart));
    const bodyEnd = found ? bodyStart + found.index + found[0].length : command.length;
    out += command.slice(pos, bodyStart);
    pos = bodyEnd;
    opener.lastIndex = bodyEnd;
  }
  return out + command.slice(pos);
}

/**
 * Split a command into words and operators. Quotes and escapes follow POSIX sh, or PowerShell
 * (backtick escape, `@'…'@` here-strings) when asked. Redirect operators come out as
 * `>`, `>>`, `<`, `<<`, `<<<`; a descriptor duplication (`2>&1`, `>&2`) comes out as `dup` with
 * no target. Command separators (`;`, `&&`, `||`, `|`, newline, parentheses, backticks) come out
 * as their own operators.
 * @param {string} command
 * @param {{ powershell?: boolean }} [options]
 * @returns {Array<{ word: string, quoted: boolean } | { op: string }>}
 */
export function tokenizeShell(command, { powershell = false } = {}) {
  const tokens = [];
  const length = command.length;
  let word = null;
  const grow = (text, quoted) => {
    word ??= { value: "", quoted: false };
    word.value += text;
    if (quoted) word.quoted = true;
  };
  const flush = () => {
    if (word) tokens.push({ word: word.value, quoted: word.quoted });
    word = null;
  };
  const op = (value) => {
    flush();
    tokens.push({ op: value });
  };
  const escape = powershell ? "`" : "\\";

  let i = 0;
  while (i < length) {
    const ch = command[i];
    const next = command[i + 1];

    if (ch === "#" && word === null) {
      const eol = command.indexOf("\n", i);
      i = eol === -1 ? length : eol;
      continue;
    }
    // PowerShell here-strings: @'…'@ and @"…"@ (the closer must start a line).
    if (ch === "@" && (next === "'" || next === '"') && /^\r?\n/.test(command.slice(i + 2, i + 4))) {
      const close = command.indexOf(`\n${next}@`, i + 2);
      grow(close === -1 ? command.slice(i + 2) : command.slice(i + 2, close), true);
      i = close === -1 ? length : close + 3;
      continue;
    }
    if (ch === "'") {
      const close = command.indexOf("'", i + 1);
      grow(close === -1 ? command.slice(i + 1) : command.slice(i + 1, close), true);
      i = close === -1 ? length : close + 1;
      continue;
    }
    if (ch === '"') {
      let text = "";
      i += 1;
      while (i < length && command[i] !== '"') {
        const isEscape = command[i] === escape && i + 1 < length && (powershell || '"\\$`\n'.includes(command[i + 1]));
        if (isEscape) {
          if (command[i + 1] !== "\n") text += command[i + 1];
          i += 2;
        } else {
          text += command[i];
          i += 1;
        }
      }
      grow(text, true);
      i += 1;
      continue;
    }
    if (ch === escape && i + 1 < length) {
      if (next !== "\n" && next !== "\r") grow(next, true);
      i += 2;
      continue;
    }
    if (ch === "`" && !powershell) {
      op("(");
      i += 1;
      continue;
    }
    if (ch === "\n") {
      op(";");
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      flush();
      i += 1;
      continue;
    }
    if (ch === "&" && next === "&") {
      op("&&");
      i += 2;
      continue;
    }
    if (ch === "|" && next === "|") {
      op("||");
      i += 2;
      continue;
    }
    if (ch === "|") {
      op("|");
      i += next === "&" ? 2 : 1;
      continue;
    }
    if (ch === ";") {
      op(";");
      i += 1;
      continue;
    }
    if (ch === "(" || ch === ")") {
      op(ch);
      i += 1;
      continue;
    }
    if (ch === "&" && next !== ">") {
      op(";");
      i += 1;
      continue;
    }
    if (ch === ">" || ch === "<" || ch === "&") {
      // A bare unquoted number glued to the operator is a descriptor (`2>`), not a word.
      if (word && !word.quoted && /^\d+$/.test(word.value)) word = null;
      flush();
      let j = ch === "&" ? i + 1 : i;
      let kind = command[j];
      j += 1;
      if (command[j] === kind) {
        kind += kind;
        j += 1;
      }
      if (kind === "<<" && command[j] === "<") {
        kind = "<<<";
        j += 1;
      }
      if (command[j] === "|") j += 1;
      if (command[j] === "&") {
        j += 1;
        while (j < length && /[\d-]/.test(command[j])) j += 1;
        tokens.push({ op: "dup" });
      } else {
        tokens.push({ op: kind });
      }
      i = j;
      continue;
    }
    grow(ch, false);
    i += 1;
  }
  flush();
  return tokens;
}

const SEPARATORS = new Set(["&&", "||", "|", ";", "(", ")"]);

/**
 * Group tokens into simple commands: the words of each, plus the words that follow an output
 * redirect. Input redirects and here-doc delimiters are dropped.
 * @param {ReturnType<typeof tokenizeShell>} tokens
 * @returns {Array<{ words: string[], redirects: string[] }>}
 */
export function simpleCommands(tokens) {
  const result = [];
  let current = { words: [], quoted: [], redirects: [] };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if ("op" in token) {
      if (SEPARATORS.has(token.op)) {
        if (current.words.length || current.redirects.length) result.push(current);
        current = { words: [], quoted: [], redirects: [] };
      } else if (token.op === ">" || token.op === ">>") {
        const target = tokens[i + 1];
        if (target && "word" in target) {
          current.redirects.push(target.word);
          i += 1;
        }
      } else if (token.op === "<" || token.op === "<<" || token.op === "<<<") {
        if (tokens[i + 1] && "word" in tokens[i + 1]) i += 1;
      }
      continue;
    }
    current.words.push(token.word);
    current.quoted.push(token.quoted);
  }
  if (current.words.length || current.redirects.length) result.push(current);
  return result;
}

/** Command word without directory, Windows extension or case. */
export function commandName(word) {
  return basename(word.replace(/\\/g, "/"))
    .replace(/\.(exe|cmd|bat|ps1)$/i, "")
    .toLowerCase();
}

/** Wrappers that run a package binary: what it writes is unknown unless a handler knows the binary. */
const PACKAGE_RUNNERS = new Set(["npx", "pnpx", "bunx"]);

/**
 * Drop leading environment assignments, loop and condition keywords, wrapper words and
 * `npx`/`pnpm exec`/`xargs` prefixes so the real command is first. Returns the remaining words;
 * after `xargs`, the operands it would read from stdin are `XARGS_OPERAND`. `runner` is true when
 * a package runner (`npx`, `pnpm exec`, `yarn dlx`, …) was unwrapped on the way.
 * @param {string[]} words
 * @returns {{ words: string[], runner: boolean }}
 */
export function unwrap(words) {
  let rest = words;
  let runner = false;
  for (;;) {
    while (rest.length && /^[A-Za-z_]\w*=/.test(rest[0])) rest = rest.slice(1);
    if (rest.length === 0) return { words: rest, runner };
    const step = unwrapOnce(rest);
    if (step.done) return { words: step.words, runner };
    if (step.runner || PACKAGE_RUNNERS.has(commandName(rest[0]))) runner = true;
    rest = step.words;
  }
}

/**
 * One layer of `unwrap`: the words after the leading wrapper, or `done` when the first word is
 * the real command.
 * @param {string[]} rest
 * @returns {{ words: string[], done: boolean }}
 */
function unwrapOnce(rest) {
  const name = commandName(rest[0]);
  if (WRAPPERS.has(name) || KEYWORDS.has(rest[0])) return { words: dropWrapper(name, rest), done: false };
  // `timeout [-s SIG] [-k DUR] DURATION cmd …`: the duration is no command.
  if (name === "timeout") {
    const at = skipOptions(rest, /^(-s|--signal|-k|--kill-after)$/);
    return { words: rest.slice(at + 1), done: false };
  }
  if (name === "xargs") return unwrapXargs(rest);
  if (name === "npx") return { words: rest.slice(skipOptions(rest, /^(-p|--package|-c|--call)$/)), done: false };
  if (name in DEPENDENCY_SUBCOMMANDS) return unwrapPackageManager(rest);
  return { words: rest, done: true };
}

function dropWrapper(name, rest) {
  // `rtk bypass <cmd>` (and its deprecated alias `rtk proxy`) runs `<cmd>` unfiltered; read as a
  // command named `bypass`, a script it ran went unattributed.
  return name === "rtk" && (rest[1] === "bypass" || rest[1] === "proxy") ? rest.slice(2) : rest.slice(1);
}

/** Index of the first word after the leading options; an option matching `valueOption` takes the next word. */
function skipOptions(rest, valueOption) {
  let i = 1;
  while (i < rest.length && rest[i].startsWith("-")) {
    i += valueOption.test(rest[i]) && !rest[i].includes("=") ? 2 : 1;
  }
  return i;
}

/** `xargs` options: where its command starts and the `-I` replace string, if any. */
function xargsOptions(rest) {
  let i = 1;
  let replace = null;
  while (i < rest.length && rest[i].startsWith("-")) {
    const option = rest[i];
    if (/^-I.|^--replace=/.test(option)) replace = option.replace(/^-I|^--replace=/, "");
    else if (option === "-I") replace = rest[++i];
    else if (/^(-[nPLdEsa]|--max-args|--max-procs|--max-lines|--delimiter|--arg-file|--eof)$/.test(option)) i += 1;
    i += 1;
  }
  return { start: i, replace };
}

function unwrapXargs(rest) {
  const { start, replace } = xargsOptions(rest);
  const inner = rest.slice(start);
  if (inner.length === 0) return { words: inner, done: true };
  const words = replace
    ? inner.map((word) => (word.includes(replace) ? word.replaceAll(replace, XARGS_OPERAND) : word))
    : [...inner, XARGS_OPERAND];
  return { words, done: false };
}

/** `pnpm exec <cmd>` and the like run `<cmd>`; any other subcommand is the command itself. */
function unwrapPackageManager(rest) {
  const i = skipOptions(rest, /^(--filter|-F|-C|--dir|--prefix|-w|--workspace)$/);
  if (i < rest.length && PM_EXEC_VERBS.has(rest[i])) {
    const words = rest.slice(i + 1);
    return { words: words[0] === "--" ? words.slice(1) : words, done: false, runner: true };
  }
  return { words: [rest[0], ...rest.slice(i)], done: true };
}

/**
 * The simple commands of a shell command line, each as its words with leading assignments,
 * wrappers (`sudo`, `rtk`, `env`, …) and package runners unwrapped, so the real command is first.
 * Here-doc bodies are cut first. For guards that look at what runs (`pkill`, `git push --force`).
 * @param {string} command @param {{ powershell?: boolean }} [options]
 * @returns {string[][]}
 */
export function shellCommandWords(command, { powershell = false } = {}) {
  return simpleCommands(tokenizeShell(stripHeredocs(command), { powershell }))
    .map((simple) => unwrap(simple.words).words)
    .filter((words) => words.length > 0);
}
