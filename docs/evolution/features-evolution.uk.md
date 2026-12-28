---
id: features-evolution
version: 1.17.0
last_verified: 2026-12-28
---

# Як зростали функції

[English](features-evolution.md) · **Українська**

Що плагіни набору дають проєкту, у порядку появи, згруповане за релізами `stable`. Кожен блок — одна функція або набір функцій одного релізу; його рядок у «Джерелах» називає розділ CHANGELOG. Спосіб роботи за той самий час: [process-evolution.uk.md](process-evolution.uk.md).

```mermaid
flowchart TD
  subgraph r1["1-й stable, 11-10"]
    firstPlugins["[infrastructure] П'ять плагінів із найкращих копій у проєктах<br/>стадії SDLC, журнал, worktree, постійні правила"]
  end
  subgraph r2["2-й stable, 11-10"]
    sweep["[core] /sweep, лінт з урахуванням worktree<br/>перевірка повідомлення перед кожним комітом"]
  end
  subgraph r3["3-й stable, 11-11"]
    remoteRef["[core] Перевірка версії читає віддалений ref<br/>без застарілого «актуально» з кешу"]
  end
  subgraph r4["4-й stable, 11-11"]
    userScope["[core] Плагіни лише в області користувача<br/>копії в області проєкту запускали старі набори"]
  end
  subgraph r5["5-й stable, 11-11"]
    ownSource["[core] Без хибного «відстає»<br/>для плагіна з власним джерелом"]
  end
  subgraph r6["6-й stable, 11-11"]
    strictDoctor["[core] kit doctor --strict у CI<br/>не пускає копії файлів набору"]
  end
  subgraph r7["7-й stable, 11-11"]
    machineDoctor["[core] Doctor перевіряє, що запускає машина<br/>правила запису в кожному брифі журналу"]
  end
  subgraph r8["8-й stable, 11-11"]
    ledgerTitle["[session] Назва запису, набрана вручну,<br/>більше не блокує коміти"]
  end
  subgraph r9["9-й stable, 11-11"]
    kitReleaseF["[core] kit release<br/>реліз набору одним перевіреним кроком"]
    evoPagesF["[session] Сторінки еволюції<br/>процес і функції, по діаграмі на кожну"]
    sdlcLessons["[sdlc] Уроки проєктів у стадіях<br/>спільний стан моделюється в плані"]
    kitReleaseF --> evoPagesF --> sdlcLessons
  end
  subgraph r10["10-й stable, 11-12"]
    kitDev["[core] kit dev<br/>спробувати зміну набору в проєкті"]
    autoClose["[session] Журнал закриває вирішені пункти Next"]
    gapIssuesF["[sdlc] Прогалини набору стають issue kit-gap"]
    kitDev --> autoClose --> gapIssuesF
  end
  subgraph r11["11-й stable, 11-12"]
    shortNames["[frameworks] Назви скілів без префікса плагіна<br/>/sdlc:plan, svelte:runes"]
    devBranch["[session] dev інтегрує, main — релізи"]
    shortNames --> devBranch
  end
  subgraph r12["12-й stable, 11-12"]
    changeReview["[core] /change-review і /repo-audit"]
    staleRemote["[session] worktree-flow stale-remote<br/>злиті гілки зникають з origin"]
    changeReview --> staleRemote
  end
  subgraph r13["13-й stable, 11-13"]
    auditLessons["[core] Аудити називають власника<br/>і шукають кожне місце з тим самим дефектом"]
  end
  subgraph r14["14-й stable, 11-14"]
    mainOnce["[session] Кроки на злитому дереві<br/>один раз у головній сесії"]
  end
  subgraph r15["15-й stable, 11-14"]
    backlog["[session] Статут, сортування і /backlog"]
    adoptInstall["[session] worktree adopt перевстановлює залежності"]
    backlog --> adoptInstall
  end
  subgraph r16["16-й stable, 11-16"]
    kitTools["[core] kit tools ставить rtk, CodeGraph, Fallow<br/>набір запускає їхні хуки"]
    oneLine["[core] Команди поспіль одним рядком"]
    kitTools --> oneLine
  end
  subgraph r17["17-й stable, 11-16"]
    gitDep["[infrastructure] Знову ставиться як git-залежність<br/>hooks:install, а не prepare"]
  end
  subgraph r18["18-й stable, 11-16"]
    dotfiles["[core] kit dotfiles<br/>ваш шар ~/.claude на кожній машині"]
  end
  subgraph r19["19-й stable, 11-20"]
    uiFixes["[session] /ui-fixes<br/>одна підсесія шліфування UI на область"]
    chatDiagrams["[core] Діаграми Mermaid і текстові позначки в чаті"]
    triageOpen["[session] Сортування за вердиктами, вердикт Open"]
    uiFixes --> chatDiagrams --> triageOpen
  end
  subgraph r20["20-й stable, 11-20"]
    docsCatch["[infrastructure] Документація наздоганяє 19-й stable<br/>кожна діаграма в кольорових групах"]
  end
  subgraph r21["21-й stable, 11-23"]
    parityIgnore["[core] Перевірка паритету docs пропускає шляхи<br/>тека сторінок лише українською проходить"]
  end
  subgraph r22["22-й stable, 11-30"]
    landingsGit["[session] Злиття перевіряються в git<br/>issues, які виправляє злиття, названі й закриті"]
    knownFacts["[core] Відомі факти питаємо одразу<br/>жодних інтерактивних команд із чату"]
    backlogRows["[session] Видалені рядки backlog лишаються видаленими<br/>конфлікт backlog зливається за рядками"]
    landingsGit --> knownFacts --> backlogRows
  end
  subgraph r23["23-й stable, 12-07"]
    winTests["[infrastructure] Тести проходять на Windows<br/>гілка CI на Windows блокує злиття"]
    flowMerge["[session] worktree-flow deps, merge і обережний adopt<br/>злиття в гілку, яку не відкрито в жодному worktree"]
    ledgerHolds["[session] Записи журналу тримаються<br/>інші репозиторії, бічні сесії, шляхи Windows, хід, що чекає"]
    discussionStyle["[styles] Стиль виводу для обговорення<br/>партнер для роздумів, за бажанням"]
    leanChat["[core] Лаконічніший чат<br/>одне значення на позначку, код CodeGraph лише на точну назву"]
    workingTogether["[session] Сесію завершує «Як нам працювалося»<br/>рядки від першої особи про співпрацю"]
    verifierPid["[sdlc] Верифікатор зупиняє лише свій процес<br/>жодної теми коміту до прийняття"]
    machineSetup["[core] kit tools додає ripgrep, kit dotfiles — ваші шляхи<br/>rtk, CodeGraph і Fallow на свіжих версіях"]
    rideAlongs["[core] kit release називає попутні зміни<br/>відкриті рядки backlog у пробному запуску"]
    smokeDist["[core] kit smoke-dist<br/>одна розпакована тека розширення для всіх worktree"]
    winTests --> flowMerge --> ledgerHolds --> discussionStyle --> leanChat
    leanChat --> workingTogether --> verifierPid --> machineSetup --> rideAlongs --> smokeDist
  end
  subgraph r24["24-й stable, 12-08"]
    appChat["[core] Правила чату пасують застосунку для комп'ютера<br/>кнопка Run на кожну команду, рядок статусу"]
    slimRecords["[sdlc] Легші записи елемента<br/>одне місце для рішення, наступні проходи верифікатора читають нову різницю"]
    mockGate["[sdlc] Макет для intent з вагомим UI<br/>проклікати одноразовий макет перед прийняттям"]
    appChat --> slimRecords --> mockGate
  end
  subgraph r25["25-й і 26-й stable, 12-08"]
    editGuard["[core] Файли набору й згенеровані файли під захистом<br/>редагування відхиляється з поясненням, куди йде зміна"]
    processStats["[sdlc] Числа процесу помісячно<br/>sdlc-kit stats; тест, закомічений спершу червоним, лишається як є"]
    yoursToCheck["[session] Перевірки, які можете зробити лише ви, виходять із вхідних<br/>сказані раз як незапущені; Open — вибір, лишений вам"]
    cleanup["[session] /session:cleanup<br/>завершені робочі дерева й злиті гілки, зайняті лишаються"]
    editGuard --> processStats --> yoursToCheck --> cleanup
  end
  subgraph r27["27-й stable, 12-11"]
    targetGate["[core] Пиши під бар'єр цілі<br/>код для суворішої цілі відповідає її лімітам з першого рядка"]
    gitlabForge["[session] Приземлення й очікування CI працюють на GitLab<br/>один модуль forge, forge-ci для запусків на обох платформах"]
    fewerStops["[session] Менше хибних зупинок на спільних шляхах<br/>бічна сесія і її господар, робота, що вже в базовій гілці"]
    parentPages["[session] Коміти тримаються свого власника<br/>правка backlog у підсесії відхиляється, злиття зберігає причини"]
    cacheGuard["[core] edit-guard охоплює кеш плагінів<br/>правка, яку стерло б оновлення, називає натомість репозиторій"]
    targetGate --> gitlabForge --> fewerStops --> parentPages --> cacheGuard
  end
  subgraph r29["28-й і 29-й stable, 12-11 → 12-12"]
    lintFinal["[core] Лінт після правки судить остаточний стан<br/>помилка між правками — це примітка, кінець ходу перевіряє знову"]
    worktreesRetire["[session] Робочі дерева відходять чисто<br/>злиті гілки видаляються будь-де, запис, який має база, відкидається, повторна тека має свій"]
    kitLauncher["[core] kit працює у вашому власному терміналі<br/>kit tools пропонує запускач, що йде за кожним оновленням"]
    webExt["[frameworks] web-ext для розширень Manifest V3<br/>правила платформи для розширення на будь-якому фреймворку"]
    lintFinal --> worktreesRetire --> kitLauncher --> webExt
  end
  subgraph r30["30-й stable, 12-14"]
    newPluginsF["[core] Початок сесії називає нові плагіни набору<br/>кожен один раз, з рядком, що їх встановлює"]
  end
  subgraph r31["31-й stable, 12-14"]
    triageLanes["[session] Сортування close-out у три смуги<br/>do now, log, decide; прийняте стартує одразу, у Next нічого не лишається"]
    backlogReview["[session] Рядки беклогу настають, а не спливають<br/>/backlog review питає знову; рядок logged не має дати"]
    triageLanes --> backlogReview
  end
  subgraph r32["32-й stable, 12-16"]
    worktreeWarn["[core] Сесія у worktree чує, що працює з набором зовнішньої копії<br/>перший рядок називає, що гілка вмикає й вимикає"]
    processGate["[session] Жодних підсесій, доки зміна процесу не потрапила на місце<br/>worktree-flow process-gate називає файли"]
    pluginFit["[core] Початок сесії називає плагін стеку, що не пасує<br/>з рядком, що вимикає його тут"]
    worktreeWarn --> processGate --> pluginFit
  end
  subgraph r33["33-й stable, 12-21"]
    checkRunnerF["[core] Перевірки за замовчуванням виконує check runner<br/>у чат потрапляє лише рядок pass/fail на крок і path:line кожної помилки"]
    claimsFollow["[session] Заявки й записи йдуть за розмовою<br/>форк зберігає власний запис, злита гілка звільняє свої заявки"]
    guardedGit["[session] /git пушить і створює гілки через захищені команди<br/>git-push-session і git-branch-session ніколи не форсують і не видаляють"]
    checkRunnerF --> claimsFollow --> guardedGit
  end
  subgraph r34["34-й stable, 12-22"]
    familyBriefs["[session] Підсесії знають свого власника і звітують йому<br/>бриф називає, куди йде робота, модель і хто чекає на результат"]
    ciProofF["[session] forge-ci proof дає доказ CI для коміту одним викликом<br/>кожне неуспішне завдання з причиною; ciProof звіряє рядок, що перевірку пройдено"]
    kitWritten["[session] Файли, які пише набір, не є роботою сесії<br/>вони більше не тримають злиття, а конфлікт індексу перебудовується"]
    siblingsSafe["[session] Сусідні підсесії пробують разом і не пускають до спільних файлів<br/>close-siblings integrate і захист файлів батьківської сесії"]
    familyBriefs --> ciProofF --> kitWritten --> siblingsSafe
  end
  subgraph r35["35-й stable, 12-22"]
    buildOwns["[session] Підсесія збирання веде свій пункт до кінця<br/>з вашої згоди зливає, пушить, чекає CI й закриває свої issue"]
    shellAsks["[core] Команди оболонки, що потребують вашої згоди, спершу питають<br/>завершення процесів за шаблоном чи примусовий пуш питає, коміт із секретом відхилено"]
    toolGaps["[core] Допомога там, де інструментів агента бракувало<br/>test-summary, підказка RTK про конвеєр, пропозиція індексу CodeGraph, gitleaks і mergiraf"]
    lintBuild["[core] Лінт чекає того, що генерує збирання<br/>типи CSS-модулів; за бажанням усі правила ще раз наприкінці"]
    cheaperHooks["[core] Хуки коштують менше на кожну команду оболонки<br/>чекання приблизно вдвічі менше, копію репозиторію читають із файлової системи"]
    buildOwns --> shellAsks --> toolGaps --> lintBuild --> cheaperHooks
  end
  subgraph r36["36-й stable, 12-22"]
    neverSilent["[core] Зламаний kit.json чи незавантажений плагін названо<br/>ніколи не читається як типові значення мовчки; kit plugin on і off"]
    timedChecks["[core] Виконавець перевірок міряє час кожного кроку<br/>виміряні секунди, ніколи не вгадане ?s"]
    landInstall["[session] Влиття й evolution status кажуть більше<br/>встановлення, потрібне копії бази; кількість перелічених рядків"]
    partnerStyle["[styles] partner поруч із discussion<br/>повніший голос — джерело, discussion виводиться з нього"]
    nextColumn["[session] Сортування має одну колонку Next<br/>Right now, To issue чи To backlog, Decision?, Drop"]
    finishSlices["[sdlc] Завершення одного зрізу пункту<br/>і безпечний червоний прогін на коді до виправлення"]
    kitUpdate["[core] kit update<br/>кожен плагін набору з кожного маркетплейсу однією командою"]
    leanRules["[core] Постійні правила до близько 4 000 символів<br/>подробиці в kit-limits; відповідь мовою користувача; аудитор лише для читання"]
    narrowTriggers["[frameworks] Скіли завантажуються на файли, яких стосуються<br/>тригери web-ext і svelte звужено"]
    neverSilent --> timedChecks --> landInstall --> partnerStyle --> nextColumn --> finishSlices --> kitUpdate --> leanRules --> narrowTriggers
  end
  subgraph r37["37-й stable, 12-23"]
    osProofF["[core] Кожну ОС доведено, і сказано чим<br/>kit proof, а kit release чекає зеленого CI й називає недоведену ОС"]
    landWaits["[session] Влиття й очікування CI кажуть більше<br/>перебіг, поки CI працює; копія бази, чиє встановлення відстало"]
    honestNotices["[core] Сповіщення про плагіни кажуть лише те, що видно<br/>читають керовані налаштування й --plugin-dir; без виправлення, коли його немає"]
    osProofF --> landWaits --> honestNotices
  end
  subgraph r38["38-й stable, 12-23"]
    ledgerRefuses["[session] Сканер секретів журналу відмовляє в тому, чого не прочитав<br/>завеликий запис, шлях не в індексі, git не дав списку"]
    toolsExports["[core] Один шлях імпорту для помічників kit tools<br/>tools.mjs реекспортує всі помічники tools-probe, і expandHome"]
    ledgerRefuses --> toolsExports
  end
  subgraph r39["39-й stable, 12-28"]
    voiceHolds["[styles] Голос тримається й у довгій сесії<br/>звіт починається з абзаців від першої особи, списки після"]
    vitest5Seen["[core] Запуск Vitest 5 знову показує результат<br/>закріплено rtk 1.4.0; test-summary знаходить файл JUnit від Vitest 5"]
    voiceHolds --> vitest5Seen
  end
  r1 --> r2 --> r3 --> r4 --> r5 --> r6 --> r7 --> r8 --> r9 --> r10
  r10 --> r11 --> r12 --> r13 --> r14 --> r15 --> r16 --> r17 --> r18 --> r19 --> r20 --> r21
  r21 --> r22 --> r23 --> r24 --> r25 --> r27 --> r29 --> r30 --> r31 --> r32 --> r33 --> r34 --> r35 --> r36 --> r37 --> r38 --> r39

  classDef core fill:#a5d8ff,stroke:#1c7ed6,color:#0b3f75
  classDef sdlc fill:#d0bfff,stroke:#7048e8,color:#3b1f9e
  classDef session fill:#ffec99,stroke:#f08c00,color:#5c3d00
  classDef frameworks fill:#d8f5a2,stroke:#66a80f,color:#3a5f0b
  classDef infrastructure fill:#dee2e6,stroke:#495057,color:#212529
  classDef styles fill:#fcc2d7,stroke:#d6336c,color:#6b1236
  classDef planned stroke-dasharray:5 5
  class sweep,remoteRef,userScope,ownSource,strictDoctor,machineDoctor,kitReleaseF,kitDev,changeReview,auditLessons,kitTools,oneLine,dotfiles,chatDiagrams,parityIgnore,knownFacts,leanChat,machineSetup,rideAlongs,smokeDist,appChat,editGuard,targetGate,cacheGuard,lintFinal,kitLauncher,newPluginsF,worktreeWarn,pluginFit,checkRunnerF,shellAsks,toolGaps,lintBuild,cheaperHooks,neverSilent,timedChecks,kitUpdate,leanRules,osProofF,honestNotices,toolsExports,vitest5Seen core
  class sdlcLessons,gapIssuesF,verifierPid,slimRecords,mockGate,processStats,finishSlices sdlc
  class ledgerTitle,evoPagesF,autoClose,devBranch,staleRemote,mainOnce,backlog,adoptInstall,triageOpen,uiFixes,landingsGit,backlogRows,flowMerge,ledgerHolds,workingTogether,yoursToCheck,cleanup,gitlabForge,fewerStops,parentPages,worktreesRetire,triageLanes,backlogReview,processGate,claimsFollow,guardedGit,familyBriefs,ciProofF,kitWritten,siblingsSafe,buildOwns,landInstall,nextColumn,landWaits,ledgerRefuses session
  class shortNames,webExt,narrowTriggers frameworks
  class firstPlugins,gitDep,docsCatch,winTests infrastructure
  class discussionStyle,partnerStyle,voiceHolds styles
```

## Легенда

1. **Релізи** йдуть згори донизу; блоки всередині релізу — у порядку комітів. Коли з'явився кожен, видно в колонці **When** таблиці «Джерела».
2. **Теги і кольори**: `[тег]` на початку блока називає плагін, який він змінив: **core** синій, **sdlc** фіолетовий, **session** жовтий, **frameworks** зелений (`svelte`, `python`, `web-ext`), **styles** рожевий (стилі виводу), **infrastructure** сірий (маркетплейс, пакування, документація). Пунктирний блок — запланований; він стає суцільним, щойно його робота потрапила в базову гілку.
3. Текст блока — це те, що отримує користувач, а не як це зроблено.

## Джерела

| Node | When | Source |
| --- | --- | --- |
| Five plugins | 2026-11-10 | CHANGELOG 2026-11-10, перший `stable` |
| /sweep, worktree-aware linting | 2026-11-10 | CHANGELOG 2026-11-10, другий `stable` |
| Version check reads the remote ref | 2026-11-11 | CHANGELOG 2026-11-11, третій `stable`; CHANGELOG 2026-12-11, двадцять восьмий `stable`: `fix(core): the update notice reads a cached stable again before it calls a plugin behind` (#75) |
| Plugins at user scope only | 2026-11-11 | CHANGELOG 2026-11-11, четвертий `stable` |
| No false behind report | 2026-11-11 | CHANGELOG 2026-11-11, п'ятий `stable` |
| kit doctor --strict in CI | 2026-11-11 | CHANGELOG 2026-11-11, шостий `stable` |
| Doctor checks what the machine runs | 2026-11-11 | CHANGELOG 2026-11-11, сьомий `stable` |
| Hand-typed ledger title | 2026-11-11 | CHANGELOG 2026-11-11, восьмий `stable` |
| kit release | 2026-11-11 | CHANGELOG 2026-11-11, дев'ятий `stable` |
| Evolution pages | 2026-11-11 | CHANGELOG 2026-11-11, дев'ятий `stable` |
| Project lessons in the stages | 2026-11-11 | CHANGELOG 2026-11-11, дев'ятий `stable` |
| kit dev | 2026-11-12 | CHANGELOG 2026-11-12, десятий `stable` |
| Ledger closes settled Next items | 2026-11-12 | CHANGELOG 2026-11-12, десятий `stable` |
| Kit gaps become kit-gap issues | 2026-11-12 | CHANGELOG 2026-11-12, десятий `stable` |
| Skill names drop the plugin prefix | 2026-11-12 | CHANGELOG 2026-11-12, одинадцятий `stable` |
| dev integrates, main releases | 2026-11-12 | CHANGELOG 2026-11-12, одинадцятий `stable` |
| /change-review and /repo-audit | 2026-11-12 | CHANGELOG 2026-11-12, дванадцятий `stable` |
| worktree-flow stale-remote | 2026-11-12 | CHANGELOG 2026-11-12, дванадцятий `stable` |
| Audits name an owner | 2026-11-13 | CHANGELOG 2026-11-13, тринадцятий `stable` |
| Merged-tree steps run once | 2026-11-14 | CHANGELOG 2026-11-14, чотирнадцятий `stable` |
| Charter, triage and /backlog | 2026-11-14 | CHANGELOG 2026-11-14, п'ятнадцятий `stable` |
| worktree adopt reinstalls dependencies | 2026-11-14 | CHANGELOG 2026-11-14, п'ятнадцятий `stable` |
| kit tools | 2026-11-16 | CHANGELOG 2026-11-16, шістнадцятий `stable` |
| Commands in a row as one line | 2026-11-16 | CHANGELOG 2026-11-16, шістнадцятий `stable` |
| Installs as a git dependency again | 2026-11-16 | CHANGELOG 2026-11-16, сімнадцятий `stable` |
| kit dotfiles | 2026-11-16 | CHANGELOG 2026-11-16, вісімнадцятий `stable` |
| /ui-fixes | 2026-11-18 | CHANGELOG 2026-11-20, дев'ятнадцятий `stable` |
| Mermaid diagrams and text markers | 2026-11-19 | CHANGELOG 2026-11-20, дев'ятнадцятий `stable` |
| Triage in verdict order, Open | 2026-11-19 | CHANGELOG 2026-11-20, дев'ятнадцятий `stable` |
| Docs catch up with the 19th stable | 2026-11-20 | CHANGELOG 2026-11-20, двадцятий `stable` |
| Docs parity can leave paths out | 2026-11-23 | CHANGELOG 2026-11-23, двадцять перший `stable` |
| Landings read from git | 11-25 → 12-01 | CHANGELOG 2026-11-30, двадцять другий `stable`; `fix(session): a close comment names only the commits that close the issue` |
| Known facts asked at once | 2026-11-26 | CHANGELOG 2026-11-30, двадцять другий `stable` |
| Removed backlog rows stay removed | 2026-11-27 | CHANGELOG 2026-11-30, двадцять другий `stable` |
| The tests pass on Windows | 2026-11-25 | CHANGELOG 2026-12-07, двадцять третій `stable` |
| worktree-flow deps, merge and a careful adopt | 12-01 → 12-07 | CHANGELOG 2026-12-07, двадцять третій `stable` |
| Ledger records hold up | 12-01 → 12-07 | CHANGELOG 2026-12-07, двадцять третій `stable` |
| Discussion output style | 2026-12-01 | CHANGELOG 2026-12-07, двадцять третій `stable` |
| Leaner chat | 12-01 → 12-08 | CHANGELOG 2026-12-07, двадцять третій `stable`; `fix(core): codegraph-prompt cuts host-injected blocks before CodeGraph sees the prompt` |
| Working together closes the session | 12-01 → 12-05 | CHANGELOG 2026-12-07, двадцять третій `stable`; CHANGELOG 2026-12-22, тридцять четвертий `stable`: `fix(session): Working together holds any reasonable number of items, or none` (#95) |
| The verifier stops only its own process | 2026-12-05 | CHANGELOG 2026-12-07, двадцять третій `stable` |
| kit tools adds ripgrep, kit dotfiles your own paths | 12-05 → 12-08 | CHANGELOG 2026-12-07, двадцять третій `stable`; CHANGELOG 2026-12-08, двадцять четвертий `stable` (копії Homebrew); `ci: install kit tools through npx on clean Linux, macOS and Windows runners`; CHANGELOG 2026-12-21, тридцять третій `stable`: `fix(core): kit tools retries a release download once and names the cause` |
| kit release names ride-alongs | 2026-12-07 | CHANGELOG 2026-12-07, двадцять третій `stable` |
| kit smoke-dist | 2026-12-07 | CHANGELOG 2026-12-07, двадцять третій `stable` |
| Chat rules fit the desktop app | 2026-12-08 | CHANGELOG 2026-12-08, двадцять четвертий `stable` |
| Lighter item records | 2026-12-08 | CHANGELOG 2026-12-08, двадцять четвертий `stable`; `feat(core): kit adopt allows the commit flow's commands so build commits never prompt`; `fix(core): kit adopt gives allow rules for base plugins the settings already enable` |
| Mock gate for UI-heavy intents | 2026-12-08 | CHANGELOG 2026-12-08, двадцять четвертий `stable` |
| Kit-owned and generated files are guarded | 2026-12-08 | CHANGELOG 2026-12-08, двадцять п'ятий `stable`; `feat(core): edit-guard refuses edits to kit-owned and generated files` |
| Process numbers per month | 2026-12-08 | CHANGELOG 2026-12-08, двадцять п'ятий `stable`; `feat(sdlc): sdlc-kit stats reports process numbers per month`; `feat(sdlc): verifier holds a red-first test unchanged within its step` |
| Checks only you can make leave the inbox | 2026-12-08 | CHANGELOG 2026-12-08, двадцять п'ятий `stable`; `feat(session): checks only the user can make never become owed work; triage drops Open` |
| /session:cleanup | 2026-12-08 | CHANGELOG 2026-12-08, двадцять п'ятий `stable`; `feat(session): /session:cleanup removes finished worktrees and merged branches` (перенесено з особистого набору) |
| Write to the target's gate | 2026-12-11 | CHANGELOG 2026-12-11, двадцять сьомий `stable`; `feat(core): add the always-on rule to write to the target's gate` |
| Landings and the CI wait work on GitLab | 2026-12-11 | CHANGELOG 2026-12-11, двадцять сьомий `stable`; `feat(session): worktree-flow, ledger auto-close and close-out work on GitLab`; `feat(session): new forge-ci command (runs, wait, failed, newest --contains) for the post-push CI wait on GitHub and GitLab`; CHANGELOG 2026-12-12, двадцять дев'ятий `stable`: `fix(session): forge commands get past a proto shim that cannot resolve gh or glab` (#84) |
| Fewer false shared-path stops | 2026-12-11 | CHANGELOG 2026-12-11, двадцять сьомий `stable`; `fix(session): a side session and the parent whose worktree it shares no longer block each other's commits`; `fix(session): the shared-path guard drops claims of sessions whose work landed in the base branch` (#83) |
| Commits keep to their owner | 2026-12-11 | CHANGELOG 2026-12-11, двадцять сьомий `stable`; `feat(session): a sub-session's commit of a top-level sdlc page is refused (exit 10), not only flagged`; `feat(session): concluding a merge through /git keeps the caller's body (--body-file)` (#79) |
| edit-guard covers the plugin cache | 2026-12-11 | CHANGELOG 2026-12-11, двадцять сьомий `stable`; `feat(core): edit-guard refuses edits inside Claude Code's plugin cache and marketplace clones, naming the plugin's repo` |
| Lint on edit judges the final state | 2026-12-12 | CHANGELOG 2026-12-12, двадцять дев'ятий `stable`; `fix(core): lint-on-edit reports the state between two edits as context, and blocks only on the final state` (#85) |
| Worktrees retire cleanly | 2026-12-12 | CHANGELOG 2026-12-12, двадцять дев'ятий `stable`; `fix(session): cleanup lists only sessions that are not archived, so the listing fits` (#81); `fix(session): cleanup deletes a merged branch when the target is checked out nowhere` (#80); `fix(session): worktree-flow remove retires a worktree whose only change is a ledger record the base holds` (#82); `fix(session): a reused worktree folder on a new branch is not shared with its previous owner` (#74) |
| kit runs in your own terminal | 2026-12-12 | CHANGELOG 2026-12-12, двадцять дев'ятий `stable`; `feat(core): kit tools offers a kit launcher for the user's own terminal` (#76); CHANGELOG 2026-12-14, тридцятий `stable`: нотатка про інструменти називає запускач, у `feat(core): the session start names new kit plugins and the kit launcher` |
| web-ext for Manifest V3 extensions | 2026-12-12 | CHANGELOG 2026-12-12, двадцять дев'ятий `stable`; `feat(web-ext): a plugin for browser extensions on Manifest V3`; `fix(svelte): the vitest skill keeps to Svelte projects` (#86) |
| The session start names new kit plugins | 2026-12-14 | CHANGELOG 2026-12-14, тридцятий `stable`; `feat(core): the session start names new kit plugins and the kit launcher` |
| Close-out triage in three lanes | 2026-12-14 | CHANGELOG 2026-12-14, тридцять перший `stable`; `feat(session): sort the close-out triage into do now, log and decide`; `fix(session): a sub-session started by a close-out pushes and waits for CI itself` |
| Backlog rows come due, never expire | 2026-12-14 | CHANGELOG 2026-12-14, тридцять перший `stable`; `feat(session): sort the close-out triage into do now, log and decide` |
| A worktree session hears it runs the outer checkout's set | 2026-12-16 | CHANGELOG 2026-12-16, тридцять другий `stable`; `feat(core): name a worktree's settings mismatch in the session start's first line` |
| No sub-sessions before a process change lands | 2026-12-16 | CHANGELOG 2026-12-16, тридцять другий `stable`; `feat(session): hold sub-session starts until a process change is on the checkout they read` |
| The session start names a stack plugin that does not fit | 2026-12-16 | CHANGELOG 2026-12-16, тридцять другий `stable`; `feat(core): name an enabled stack plugin that does not fit the repo` |
| Checks run in the check runner by default | 12-18 → 12-19 | CHANGELOG 2026-12-21, тридцять третій `stable`; `feat(core): run checks in the check-runner agent by default`; `feat(sdlc): run stage checks through core's check runner`; `fix(core): check-runner runs in the folder its caller names`; `fix(core): check-runner waits for each step, and the hook tests ignore the developer's settings`; `fix(session): close-out and close-siblings run merged-tree checks through core's check runner` |
| Claims and records follow the conversation | 12-19 → 12-21 | CHANGELOG 2026-12-21, тридцять третій `stable`; `fix(session): forked conversations keep their own claims, and merged branches release theirs`; `fix(session): the record exists before the first commit, and an answered question is no open item`; `fix(session): a branch kept after a squash merge releases its claims` |
| /git pushes and makes branches through guarded commands | 12-19 → 12-21 | CHANGELOG 2026-12-21, тридцять третій `stable`; `fix(session): /git pre-approves only exact git push and git pull --ff-only`; `feat(session): git-push-session, a push /git can pre-approve by name`; `feat(core): kit adopt allows git-push-session by its exact name`; `feat(session, core): git-branch-session, branch create and rename /git can pre-approve`; `refactor(core, session): one git-branch-context command with one JSON shape` |
| Sub-sessions know their owner and report back | 2026-12-21 | CHANGELOG 2026-12-22, тридцять четвертий `stable`; `feat(session): follow-up sessions start on their own model and effort` (#96); `feat(session): a sub-session's brief names its landing, its owner and what comes back` (#115); `feat(session): sessions message their parent and sub-sessions without asking the user first` |
| forge-ci proof gives a commit's CI proof in one call | 2026-12-21 | CHANGELOG 2026-12-22, тридцять четвертий `stable`; `fix(session): forge-ci failed names every job that did not succeed, with the forge's reason` (#113); `feat(session): forge-ci proof gives a pushed commit's CI proof in one call` (#92); `feat(session): forge-ci proof checks the line each kit.json ciProof job prints when its gate passed` |
| Files the kit writes are no session's work | 2026-12-21 | CHANGELOG 2026-12-22, тридцять четвертий `stable`; `fix(session): files the kit's hooks write are no session's work, decided in one helper` (#105); `fix(session): regenerate exits 1 when it leaves the index conflicted, and integrate runs no git hook` (#93) |
| Siblings are tried together and kept off shared files | 2026-12-21 | CHANGELOG 2026-12-22, тридцять четвертий `stable`; `feat(session): close-siblings integrate runs the checks on sibling branches before any lands` (#91); `feat(session): sub-sessions may not edit or commit the files their siblings build on` (#90) |
| A build sub-session owns its item to the end | 2026-12-22 | CHANGELOG 2026-12-22, тридцять п'ятий `stable`; `feat(session): a build sub-session owns its item to the end, and its brief asks for a current task list, a real-input proof and CI on its branch` (#123) |
| Shell calls that need your yes ask first | 2026-12-22 | CHANGELOG 2026-12-22, тридцять п'ятий `stable`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` (#101, #99) |
| Help where the agent's tools fell short | 2026-12-22 | CHANGELOG 2026-12-22, тридцять п'ятий `stable`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` (#94, #98, #99, #103) |
| Lint waits for what a build generates | 2026-12-22 | CHANGELOG 2026-12-22, тридцять п'ятий `stable`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` (#97, #85) |
| Hooks cost less per shell call | 2026-12-22 | CHANGELOG 2026-12-22, тридцять п'ятий `stable`; `feat(core): shell guard, secret scan, test-summary and cheaper hooks` |
| A broken kit.json or an unloaded plugin is said | 2026-12-22 | CHANGELOG, тридцять шостий `stable`; `fix(core,session,sdlc): a kit.json that does not parse is never read as defaults in silence` (#119); `feat(core): name a plugin a dependency keeps from loading, and fix plugin notices in one step` (#125, #122) |
| The check runner times each step | 2026-12-22 | CHANGELOG, тридцять шостий `stable`; `feat(core,session): the check runner times each step with kit-step; evolution status counts its lines` (#118, #110) |
| Landing and evolution status say more | 2026-12-22 | CHANGELOG, тридцять шостий `stable`; `feat(session): land names the base checkout's install when a lockfile landed` (#126); `feat(core,session): the check runner times each step with kit-step; evolution status counts its lines` (#117) |
| partner beside discussion | 2026-12-22 | CHANGELOG, тридцять шостий `stable`; `feat: partner style, one Next column for triage, sdlc finish slices, kit update` (#124); `docs(styles): more generic examples for the export plan and the close-out report` |
| Triage has one Next column | 12-22 → 12-23 | CHANGELOG, тридцять шостий `stable`; `feat: partner style, one Next column for triage, sdlc finish slices, kit update` (#124); `docs(session): triage proposes here by context, not size` (сортування вибирає за контекстом, а не розміром) |
| Finish one slice of an item | 12-22 → 12-23 | CHANGELOG, тридцять шостий `stable`; `feat: partner style, one Next column for triage, sdlc finish slices, kit update` (#100, #106); `fix(sdlc, core): finish commits through the commit flow; kit-limits names the RTK and OS-proof limits` (кожен коміт через потік комітів) |
| kit update | 2026-12-22 | CHANGELOG, тридцять шостий `stable`; `feat: partner style, one Next column for triage, sdlc finish slices, kit update` |
| Always-on rules down to about 4,000 characters | 2026-12-22 | CHANGELOG, тридцять шостий `stable`; `feat(core): always-on rules cut to about 4,000 characters, detail in core:kit-limits` (#104) |
| Skills load on the files they are about | 2026-12-22 | CHANGELOG, тридцять шостий `stable`; `feat(core): always-on rules cut to about 4,000 characters, detail in core:kit-limits` |
| Every OS proven, and by what | 2026-12-23 | CHANGELOG, тридцять сьомий `stable`; `feat(core, session): the developer's machine is the runner for its own OS, said and counted`; `ci: run on dev and main only, Linux and Windows; kit release waits for green CI`; CHANGELOG, тридцять восьмий `stable`: `fix(core): kit proof --run exits on the check it ran` і `fix(session, core): review of the A11 follow-ups` (коди виходу й `--all`, #130) |
| Landings and CI waits say more | 2026-12-23 | CHANGELOG, тридцять сьомий `stable`; `feat(session): forge-ci proof prints progress while it waits; docs say how macOS is checked`; `feat(session): worktree-flow land names a base checkout whose install was already behind`; `feat(session): land names a stale pnpm or yarn 1 install in the base checkout too` |
| Plugin notices say only what they can see | 2026-12-23 | CHANGELOG, тридцять сьомий `stable`; `fix(core): the dependency notice reads managed settings and --plugin-dir, and says what it cannot see`; `fix(core): plugin notices leave the settings file to the fix command, and offer no fix when none exists` |
| The ledger secret scan refuses what it cannot read | 2026-12-23 | CHANGELOG, тридцять восьмий `stable`; `fix(session): the ledger secret scan refuses a record too large to read`; `fix(session, core): review of the A11 follow-ups` (#129) |
| One import path for the kit tools helpers | 2026-12-23 | CHANGELOG, тридцять восьмий `stable`; `feat(core): tools.mjs re-exports every tools-probe helper` (#128) |
| The voice holds through a long session | 2026-12-28 | CHANGELOG, тридцять дев'ятий `stable`; `fix(styles, session): the voice comes before the lists after long work`; `fix(styles, session): the last report opens with paragraphs too` |
| A Vitest 5 run shows its result again | 2026-12-28 | CHANGELOG, тридцять дев'ятий `stable`; `fix(core): kit tools pins rtk 1.4.0, which reads Vitest 5's report file`; `fix(core): test-summary finds the JUnit file Vitest 5 writes by default`; `docs(core): which Vitest output rtk 1.4.0 still cannot condense` |
