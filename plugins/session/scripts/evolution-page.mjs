// One evolution page as `evolution` reads it: its front matter, diagram and Sources table, the
// structural lint of both (not Mermaid's own parser), and the version bump. Text in, text out.

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------------------------
// Reading a page

/** `YYYY-MM-DD` in local time. @param {Date} [date] */
export function today(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A front-matter value without YAML quotes. @param {string} value */
function unquote(value) {
  return value.trim().replace(/^(["'])(.*)\1$/, "$2");
}

/**
 * The parts of an evolution page the tools read.
 * @param {string} text
 */
export function parsePage(text) {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const head = clean.match(/^---\n([\s\S]*?)\n---\n/);
  /** @type {Record<string, string>} */
  const fields = {};
  for (const line of (head?.[1] ?? "").split("\n")) {
    const field = line.match(/^([a-z_]+):\s*(.*)$/);
    if (field && field[2].trim() !== "") fields[field[1]] = unquote(field[2]);
  }
  const body = head ? clean.slice(head[0].length) : clean;
  const mermaid = body.match(/```mermaid\n([\s\S]*?)```/)?.[1] ?? null;
  const lines = body.split("\n");
  const start = lines.findIndex((line) => /^## (Sources|Джерела)\s*$/.test(line.trim()));
  let sourcesRows = null;
  if (start !== -1) {
    const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
    const table = lines.slice(start + 1, end === -1 ? undefined : end).filter((line) => line.trim().startsWith("|"));
    sourcesRows = Math.max(0, table.length - 2);
  }
  const printable = [...body.matchAll(/\(([^()\s]*-v(\d+\.\d+\.\d+)\.pdf)\)/g)].map((m) => ({ link: m[1], version: m[2] }));
  return {
    hasFrontMatter: Boolean(head),
    id: fields.id ?? null,
    version: fields.version ?? null,
    lastVerified: fields.last_verified ?? null,
    title: body.match(/^# (.+)$/m)?.[1].trim() ?? null,
    mermaid,
    sourcesRows,
    printable,
  };
}

// ---------------------------------------------------------------------------------------------
// The diagram lint

const STATEMENT = /^(classDef|class|style|linkStyle|click|direction|accTitle|accDescr)\b/;
const ID = /[A-Za-z_][\w]*/g;

/** A line with its quoted text replaced by `""`, and how many quotes it had. @param {string} line */
function stripQuotes(line) {
  const quotes = (line.match(/"/g) ?? []).length;
  return { text: line.replace(/"[^"]*"/g, '""'), quotes };
}

/** Bracketed labels, `|edge labels|` and text on a link (`a -- text --> b`) removed. @param {string} text */
function stripLabels(text) {
  let out = text.replace(/\|[^|]*\|/g, " ").replace(/(^|\s)(--|==|-\.)\s(.+?)\s(-{2,}>?|={2,}>?|\.-+>?)(?=\s|$)/g, "$1$4");
  for (let i = 0; i < 4; i += 1) out = out.replace(/\[[^\[\]]*\]|\([^()]*\)|\{[^{}]*\}/g, " ");
  return out;
}

/** Whether a stripped line holds an edge. @param {string} text */
function hasEdge(text) {
  return /--|==|-\.|\.-|~~~/.test(text);
}

/**
 * A structural lint of a Mermaid flowchart: balanced quotes, brackets and `subgraph`/`end`, every
 * class used by a `class` line defined by a `classDef`, and every id an edge, `class` or `style`
 * line names defined somewhere (a typo there draws a new, unlabelled box). Errors break the
 * render; warnings draw something the author did not mean. Not Mermaid's parser.
 * @param {string} source The text inside the ```mermaid fence.
 * @returns {{ type: string | null, checked: boolean, ids: string[], findings: Array<{ level: "error" | "warn", message: string }> }}
 */
export function lintMermaid(source) {
  /** @type {Array<{ level: "error" | "warn", message: string }>} */
  const findings = [];
  const lines = source.split("\n");
  const first = lines.findIndex((line) => line.trim() !== "" && !line.trim().startsWith("%%"));
  const type = first === -1 ? null : lines[first].trim().split(/\s+/)[0];
  if (type === null) return { type, checked: false, ids: [], findings: [{ level: "error", message: "the diagram is empty" }] };
  if (type !== "flowchart" && type !== "graph") return { type, checked: false, ids: [], findings: [] };

  const defined = new Set();
  const classDefs = new Set();
  /** @type {Array<{ id: string, line: number, what: string }>} */
  const idRefs = [];
  /** @type {Array<{ name: string, line: number }>} */
  const classRefs = [];
  let depth = 0;

  lines.forEach((raw, index) => {
    const n = index + 1;
    const line = raw.trim();
    if (index <= first || line === "" || line.startsWith("%%")) return;
    const { text, quotes } = stripQuotes(line);
    if (quotes % 2 === 1) findings.push({ level: "error", message: `line ${n}: a quote is not closed` });
    if (/^subgraph\b/.test(text)) {
      depth += 1;
      const id = text.slice("subgraph".length).trim().match(/^[A-Za-z_]\w*/)?.[0];
      if (id) defined.add(id);
      return;
    }
    if (text === "end") {
      depth -= 1;
      if (depth < 0) {
        findings.push({ level: "error", message: `line ${n}: \`end\` without a \`subgraph\`` });
        depth = 0;
      }
      return;
    }
    const statement = text.match(STATEMENT)?.[1];
    if (statement === "classDef") {
      const name = text.split(/\s+/)[1];
      if (name) classDefs.add(name);
      return;
    }
    if (statement === "class") {
      const [, ids = "", name] = text.split(/\s+/);
      for (const id of ids.split(",").filter(Boolean)) idRefs.push({ id, line: n, what: "class" });
      if (name) classRefs.push({ name, line: n });
      return;
    }
    if (statement === "style" || statement === "click") {
      const id = text.split(/\s+/)[1];
      if (id) idRefs.push({ id, line: n, what: statement });
      return;
    }
    if (statement) return;
    for (const [open, close] of [["[", "]"], ["(", ")"], ["{", "}"]]) {
      const opened = text.split(open).length - 1;
      const closed = text.split(close).length - 1;
      if (opened !== closed) findings.push({ level: "error", message: `line ${n}: ${opened} \`${open}\` against ${closed} \`${close}\`` });
    }
    for (const match of text.matchAll(/([A-Za-z_]\w*)\s*(?=[\[\(\{])/g)) defined.add(match[1]);
    const bare = stripLabels(text);
    if (!hasEdge(bare)) {
      // A node on its own line (`a`, `a & b`) defines it.
      for (const id of bare.replace(/[^\w\s&]/g, " ").match(ID) ?? []) defined.add(id);
      return;
    }
    // `--o` and `--x` arrowheads leave an `o` or `x` behind; they are never taken for an id.
    for (const id of bare.replace(/[^\w\s&]/g, " ").match(ID) ?? []) {
      if (id !== "o" && id !== "x") idRefs.push({ id, line: n, what: "edge" });
    }
  });

  if (depth > 0) findings.push({ level: "error", message: `${depth} \`subgraph\` without its \`end\`` });
  for (const { name, line } of classRefs) {
    if (!classDefs.has(name)) findings.push({ level: "error", message: `line ${line}: class \`${name}\` has no \`classDef\`` });
  }
  const reported = new Set();
  for (const { id, line, what } of idRefs) {
    if (defined.has(id) || reported.has(id)) continue;
    reported.add(id);
    findings.push({ level: "warn", message: `line ${line}: \`${id}\` (${what}) is not defined with a label; a typo draws a new empty box` });
  }
  return { type, checked: true, ids: [...defined].sort(), findings };
}

/**
 * Findings for one page, and for its mirrors against it.
 * @param {string} text @param {Array<{ name: string, text: string }>} [mirrors]
 * @returns {Array<{ level: "error" | "warn", message: string }>}
 */
export function lintPage(text, mirrors = []) {
  const page = parsePage(text);
  /** @type {Array<{ level: "error" | "warn", message: string }>} */
  const findings = [];
  if (!page.hasFrontMatter) findings.push({ level: "error", message: "no front matter (`---` with `version:` and `last_verified:`)" });
  if (!page.version) findings.push({ level: "error", message: "no `version:` in the front matter" });
  else if (!SEMVER.test(page.version)) findings.push({ level: "error", message: `\`version: ${page.version}\` is not MAJOR.MINOR.PATCH` });
  if (!page.lastVerified) findings.push({ level: "error", message: "no `last_verified:` in the front matter" });
  else if (!ISO_DATE.test(page.lastVerified)) findings.push({ level: "error", message: `\`last_verified: ${page.lastVerified}\` is not YYYY-MM-DD` });
  for (const { link, version } of page.printable) {
    if (page.version && version !== page.version) findings.push({ level: "error", message: `the printable link ${link} names v${version}, the page is v${page.version}: run \`evolution bump\` or re-render` });
  }
  let ids = null;
  if (page.mermaid === null) findings.push({ level: "error", message: "no ```mermaid block" });
  else {
    const lint = lintMermaid(page.mermaid);
    ids = lint.checked ? lint.ids : null;
    if (!lint.checked && lint.type) findings.push({ level: "warn", message: `a \`${lint.type}\` diagram: its structure is not checked` });
    findings.push(...lint.findings);
  }
  if (page.sourcesRows === null) findings.push({ level: "warn", message: "no `## Sources` table: each box should name the commit or release it comes from" });
  for (const mirror of mirrors) {
    const other = parsePage(mirror.text);
    if (other.version !== page.version) findings.push({ level: "error", message: `${mirror.name} is v${other.version ?? "?"}, the page is v${page.version ?? "?"}` });
    if (other.lastVerified !== page.lastVerified) findings.push({ level: "warn", message: `${mirror.name} was last verified ${other.lastVerified ?? "never"}, the page ${page.lastVerified ?? "never"}` });
    if (other.mermaid === null) {
      findings.push({ level: "error", message: `${mirror.name} has no \`\`\`mermaid block` });
      continue;
    }
    const lint = lintMermaid(other.mermaid);
    for (const finding of lint.findings) findings.push({ level: finding.level, message: `${mirror.name}: ${finding.message}` });
    if (ids && lint.checked) {
      const theirs = new Set(lint.ids);
      const missing = ids.filter((id) => !theirs.has(id));
      const extra = lint.ids.filter((id) => !ids.includes(id));
      if (missing.length > 0) findings.push({ level: "error", message: `${mirror.name} lacks the boxes ${missing.join(", ")}` });
      if (extra.length > 0) findings.push({ level: "error", message: `${mirror.name} has boxes the page lacks: ${extra.join(", ")}` });
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------
// Bumping a page

/**
 * The next version: minor resets patch; patch adds one.
 * @param {string} version @param {"minor" | "patch"} level
 */
export function nextVersion(version, level) {
  const match = String(version).match(SEMVER);
  if (!match) throw new Error(`version ${version} is not MAJOR.MINOR.PATCH`);
  const [major, minor, patch] = match.slice(1).map(Number);
  return level === "patch" ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
}

/**
 * The page text with `version:` and `last_verified:` set and every printable link moved to the
 * new version. A field missing from the front matter is added.
 * @param {string} text @param {string} version @param {string} date
 */
export function applyBump(text, version, date) {
  const head = text.match(/^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---\r?\n)/);
  if (!head) throw new Error("the page has no front matter");
  let fields = head[2];
  const set = (name, value) => {
    const line = new RegExp(`^${name}:.*$`, "m");
    fields = line.test(fields) ? fields.replace(line, `${name}: ${value}`) : `${fields}\n${name}: ${value}`;
  };
  set("version", version);
  set("last_verified", date);
  const body = text.slice(head[0].length).replace(/(-v)\d+\.\d+\.\d+(\.pdf)/g, `$1${version}$2`);
  return `${head[1]}${fields}${head[3]}${body}`;
}
