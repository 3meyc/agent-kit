// Derives one output style from another: `discussion` from `partner` in the styles plugin. The
// source is parsed into parts with stable ids (frontmatter, title, intro, `3.2` for item 2 of
// section 3, `E4` for example 4); an overlay (scripts/styles/<name>.overlay.md, format in its
// header) replaces or drops some of them, and every other part is copied word for word. Used by
// scripts/vendor-shared.mjs, which writes the derived file and checks it is current.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The derived styles: `[source, overlay, target]`, repo-relative. */
export const DERIVED_STYLES = [
  ["plugins/styles/output-styles/partner.md", "scripts/styles/discussion.overlay.md", "plugins/styles/output-styles/discussion.md"],
];

/**
 * Splits a style into `{ frontmatter, title, intro, sections }`. A section is
 * `{ number, heading, blocks }`; a block is `{ id, lines }` (`id` null for text between items,
 * `"3.2"` for a numbered item, `"E4"` for an example under `### E4.`).
 */
export function parseStyle(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) throw new Error("style: no frontmatter");
  const lines = text.slice(match[0].length).replace(/\n+$/, "").split("\n");
  let i = 0;
  while (lines[i] === "") i += 1;
  if (!lines[i]?.startsWith("# ")) throw new Error("style: no `# ` title after the frontmatter");
  const title = lines[i];
  i += 1;
  const intro = [];
  while (i < lines.length && !lines[i].startsWith("## ")) intro.push(lines[i++]);
  const sections = [];
  for (; i < lines.length; i += 1) {
    const line = lines[i];
    const heading = /^## (\d+)\. /.exec(line);
    if (heading) {
      sections.push({ number: heading[1], heading: line, blocks: [] });
      continue;
    }
    const section = sections.at(-1);
    if (!section) throw new Error(`style: text before the first numbered section: ${line}`);
    const item = /^(\d+)\. /.exec(line);
    const example = /^### (E\d+)\. /.exec(line);
    const last = section.blocks.at(-1);
    if (item) section.blocks.push({ id: `${section.number}.${item[1]}`, lines: [line] });
    else if (example) section.blocks.push({ id: example[1], lines: [line] });
    // Indented and blank lines continue an item; inside an example everything does.
    else if (last?.id && (/^E/.test(last.id) || line === "" || /^\s/.test(line))) last.lines.push(line);
    else if (last && !last.id) last.lines.push(line);
    else section.blocks.push({ id: null, lines: [line] });
  }
  for (const section of sections) {
    // Trailing blank lines of an item belong to the gap after it, not to the item.
    for (let b = 0; b < section.blocks.length; b += 1) {
      const block = section.blocks[b];
      if (!block.id || /^E/.test(block.id)) continue;
      const tail = [];
      while (block.lines.length > 1 && block.lines.at(-1) === "") tail.push(block.lines.pop());
      if (tail.length) section.blocks.splice(b + 1, 0, { id: null, lines: tail });
    }
  }
  return { frontmatter: match[1], title, intro, sections };
}

/** Reads an overlay: `{ frontmatter, title, intro, drop: Set, replace: Map<id, text> }`. */
export function parseOverlay(text) {
  const body = text.replace(/^<!--[\s\S]*?-->\n/, "");
  const parts = {};
  let name = null;
  for (const line of body.split("\n")) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      name = heading[1].trim();
      parts[name] = [];
    } else if (name) parts[name].push(line);
  }
  const trim = (rows) => (rows ?? []).join("\n").replace(/^\n+|\n+$/g, "");
  const replace = new Map();
  for (const [key, rows] of Object.entries(parts)) {
    const id = /^replace (\S+)$/.exec(key)?.[1];
    if (id) replace.set(id, trim(rows));
  }
  const drop = new Set(trim(parts.drop).split(",").map((s) => s.trim()).filter(Boolean));
  return { frontmatter: trim(parts.frontmatter), title: trim(parts.title), intro: trim(parts.intro), drop, replace };
}

/** The ids a style has, in order: `3.2`, `E4` … */
export const styleIds = (style) => style.sections.flatMap((s) => s.blocks.map((b) => b.id).filter(Boolean));

/** Applies an overlay to a source style's text; throws when the overlay names an id the source lacks. */
export function deriveStyle(sourceText, overlayText) {
  const style = parseStyle(sourceText);
  const overlay = parseOverlay(overlayText);
  const ids = new Set(styleIds(style));
  for (const id of [...overlay.drop, ...overlay.replace.keys()]) {
    if (!ids.has(id)) throw new Error(`overlay names ${id}, which the source style does not have`);
  }
  const out = [`---\n${overlay.frontmatter || style.frontmatter}\n---`, "", overlay.title || style.title];
  out.push(...(overlay.intro ? ["", overlay.intro, ""] : style.intro));
  let example = 0;
  for (const section of style.sections) {
    out.push(section.heading);
    let item = 0;
    let skipGap = false;
    for (const [b, block] of section.blocks.entries()) {
      if (!block.id) {
        // A dropped item takes the gap after it, except the section's last gap.
        if (!skipGap || b === section.blocks.length - 1) out.push(...block.lines);
        skipGap = false;
        continue;
      }
      if (overlay.drop.has(block.id)) {
        skipGap = true;
        continue;
      }
      skipGap = false;
      let lines = block.lines;
      if (overlay.replace.has(block.id)) {
        const text = overlay.replace.get(block.id);
        // An example keeps its heading and the blank line before the next one; an item gets its
        // number back below.
        lines = /^E/.test(block.id) ? [lines[0], "", text, ""] : [`0. ${text}`];
      }
      if (/^E/.test(block.id)) {
        example += 1;
        lines = [lines[0].replace(/^### E\d+\./, `### E${example}.`), ...lines.slice(1)];
      } else {
        item += 1;
        lines = [lines[0].replace(/^\d+\./, `${item}.`), ...lines.slice(1)];
      }
      out.push(...lines);
    }
  }
  return `${out.join("\n").replace(/\n+$/, "")}\n`;
}

/** `[source, target, wanted content]` for each derived style, for vendor-shared.mjs. */
export function derivedStyleCopies() {
  return DERIVED_STYLES.map(([source, overlay, target]) => [
    source,
    target,
    deriveStyle(readFileSync(join(root, source), "utf8"), readFileSync(join(root, overlay), "utf8")),
  ]);
}
