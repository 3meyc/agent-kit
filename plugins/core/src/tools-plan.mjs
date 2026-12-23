// What `kit tools` would do for each tool at its pin, and the session-start note that says a tool is
// missing or off it, probed at most once a day.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { launcherPlan } from "./launcher.mjs";
import { expandHome, meetsPin, probeVersion, readTools } from "./tools-probe.mjs";

/** @typedef {import("./tools-probe.mjs").ToolSpec} ToolSpec */
/** @typedef {import("./tools-probe.mjs").Probe} Probe */
/** @typedef {import("./tools-probe.mjs").ToolStep} ToolStep */

export const TOOLS_COMMAND = "kit tools";

/**
 * The release asset for a tool's pin on `platform`/`arch`, or null when it has none. Pure.
 * @param {ToolSpec} spec @param {string} [platform] @param {string} [arch]
 */
export function releaseAsset(spec, platform = process.platform, arch = process.arch) {
  const named = spec.release?.assets[`${platform}-${arch}`];
  if (!spec.release || !named) return null;
  const asset = named.replaceAll("{pin}", spec.pin);
  const base = `https://github.com/${spec.release.repo}/releases/download/${spec.release.tag.replaceAll("{pin}", spec.pin)}`;
  return {
    asset,
    url: `${base}/${asset}`,
    checksumsUrl: `${base}/${spec.release.checksums.replaceAll("{pin}", spec.pin).replaceAll("{asset}", asset)}`,
    binary: platform === "win32" ? `${spec.release.binary}.exe` : spec.release.binary,
  };
}

/**
 * What each tool needs: keep (at its pin), a release download, its package command, or a manual
 * step. Pure apart from `probe`.
 * @param {Record<string, ToolSpec>} tools @param {(command: string[]) => Probe} probe
 * @param {string} [platform] @param {string} [arch]
 * @returns {ToolStep[]}
 */
export function planTools(tools, probe, platform = process.platform, arch = process.arch) {
  return Object.entries(tools).map(([name, spec]) => {
    const { found, version } = probe(spec.command);
    const now = found ? (version ?? "unknown version") : "missing";
    const pin = spec.pin;
    const floor = spec.minimum ? { minimum: spec.minimum } : {};
    if (found && meetsPin(spec, version)) return { name, action: "keep", now, pin, ...floor, detail: spec.minimum ? `${version} is ${spec.minimum} or later` : `${version} is the pin` };
    const release = releaseAsset(spec, platform, arch);
    if (release) return { name, action: "release", now, pin, ...floor, detail: `${now} -> ${pin}: download ${release.asset}, sha256-checked` };
    if (spec.install) return { name, action: "install", now, pin, ...floor, detail: `${now} -> ${pin}: ${spec.install.replaceAll("{pin}", pin)}` };
    return { name, action: "manual", now, pin, ...floor, detail: `${now} -> ${pin}: ${(spec.manual ?? "no install recipe").replaceAll("{pin}", pin)}` };
  });
}

/**
 * The one-line note for the session start: the tools that are missing or off their pin, and the
 * command that installs them; "" when all are at their pins. `launcher` adds the kit launcher
 * when it is missing or out of date (#76), and `foreign` names a `kit` the launcher did not write,
 * which `cachedToolsNote` passes once per version of that file. Pure.
 * @param {ToolStep[]} steps
 * @param {{ launcher?: "missing" | "out of date" | null; foreign?: string | null }} [extra]
 */
export function toolsNote(steps, { launcher = null, foreign = null } = {}) {
  const off = steps.filter((step) => step.action !== "keep");
  const items = off.map((step) => `${step.name} (${step.now === "missing" ? "missing" : `${step.now}, ${step.minimum ? `needs ${step.minimum}+` : `pin ${step.pin}`}`})`);
  if (launcher) items.push(`the kit launcher (${launcher}), which runs \`kit\` in the user's own terminal`);
  const parts = [];
  if (items.length > 0) {
    parts.push(`Off the kit's pins: ${items.join(", ")}. Offer \`/core:kit-tools\` once, and until it runs, name a missing tool rather than fall back to a weaker one (grep for rg);`);
  }
  if (foreign) {
    parts.push(`${foreign} is a \`kit\` the kit's launcher did not write. Tell the user once: if it is an old hand-made wrapper, removing it and running \`kit tools --only kit\` puts the launcher there, which follows every update;`);
  }
  if (parts.length === 0) return "";
  return `## agent-kit tools\n\n${parts.join(" ")} kit.json \`hooks.off: ["tools-check"]\` silences it.`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `toolsNote` for the session start, probed at most once a day: three version probes cost up to a
 * second on Windows. The cache holds the probed steps, keyed by the pins, so a kit update that
 * moves one probes again, and `kit tools` drops it after installing.
 * The launcher is read on every call (a few file reads, no process): a foreign `kit` is named once
 * per version of that file, remembered in the cache as `foreignSeen`.
 * @param {{ cacheFile: string | null; tools?: Record<string, ToolSpec>; probe?: (command: string[]) => Probe; now?: number; launcherDir?: string; platform?: string }} options
 */
export function cachedToolsNote({ cacheFile, tools = readTools(), probe = probeVersion, now = Date.now(), launcherDir = expandHome("~/.local/bin"), platform = process.platform }) {
  const key = JSON.stringify(Object.entries(tools).map(([name, spec]) => [name, spec.pin, spec.minimum ?? null]));
  /** @type {{ key?: string; at?: number; steps?: ToolStep[]; foreignSeen?: string | null }} */
  let cached = {};
  if (cacheFile) {
    try {
      cached = JSON.parse(readFileSync(cacheFile, "utf8"));
    } catch {
      // no cache yet, or a broken one: probe
    }
  }
  const fresh = cached.key === key && now - (cached.at ?? 0) < DAY_MS && Array.isArray(cached.steps);
  const steps = fresh ? /** @type {ToolStep[]} */ (cached.steps) : planTools(tools, probe);
  const plan = launcherPlan(launcherDir, platform);
  const launcher = plan.action === "write" ? (plan.missing ? "missing" : "out of date") : null;
  const foreignNew = plan.action === "foreign" && plan.fingerprint !== cached.foreignSeen;
  const note = toolsNote(steps, { launcher, foreign: foreignNew ? plan.foreign : null });
  const foreignSeen = plan.action === "foreign" ? plan.fingerprint : null;
  if (cacheFile && (!fresh || foreignSeen !== (cached.foreignSeen ?? null))) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify({ key, at: fresh ? cached.at : now, steps, foreignSeen }));
    } catch {
      // a read-only data folder only costs the next session another probe
    }
  }
  return note;
}

/** Where the session-start note is cached: beside the update check's cache, or null. @param {string | null} updateCacheFile */
export function toolsCacheFile(updateCacheFile) {
  return updateCacheFile ? join(dirname(updateCacheFile), "tools-check.json") : null;
}
