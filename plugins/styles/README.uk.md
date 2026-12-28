# styles

[English](README.md) · **Українська**

Стилі виводу, які вмикають свідомо. Увімкнений плагін лише робить свої стилі доступними: жоден
із них не вмикається сам, тож проєкт або користувач обирає стиль навмисно. Інших плагінів кіта
не потребує.

## Встановлення

Коли маркетплейс `agent-kit` уже додано (див. [кореневий README](../../README.uk.md)):

```bash
claude plugin install styles@agent-kit --scope user
```

## Стилі

| ID | Стиль | Обирати як | Що робить |
| --- | --- | --- | --- |
| 1 | `discussion` | `styles:discussion` | Партнер для обговорення. Обговорення — режим за замовчуванням, якщо користувач не назвав файли для змін і не попросив саму роботу; обговорення закінчується рішенням keep, defer або drop; спершу власна позиція; деталі лише тоді, коли вони змінюють рішення; стислість у відповіді, ніколи в перевірці; невпевненість одним рядком. Несе домовленість про розмітку в чаті: `_text_` — іронія, `~~text~~` — натяк між рядків. Зберігає інструкції Claude Code щодо коду (`keep-coding-instructions: true`) |
| 2 | `partner` | `styles:partner` | Той самий партнер, але з характером: колега за кавою, трохи зухвалий, з гумором, коли момент його приносить, а після довгої роботи — кілька коротких абзаців власної думки перед списками будь-якого звіту. Усе інше — `discussion` слово в слово |

Оберіть один: обидва вмикають свідомо, і ввімкнений плагін не вмикає жодного.

## Як пов'язані два стилі

`partner` — джерело; `discussion` виводиться з нього без характеру. Це крок збирання, як і
вендорені копії: `npm run vendor` читає [output-styles/partner.md](output-styles/partner.md) і
накладку [scripts/styles/discussion.overlay.md](../../scripts/styles/discussion.overlay.md) та
пише [output-styles/discussion.md](output-styles/discussion.md). Накладка називає лише частини,
що відрізняються (frontmatter, заголовок, вступ, пункти 3.1, 3.2, 3.3 і 3.7 розділу Voice,
приклади E2 і E6); кожна інша частина копіюється слово в слово й перенумеровується. `npm run check`
падає, коли `discussion.md` застарів, а `tests/styles.derive.test.mjs` — коли спільна частина
відрізняється. Тож правте `partner.md` і запускайте `npm run vendor`; `discussion.md` не правте
ніколи.

## Як увімкнути

| ID | Хто | Що зробити |
| --- | --- | --- |
| 1 | Один користувач, ця сесія | `/output-style styles:discussion` (або `styles:partner`) |
| 2 | Один користувач, усі проєкти | `"outputStyle": "styles:discussion"` (або `"styles:partner"`) у `~/.claude/settings.json` |
| 3 | Увесь проєкт | Увімкнути плагін і задати стиль у закоміченому `.claude/settings.json` (нижче). Налаштування проєкту переважає власний `outputStyle` користувача |

```json
{
  "enabledPlugins": { "styles@agent-kit": true },
  "outputStyle": "styles:discussion"
}
```

Щоб вимкнути, приберіть `outputStyle` або оберіть інший стиль через `/output-style`. Плагін не
задає `force-for-plugin`, тож його ввімкнення ніколи не перебиває стиль, який хтось обрав.

### Від приватної копії до стилю плагіна

Користувач, що тримав власну копію такого стилю, скажімо `~/.claude/output-styles/partner.md`,
після ввімкнення плагіна має два стилі: свій під власною назвою і плагіновий як
`styles:partner`. Жоден не затіняє інший, бо назва плагінового має префікс `styles:`. Щоб
перейти:

1. Задайте `"outputStyle": "styles:partner"` у `~/.claude/settings.json` (або оберіть його через
   `/output-style`). Просте `"partner"` і далі обирає приватний файл.
2. Перенесіть приватний файл із `~/.claude/output-styles/` (або видаліть), щоб у виборі був один
   partner, а не два.
3. Почніть нову сесію: стиль читається на старті сесії.

Перевірено на Claude Code 2.1.353: безголовий запуск із завантаженим плагіном styles і наявним
приватним стилем `Partner` надрукував `# Output Style: styles:partner` для `styles:partner` і
`# Output Style: Partner` для `"Partner"` та для `"partner"`. Документація каже, що назва стилю —
це його `name` у frontmatter, а інакше назва файлу, і мовчить про стилі плагіна й користувача з
однією назвою, тож те, що проста назва збігається без огляду на регістр, —
_(не перевірено: побачено, не задокументовано)_.

## Як працюють стилі плагінів

Досліджено для #60 на Claude Code 2.1.322.

| ID | Питання | Відповідь | Джерело |
| --- | --- | --- | --- |
| 1 | Чи може плагін постачати стиль виводу? | Так: Markdown-файли з frontmatter у `output-styles/` у корені плагіна або шляхи з поля `outputStyles` маніфесту, яке замінює цей пошук | [Plugins reference](https://code.claude.com/docs/en/plugins-reference), [Output styles](https://code.claude.com/docs/en/output-styles) |
| 2 | Як він називається? | `<plugin>:<name>`, тут `styles:discussion`, і в `/output-style`, і в налаштуванні `outputStyle` | Документація вище; безголовий запуск `claude -p --plugin-dir plugins/styles` надрукував `# Output Style: styles:discussion` |
| 3 | Чи може плагін сам увімкнути свій стиль? | Так, через `force-for-plugin: true` у frontmatter стилю, що перебиває `outputStyle` користувача. Тут не використано: плагін вмикають свідомо | [Output styles](https://code.claude.com/docs/en/output-styles), Frontmatter reference |
| 4 | Чи обирає його `.claude/settings.json` проєкту? | Так, і він переважає `outputStyle` з `~/.claude/settings.json` | Тест: тека, чий `.claude/settings.json` задає `styles:discussion`, налаштування користувача з іншим стилем і безголовий запуск, що надрукував `styles:discussion` |
| 5 | Чи отримує власний стиль нагадування на кожному ході, як вбудовані? | Так, і стиль плагіна теж: після кожного результату інструмента модель бачить "styles:discussion output style is active. Remember to follow the specific guidelines for this style." Тому плагіну не потрібен хук-нагадування UserPromptSubmit. Документація про це нагадування мовчить, тож наступна версія Claude Code може його змінити | Тест: безголовий запуск із `--settings '{"outputStyle":"styles:discussion"}'`, який виконав одну shell-команду й процитував кожне побачене нагадування |
| 6 | Що робить `keep-coding-instructions`? | Для власних стилів за замовчуванням `false`: стиль тоді замінює інструкції Claude Code щодо розробки ПЗ. `true` їх зберігає й змінює лише те, як Claude розмовляє | [Output styles](https://code.claude.com/docs/en/output-styles) |

_(не перевірено: чи доходить нагадування до форкнутих субагентів; документація каже, що стиль
діє в основній розмові та форках, але не в інших субагентах.)_
