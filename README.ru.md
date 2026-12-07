<div align="center">

<img src="docs/banner.ru.svg" alt="TroveVPS" width="900" />

<br />

[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-russh-DEA584?style=flat-square&logo=rust&logoColor=white)](https://github.com/Eugeny/russh)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Tailwind 4](https://img.shields.io/badge/Tailwind-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square&logo=windows&logoColor=white)

[English](README.md) · **Русский**

**Сайт:** [trovevps.guddion.ru](https://trovevps.guddion.ru/) · [SSH-клиент для Windows](https://trovevps.guddion.ru/ssh-klient-dlya-windows/) · [Альтернатива PuTTY и WinSCP](https://trovevps.guddion.ru/alternativa-putty-winscp/) · [SSH-туннель к базе данных](https://trovevps.guddion.ru/ssh-tunnel-k-baze-dannyh/)

[Обзор](#обзор) · [Экскурсия](#экскурсия) · [Возможности](#возможности) · [Безопасность](#безопасность) · [Запуск](#запуск) · [Планы](#планы)

<img src="docs/screenshots/ru-servers-live.png" alt="TroveVPS" width="900" />

</div>

## Обзор

TroveVPS — приложение для Windows, чтобы работать с Linux-серверами по SSH. Можно открыть терминал, переносить файлы, смотреть нагрузку на сервер, пробрасывать порты или просить помощи у ИИ. Интерфейс спокойный и понятный, а перед рискованными действиями приложение предупреждает.

<table>
<tr>
<td width="33%" valign="top"><img src="docs/icons/lock.svg" width="28" height="28" /><br /><b>Секреты у вас</b><br /><sub>Пароли и ключи лежат в хранилище учётных данных Windows, а не в файле настроек.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/shield.svg" width="28" height="28" /><br /><b>Трудно ошибиться</b><br /><sub>Проверка отпечатка, предупреждения об опасных командах, откат действий ИИ.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/compass.svg" width="28" height="28" /><br /><b>Всё под рукой</b><br /><sub>Серверы, терминал, файлы, статистика, Docker, туннели и ИИ в одном окне.</sub></td>
</tr>
</table>

## Экскурсия

### Серверы

По умолчанию простые плитки. Включите живые карточки, если нужно видеть процессор, память, диск и время отклика каждого сервера сразу.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/ru-servers.png" alt="Плитки" /><br /><b>Плитки</b><br /><sub>Спокойно, со статусом ключа и бэкапов.</sub></td>
<td width="50%" valign="top"><img src="docs/screenshots/ru-servers-live.png" alt="Живые карточки" /><br /><b>Живые карточки</b><br /><sub>Кольца обновляются каждые 15 секунд.</sub></td>
</tr>
</table>

### Дашборд

Процессор, память и подкачка, нагрузка, диски и самые тяжёлые процессы на одной странице. Если что-то не так, например упала служба или заполнился диск, это видно сверху.

<img src="docs/screenshots/ru-dashboard.png" alt="Dashboard" width="900" />

### Терминал и файлы

В терминале есть вкладки, разделение окна, сохранённые команды и режим «Защита», который остановит перед чем-нибудь вроде `rm -rf /`. Файловый менеджер показывает ваш компьютер и сервер рядом, пакует и распаковывает архивы прямо на сервере и проверяет конфиги перед сохранением.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/ru-terminal.png" alt="Терминал" /><br /><b>Терминал</b><br /><sub>Сниппеты справа, «Защита» сверху.</sub></td>
<td width="50%" valign="top"><img src="docs/screenshots/ru-files.png" alt="Файлы" /><br /><b>Файлы</b><br /><sub>Две панели с прогрессом передачи.</sub></td>
</tr>
</table>

### ИИ-помощник и туннели

Скажите ИИ, что нужно сделать. Он предложит план, у каждого шага видны команда и способ её отменить. Пока вы не нажмёте кнопку, ничего не запустится, шаги останавливаются на первой ошибке, а одним нажатием всё откатывается. Туннели открывают закрытую базу или панель на `127.0.0.1` либо запускают SOCKS5-прокси.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/ru-ai-plan.png" alt="План ИИ" /><br /><b>План ИИ</b><br /><sub>Проверить, выполнить, откатить.</sub></td>
<td width="50%" valign="top"><img src="docs/screenshots/ru-tunnels.png" alt="Туннели" /><br /><b>Туннели</b><br /><sub>Проброшенные порты и SOCKS5-прокси.</sub></td>
</tr>
</table>

<details>
<summary><b>Светлая тема</b></summary>

<img src="docs/screenshots/ru-dashboard-light.png" alt="Светлая тема" width="900" />

</details>

## Возможности

<table>
<tr>
<td width="33%" valign="top"><img src="docs/icons/server.svg" width="28" height="28" /><br /><b>Подключения</b><br /><sub>Пароль или ключ, промежуточные серверы, автопереподключение, импорт из ssh config и PuTTY.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/terminal.svg" width="28" height="28" /><br /><b>Терминал</b><br /><sub>Вкладки, разделение окна, сохранённые команды, одна команда на много серверов.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/files.svg" width="28" height="28" /><br /><b>Файлы (SFTP)</b><br /><sub>Две панели, архивы на сервере, права, редактор с проверкой конфигов.</sub></td>
</tr>
<tr>
<td width="33%" valign="top"><img src="docs/icons/gauge.svg" width="28" height="28" /><br /><b>Мониторинг</b><br /><sub>Живой дашборд, упавшие службы, диски, топ процессов, статус бэкапов.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/tunnel.svg" width="28" height="28" /><br /><b>Туннели</b><br /><sub>Проброс локальных портов и SOCKS5, автозапуск.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/ai.svg" width="28" height="28" /><br /><b>ИИ</b><br /><sub>Anthropic или любой API, совместимый с OpenAI. Режимы «Спрашивать», «Читать», «Авто», планы с откатом.</sub></td>
</tr>
<tr>
<td width="33%" valign="top"><img src="docs/icons/list.svg" width="28" height="28" /><br /><b>Проверки безопасности</b><br /><sub>Чек-лист защиты сервера и готовые рецепты усиления.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/theme.svg" width="28" height="28" /><br /><b>Внешний вид</b><br /><sub>Тёмная и светлая тема, русский и английский.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/compass.svg" width="28" height="28" /><br /><b>Удобство</b><br /><sub>Палитра команд на Ctrl+K, экспорт и импорт данных.</sub></td>
</tr>
</table>

## Безопасность

- Пароли и приватные ключи хранятся в хранилище учётных данных Windows.
- При первом подключении приложение показывает отпечаток сервера и просит подтвердить его. Если ключ потом изменится, соединение остановится.
- ИИ видит только то, что вы разрешили прочитать, а пароли скрываются. В режиме «Спрашивать» ничего не запускается без вашего нажатия.
- Телеметрии нет. Приложение общается с вашими серверами и, если вы включите, с выбранным ИИ-провайдером.

## Запуск

Понадобятся [Node.js](https://nodejs.org) 20 или новее, [Rust](https://rustup.rs) и [требования Tauri для Windows](https://tauri.app/start/prerequisites/).

```powershell
git clone https://github.com/TheGudwinn/trovevps.git
cd trovevps
npm install
npm run tauri dev
```

Установщик собирается командой `npm run tauri build`. Чтобы запустить только интерфейс в браузере (без SSH, удобно для работы над дизайном), используйте `npm run dev`.

<details>
<summary><b>Как это устроено</b></summary>

```
src/            React 19, TypeScript, Tailwind v4, zustand, TanStack Query, xterm.js
  modules/      серверы, терминал, sftp, дашборд, docker, туннели, ии, настройки
  i18n/         ключ — русский текст, английский лежит рядом
src-tauri/      Rust: russh (SSH, SFTP, туннели), keyring, команды Tauri
```

</details>

## Планы

- [ ] Автообновление и публичные релизы
- [ ] Графики истории на дашборде
- [ ] Сборки для macOS и Linux

Нашли ошибку или есть идея? Напишите в [Issues](https://github.com/TheGudwinn/trovevps/issues).

## Лицензия

GPL-3.0, см. [LICENSE](LICENSE).
