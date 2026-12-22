# agent-kit

[English](README.md) · **Українська**

Плагіни Claude Code для розробки за специфікацією: робочі елементи SDLC, журнал сесій (ledger),
сесії у worktree і спільні хуки. Одне джерело, встановлене в кожен проєкт: покращення одразу
доходить усюди, а не копіюється з репозиторію в репозиторій.

> **Статус: у роботі.** Випускається на тезі `stable` з 2026-11-10; кожен реліз описано в
> [CHANGELOG](CHANGELOG.md) (англійською), а шлях набору — в [Еволюції](docs/evolution.uk.md).

## Як усе поєднано

```mermaid
flowchart TB
  subgraph base["agent-kit — цей репозиторій, публічний"]
    core
    sdlc
    session
    svelte
    python
    webext["web-ext"]
    styles
  end
  subgraph overlay["Набір-надбудова — необов'язковий, часто приватний"]
    org["плагін групи: правила, доменні скіли,<br/>пакет інструментів, CI"]
  end
  subgraph project["Репозиторій проєкту"]
    manifest["kit.json + .claude/settings.json"]
    own["доменні скіли, ADR, записи журналу"]
  end
  overlay -- залежить від --> base
  project -- вмикає --> base
  project -- вмикає --> overlay

  classDef kit fill:#ede9fe,stroke:#7c3aed,stroke-width:2px,color:#111827
  classDef over fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#111827
  classDef proj fill:#dbeafe,stroke:#2563eb,stroke-width:2px,color:#111827
  class core,sdlc,session,svelte,python,webext,styles kit
  class org over
  class manifest,own proj
```

- Фіолетовий: плагіни agent-kit
- Бурштиновий: набір-надбудова
- Синій: власні файли проєкту

Три шари, у кожного один власник:

| ID | Шар | Містить | Змінюється, коли |
| --- | --- | --- | --- |
| 1 | **agent-kit** (цей репозиторій) | Те, що потрібно кожному проєкту: процес SDLC, журнал сесій, загальні правила й хуки | Будь-який проєкт знаходить прогалину в спільному процесі |
| 2 | **Набір-надбудова** | Спільне для групи проєктів: власні правила, доменні скіли, CI | Змінюються домовленості цієї групи |
| 3 | **Проєкт** | `kit.json` (шляхи, команди, параметри) і власні доменні знання | Зміна стосується лише цього проєкту |

## Плагіни

| ID | Плагін | Що дає | Потребує |
| --- | --- | --- | --- |
| 1 | `core` | Правила виводу в чат і роботи з оболонкою (діаграми Mermaid у чаті через скіл `diagrams`, текстові позначки статусу), агенти перевірок і пошуку, `/check`, `/sweep`, `/dev`, `/change-review`, `/repo-audit`, хуки редагування й оболонки, `kit doctor`, `/kit-adopt`, `/kit-inventory` | — |
| 2 | `sdlc` | `/sdlc:intent`, `/sdlc:plan`, `/sdlc:build`, `/sdlc:finish`, `/sdlc:status`; агенти спрощення і перевірки | `core`; використовує `session`, якщо ввімкнено |
| 3 | `session` | Журнал сесій, `/handoff`, `/close-out`, `/close-siblings`, `/backlog`, `/git`, `/ui-fixes`, процес worktree, скрипт коміту | `core` |
| 4 | `svelte` | Домовленості для Svelte 5 (руни), Vitest і доступності | `core` |
| 5 | `python` | Домовленості для Python | `core` |
| 6 | `styles` | Стилі виводу, які вмикають свідомо: `styles:discussion`, партнер для обговорення, що займає позицію й закінчує рішенням keep, defer або drop, і `styles:partner`, той самий з характером | — |
| 7 | `web-ext` | Браузерні розширення на Manifest V3: правила платформи, налагодження під час роботи й інтерфейс розширення | `core` |

## Швидкий старт

```bash
claude plugin marketplace add 3meyc/agent-kit#stable; claude plugin install sdlc@agent-kit
```

Далі додайте `kit.json` у корінь проєкту — див. [Використання набору](docs/using.uk.md).

## Документація

| ID | Документ | Прочитайте, щоб |
| --- | --- | --- |
| 1 | [Архітектура](docs/architecture.uk.md) | Побачити шари, залежності плагінів, `kit.json` і канали релізів |
| 2 | [Використання набору](docs/using.uk.md) | Встановити, налаштувати проєкт, отримувати оновлення |
| 3 | [Зміни в наборі](docs/changing.uk.md) | Покращити скіл чи процес під час роботи над проєктом, перевірити й випустити |
| 4 | [Еволюція](docs/evolution.uk.md) | Дізнатися, навіщо набір, етапи, журнал релізів |

## Ліцензія

[MIT](LICENSE)
