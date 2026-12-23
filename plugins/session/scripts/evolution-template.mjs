// The pages `evolution init` writes: the English text, the Ukrainian one, and the English text with a
// language switch for any other mirror.

/** The two pages a project keeps, by kind. */
export const PAGES = Object.freeze({ process: "process-evolution.md", features: "features-evolution.md" });

const CLASS_DEFS = {
  process: [
    "  classDef agentConfig fill:#a5d8ff,stroke:#1c7ed6,color:#0b3f75",
    "  classDef tooling fill:#dee2e6,stroke:#495057,color:#212529",
    "  classDef ledger fill:#ffec99,stroke:#f08c00,color:#5c3d00",
    "  classDef sdlc fill:#d0bfff,stroke:#7048e8,color:#3b1f9e",
    "  classDef git fill:#96f2d7,stroke:#0ca678,color:#054d3b",
    "  classDef docs fill:#d8f5a2,stroke:#66a80f,color:#3a5f0b",
    "  classDef planned stroke-dasharray:5 5",
  ],
  features: [
    "  classDef feature fill:#a5d8ff,stroke:#1c7ed6,color:#0b3f75",
    "  classDef infrastructure fill:#dee2e6,stroke:#495057,color:#212529",
    "  classDef planned stroke-dasharray:5 5",
  ],
};

export const TEXT = {
  en: {
    process: {
      title: "How the way of working grew",
      intro:
        "The stages of how this project is built (agent rules and skills, hooks, CI, the work-item loop, docs rules) in the order they landed. Each box is one change; its Sources row names the commit. The features built over the same time: [features-evolution.md](features-evolution.md).",
      stage: "Stage 1: start",
      box: "[tooling] Project set up with agent-kit<br/>kit.json and the kit plugins",
      node: "Kit set up",
      source: "the commit that added `kit.json`",
      legend: [
        "**Stages** run top to bottom; boxes inside a stage are in commit order. When each landed is in the **When** column of the Sources table.",
        "**Tags and colors**: the `[tag]` that opens a box names the part of the workflow it changed, and its color follows the tag: **agent config** blue (rules, skills, agents, always-on context), **tooling** gray (hooks, MCP, scripts, CI), **ledger** yellow, **sdlc** violet (the work-item loop), **git** teal (branches, worktrees, landing), **docs** green (design rules, decision records, docs review). A dashed box is planned.",
        "Box text is the change, not the tool's whole feature list.",
      ],
    },
    features: {
      title: "How the features grew",
      intro:
        "The project's features in the order they landed, grouped by release. Each box is one feature or one release's worth of them; its Sources row names the commit or the CHANGELOG section. The way of working over the same time: [process-evolution.md](process-evolution.md).",
      stage: "Unreleased",
      box: "[infrastructure] Project start",
      node: "Project start",
      source: "the first commit",
      legend: [
        "**Releases** run top to bottom; boxes inside a release are in commit order. When each landed is in the **When** column of the Sources table.",
        "**Tags and colors**: the `[tag]` that opens a box names the product area; **feature** blue, **infrastructure** gray. Add a `classDef` per area the project needs. A dashed box is planned and turns solid once its work is on the base branch.",
        "Box text is what a user gets, not how it was built.",
      ],
    },
    legendHeading: "Legend",
    sourcesHeading: "Sources",
    columns: "| Node | When | Source |",
    switchLine: (name, langs) => `**English** · ${langs.map((lang) => `[${LANGUAGE_NAMES[lang] ?? lang}](${name.replace(/\.md$/, `.${lang}.md`)})`).join(" · ")}`,
  },
  uk: {
    process: {
      title: "Як зростав спосіб роботи",
      intro:
        "Етапи того, як будується цей проєкт (правила і скіли агента, хуки, CI, цикл робочих елементів, правила документації), у порядку, в якому вони з'являлися. Кожен блок — одна зміна; його рядок у «Джерелах» називає коміт. Функції, створені за той самий час: [features-evolution.uk.md](features-evolution.uk.md).",
      stage: "Етап 1: старт",
      box: "[tooling] Проєкт налаштовано з agent-kit<br/>kit.json і плагіни набору",
      node: "Kit set up",
      source: "коміт, що додав `kit.json`",
      legend: [
        "**Етапи** йдуть згори донизу; блоки всередині етапу — у порядку комітів. Коли з'явився кожен, видно в колонці **When** таблиці «Джерела».",
        "**Теги і кольори**: `[тег]` на початку блока називає частину процесу, яку він змінив, а колір відповідає тегу: **agent config** синій (правила, скіли, агенти, постійний контекст), **tooling** сірий (хуки, MCP, скрипти, CI), **ledger** жовтий, **sdlc** фіолетовий (цикл робочих елементів), **git** бірюзовий (гілки, worktree, злиття), **docs** зелений (правила дизайну, записи рішень, огляд документації). Пунктирний блок — запланований.",
        "Текст блока — це зміна, а не повний перелік можливостей інструмента.",
      ],
    },
    features: {
      title: "Як зростали функції",
      intro:
        "Функції проєкту в порядку появи, згруповані за релізами. Кожен блок — одна функція або набір функцій одного релізу; його рядок у «Джерелах» називає коміт або розділ CHANGELOG. Спосіб роботи за той самий час: [process-evolution.uk.md](process-evolution.uk.md).",
      stage: "Невипущене",
      box: "[infrastructure] Старт проєкту",
      node: "Project start",
      source: "перший коміт",
      legend: [
        "**Релізи** йдуть згори донизу; блоки всередині релізу — у порядку комітів. Коли з'явився кожен, видно в колонці **When** таблиці «Джерела».",
        "**Теги і кольори**: `[тег]` на початку блока називає частину продукту; **feature** синій, **infrastructure** сірий. Додайте `classDef` для кожної потрібної проєкту частини. Пунктирний блок — запланований; він стає суцільним, щойно його робота потрапила в базову гілку.",
        "Текст блока — це те, що отримує користувач, а не як це зроблено.",
      ],
    },
    legendHeading: "Легенда",
    sourcesHeading: "Джерела",
    columns: "| Node | When | Source |",
    switchLine: (name, langs, self) =>
      [`[English](${name})`, ...langs.map((lang) => (lang === self ? `**${LANGUAGE_NAMES[lang] ?? lang}**` : `[${LANGUAGE_NAMES[lang] ?? lang}](${name.replace(/\.md$/, `.${lang}.md`)})`))].join(" · "),
  },
};

const LANGUAGE_NAMES = { uk: "Українська", en: "English", de: "Deutsch", fr: "Français", es: "Español", pl: "Polski" };

/**
 * A new page, English or a mirror. A language without its own template gets the English text and
 * the switch line, to translate by hand.
 * @param {"process" | "features"} kind @param {string} date @param {string[]} langs Mirror languages.
 * @param {string | null} [lang] The mirror's language; null for the English page.
 */
export function template(kind, date, langs = [], lang = null) {
  const words = TEXT[lang ?? "en"] ?? TEXT.en;
  const text = words[kind];
  const name = PAGES[kind];
  const lines = ["---", `id: ${kind}-evolution`, "version: 1.0.0", `last_verified: ${date}`, "---", "", `# ${text.title}`, ""];
  if (langs.length > 0) {
    lines.push(lang === null ? TEXT.en.switchLine(name, langs) : TEXT.uk.switchLine(name, langs, lang), "");
  }
  const nodeId = kind === "process" ? "kitSetUp" : "projectStart";
  const stageId = kind === "process" ? "s1" : "unreleased";
  const firstClass = kind === "process" ? "tooling" : "infrastructure";
  lines.push(
    text.intro,
    "",
    "```mermaid",
    "flowchart TD",
    `  subgraph ${stageId}["${text.stage}"]`,
    `    ${nodeId}["${text.box}"]`,
    "  end",
    "",
    ...CLASS_DEFS[kind],
    `  class ${nodeId} ${firstClass}`,
    "```",
    "",
    `## ${words.legendHeading}`,
    "",
    ...text.legend.map((item, i) => `${i + 1}. ${item}`),
    "",
    `## ${words.sourcesHeading}`,
    "",
    words.columns,
    "| --- | --- | --- |",
    `| ${text.node} | ${date} | ${text.source} |`,
    "",
  );
  return lines.join("\n");
}
