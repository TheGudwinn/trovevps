# Команды (vps-desk)

Работать из `D:\Guddion\Projects\vps-desk`.

- Установка: `npm install`
- Dev (окно Tauri + Vite): `npm run tauri dev`
- Только фронтенд: `npm run dev` (порт 1420, `invoke` не работает вне окна Tauri)
- Типы фронта: `npx tsc --noEmit`
- Тесты Rust: `cd src-tauri && cargo test`
- Сборка установщика: `npm run tauri build`

Заметки:
- Данные приложения: `%APPDATA%\dev.guddion.vpsdesk\vps-desk.sqlite`.
- Секреты: Windows Credential Manager, сервис `vps-desk`.
- Миграции: `src-tauri/migrations/NNNN_*.sql`, подключаются в `src-tauri/src/db.rs` (список MIGRATIONS), версия в `PRAGMA user_version`. Старые миграции не править.
- Доступные ключи настроек ограничены списком `SETTING_KEYS` в `commands/app.rs`.
