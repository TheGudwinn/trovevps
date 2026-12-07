# Архитектура vps-desk (MVP)

## 1. Структура репозитория

```text
vps-desk/
  PROMPT.md
  memory/                  # заметки проекта
  package.json  vite.config.ts  index.html
  src/                     # React-фронтенд
    main.tsx  App.tsx
    api/                   # обёртки над invoke() и хуки TanStack Query
    bindings.ts            # типы, сгенерированные из Rust (tauri-specta/ts-rs)
    store/                 # Zustand: UI-состояние (вкладки, панели, тема)
    modules/
      servers/  terminal/  sftp/  backups/  git/  dashboard/
      tasks/  palette/  settings/
    components/            # общие и shadcn/ui
  src-tauri/
    Cargo.toml  tauri.conf.json  capabilities/
    migrations/            # 0001_init.sql, нумерованные
    src/
      main.rs  lib.rs      # сборка Builder, регистрация команд, state
      error.rs             # AppError -> человеческое сообщение для UI
      db/                  # rusqlite, миграции, репозитории
      secrets.rs           # keyring: put/get/delete по secret_ref
      ssh/
        pool.rs            # одно соединение на сервер, keepalive
        hostkeys.rs        # TOFU + known_hosts приложения
        exec.rs            # exec с таймаутом, стримом stdout, отменой
        shell.rs           # интерактивный канал терминала
        sftp.rs
      services/
        servers.rs  snippets.rs  bookmarks.rs  terminal.rs
        transfers.rs  archive.rs  backups.rs  git.rs
        metrics.rs  tasks.rs  audit.rs
      commands/            # тонкие #[tauri::command], вызывают services
```

Правило: фронтенд не знает про SSH и SQLite, только про команды из `src/api`.
Модуль фичи = `services/<x>.rs` + `commands/<x>.rs` + `src/modules/<x>`.
Долгие задачи возвращают `taskId` сразу, прогресс идёт событиями `task:update`.

## 2. Локальная SQLite

Секреты в базу не пишем, только `secret_ref` (запись в системном хранилище через `keyring`).
Все таблицы с `id TEXT PRIMARY KEY` (uuid, совместимо с Postgres-схемой облака) и `created_at`, `updated_at`: задел под синхронизацию.

| Таблица | Поля |
|---|---|
| servers | name, host, port, user, auth_type (key/password/agent), key_id, secret_ref, jump_server_id, color, tags (json), last_seen |
| ssh_keys | name, public_key, secret_ref (приватный ключ), fingerprint |
| known_hosts | server_id, key_type, fingerprint, first_seen |
| snippets | title, command, tags, server_id (null = для всех) |
| bookmarks | server_id, path, title |
| backup_jobs | server_id, name, kind (restic/tarzst), sources (json), excludes (json), repo_url, repo_secret_ref, db_dumps (json), schedule (OnCalendar), retention (json), remote_unit_name, enabled |
| backup_runs | job_id, started_at, finished_at, status, bytes, snapshot_id, log_tail |
| tasks | kind, server_id, status, progress, started_at, finished_at, error, meta (json) |
| audit_log | ts, server_id, action, target, params (json), result, error |
| settings | key, value (json) |

История команд терминала в базу в MVP не кладём, только в памяти сессии.

## 3. Контракт команд и событий

Два типа: команды (`invoke`, запрос-ответ) и события (`emit`, поток из Rust во фронтенд).
Типы входа и выхода генерируются из Rust в `src/bindings.ts`.

**invoke**
```text
servers:list | servers:save | servers:delete | servers:test | servers:import-ssh-config
servers:probe-tools            -> {zstd, git, restic, pg_dump, tmux, systemd}
keys:generate | keys:import | keys:list | keys:delete
hostkey:confirm                -> ответ на запрос доверия
terminal:open {serverId, cols, rows, useTmux} -> sessionId
terminal:write | terminal:resize | terminal:close
sftp:list {serverId, path} | sftp:stat | sftp:mkdir | sftp:rename | sftp:remove
sftp:chmod | sftp:symlink | sftp:read-file | sftp:write-file
transfer:upload | transfer:download {remote, local}
archive:download {serverId, path, excludes, level} -> taskId
archive:upload-extract {serverId, localFile, remoteDir} -> taskId
backup:jobs-list | backup:job-save | backup:job-install | backup:job-remove
backup:run-now | backup:snapshots | backup:snapshot-files | backup:restore
git:scan {serverId, roots} | git:status | git:bundle-all {serverId, destDir} -> taskId
metrics:start {serverId} | metrics:stop
tasks:list | tasks:cancel
snippets:* | bookmarks:* | audit:list | settings:get/set
```

**events** (Rust -> фронтенд)
```text
terminal:data {sessionId, chunk} | terminal:exit {sessionId}
task:update {taskId, status, progress, message}
metrics:sample {serverId, cpu, mem, disk, net}
hostkey:prompt {serverId, fingerprint, changed}
server:state {serverId, connected}
```

Ошибки возвращаем как `{ok:false, code, message}` с человеческим текстом;
сырые исключения наружу не летят.

## 4. «Скачать как архив»

Поток: `ssh exec` -> stdout -> файл на ПК. На диск сервера ничего не пишется.

Команда на сервере:
```text
cd <parent> && nice -n 10 ionice -c3 tar -cf - <excludes> <folder> | zstd -3 -T1 -q
```
- Исключения: `--exclude='node_modules'` и т.д., имена экранируем, путь не склеиваем из сырой строки.
- Если zstd не найден (`probe-tools`), запасной `gzip -3` и расширение `.tar.gz`, пользователю показываем это заранее.
- Запись в `name.tar.zst.part`, по завершению и коду выхода 0 переименование в итоговое имя. При ошибке или отмене `.part` удаляется.
- Отмена: закрыть канал, `kill` процесса через сигнал канала; проверить, что на сервере не осталось tar/zstd.
- Прогресс: оценка размера `du -sb` с учётом исключений (может быть неточной), шкала по принятым байтам, показываем «примерно».
- Код выхода tar 1 (файл изменился при чтении) считаем предупреждением, остальные ненулевые ошибкой.
- Обрыв сети: resume нет, задача падает с понятным текстом, `.part` удаляется.
- Аудит: запись «archive:download» с путём, исключениями, размером и результатом.

**Загрузить и распаковать:** SFTP-загрузка во временный файл `/tmp/vpsdesk-<id>.tar.zst`,
затем `zstd -dc | tar -xf - -C <dir>`, затем удаление временного. Перед распаковкой диалог: целевая папка и перезапись.

## 5. Бэкапы: restic и таймер на сервере

- **Установка задания (`backup:job-install`):** по SFTP в `/etc/vpsdesk/<job>/`
  кладём `run.sh`, `env` (права 600, содержит пароль репозитория и ключи S3),
  затем юниты `vpsdesk-<job>.service` и `.timer` в `/etc/systemd/system/`,
  `systemctl daemon-reload && systemctl enable --now vpsdesk-<job>.timer`.
  Если нет systemd, запасной путь через crontab с маркером `# vpsdesk:<job>`.
  Требует root или sudo: перед установкой диалог со списком файлов и команд.
- **run.sh:** дампы БД в `/var/tmp/vpsdesk-dumps/`, `restic backup` по источникам и исключениям,
  `restic forget --prune` по ретенции, раз в неделю `restic check`,
  итог (статус, снапшот, байты) пишется в `/var/lib/vpsdesk/<job>/last.json` и лог.
- **Статус в UI:** приложение при подключении читает `last.json` и хвост лога,
  записывает `backup_runs`; кнопка «запустить сейчас» делает `systemctl start`.
- **Приёмники:** `sftp:`, `s3:`, `b2:` или локальный путь. Если репозиторий на том же
  сервере, показываем предупреждение.
- **Пароль репозитория** генерируем, сохраняем в keyring и показываем один раз
  для ручного хранения: потеря = потеря бэкапов.
- **Restore:** `restic snapshots --json`, `restic ls --json` для предпросмотра,
  `restic restore --target <dir>` только в указанную пользователем папку, с подтверждением.
- **Запасной движок tarzst:** то же самое через `run.sh` с `tar|zstd` и ротацией по дате.

## 6. Renderer: модули и данные

- **Zustand:** только UI-состояние: открытые вкладки, активный сервер, раскладка панелей,
  тема, палитра, панель задач.
- **TanStack Query:** всё, что приходит из Rust (серверы, листинг SFTP, снапшоты).
  Ключи вида `['sftp', serverId, path]`. События Rust (`task:update`, `server:state`)
  инвалидируют запросы или обновляют кэш через `setQueryData`.
- **api/**: один файл на домен: `servers.ts`, `sftp.ts`... внутри `invoke("<команда>")`
  и хук `useXxx`. Компоненты не вызывают `invoke` напрямую.
- **terminal/**: один `Terminal` xterm на вкладку, данные из события `terminal:data` по `sessionId`,
  fit-аддон на resize, поиск по буферу.
- **sftp/**: две панели с одинаковым компонентом `FileList`; локальная сторона через
  отдельные команды `fs_*` в Rust (listing локальных папок).
- **tasks/**: нижняя панель, подписка на `task:update`, отмена и сворачивание.
- **palette/**: единый реестр действий, модули регистрируют свои команды.

## 7. Шаги MVP

Каждый шаг заканчивается рабочим запуском и коммитом.

1. **Каркас:** Tauri 2, React, Tailwind, строгий CSP и capabilities, SQLite с миграциями, тёмная тема.
2. **Серверы и подключение:** CRUD, keyring, `russh` pool, TOFU host key, кнопка «проверить».
3. **Терминал:** вкладки, xterm, resize, tmux-опция, сниппеты.
4. **SFTP:** листинг, две панели, скачать и загрузить, контекстное меню, очередь, закладки.
5. **Редактор:** CodeMirror, чтение и запись файла, бэкап `.bak` на сервере при сохранении.
6. **Архив папки:** `archive:download` и `upload-extract`, исключения, панель задач.
7. **Бэкап папки:** restic-задание, установка таймера, статус, restore с предпросмотром.
8. **Git:** сканирование, bundle, «бэкап всех git-проектов».
9. **Дашборд:** метрики через `/proc`.
10. **Релизная база:** audit-лог в UI, `.ssh/config`, автообновление, сборка NSIS.

## Открытые вопросы

- Sudo: ключ с root-доступом или `sudo` с паролем? Влияет на установку таймеров (шаг 7).
- Мастер-ключ: хватает `keyring` (привязка к учётке Windows) или нужен свой мастер-пароль перед релизом.
- Имя и лицензия проекта перед публичным релизом.
