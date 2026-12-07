<div align="center">

<img src="public/logo.svg" width="84" alt="TroveVPS" />

# TroveVPS

**Программа для тех, кто сам управляет своими серверами.**
Терминал, файлы, состояние сервера, туннели и ИИ-помощник в одном окне.

[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-russh-DEA584?style=flat-square&logo=rust&logoColor=white)](https://github.com/Eugeny/russh)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Tailwind 4](https://img.shields.io/badge/Tailwind-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square&logo=windows&logoColor=white)

[English](README.md) · **Русский**

<br />

<img src="docs/screenshots/ru-servers.png" alt="TroveVPS, экран серверов" width="900" />

</div>

<br />

## <img src="docs/icons/compass.svg" width="26" height="26" align="top" />&nbsp; Что это

TroveVPS — приложение для Windows, чтобы подключаться к Linux-серверам по SSH. Можно открыть терминал, переносить файлы, смотреть, насколько загружен сервер, пробрасывать порты и просить помощи у ИИ. Интерфейс спокойный и понятный, а перед рискованными действиями приложение предупреждает.

Что для меня важно:

- **Секреты остаются на вашем компьютере.** Пароли и ключи лежат в хранилище учётных данных Windows, а не в файле настроек.
- **Трудно сломать что-то случайно.** Приложение проверяет отпечаток сервера, предупреждает об опасных командах и умеет откатывать то, что сделал ИИ.
- **Всё под рукой.** Серверы, терминал, файлы, статистика, Docker, туннели и ИИ.
- **Русский и английский** интерфейс, тёмная и светлая тема.

## <img src="docs/icons/tour.svg" width="26" height="26" align="top" />&nbsp; Как это выглядит


### Серверы

По умолчанию простые плитки. Если нужно больше, включите живые карточки: у каждого сервера будут видны процессор, память, диск и время отклика.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/ru-servers.png" alt="Плитки" /><br /><sub>Плитки: спокойно, со статусом ключа и бэкапов.</sub></td>
<td width="50%"><img src="docs/screenshots/ru-servers-live.png" alt="Живые карточки" /><br /><sub>Живые карточки: кольца обновляются каждые 15 секунд.</sub></td>
</tr>
</table>

### Дашборд

Процессор, память и подкачка, нагрузка, диски и самые тяжёлые процессы на одной странице. Если что-то не так, например упала служба или заполнился диск, это видно сразу сверху.

<img src="docs/screenshots/ru-dashboard.png" alt="Дашборд" width="900" />

### Терминал

Вкладки, разделение окна, сохранённые команды и режим «Защита», который остановит вас перед чем-нибудь вроде `rm -rf /` на боевом сервере.

<img src="docs/screenshots/ru-terminal.png" alt="Терминал" width="900" />

### Файлы

Слева ваш компьютер, справа сервер. Видно, как идёт передача, архивы можно паковать и распаковывать прямо на сервере, можно менять права и править файлы. Перед сохранением редактор может проверить конфиг на ошибки.

<img src="docs/screenshots/ru-files.png" alt="Файлы" width="900" />

### ИИ-помощник

Скажите, что хотите сделать. Он предложит план, и у каждого шага видна команда и способ её отменить. Пока вы не нажмёте кнопку, ничего не запустится. Шаги идут по порядку, останавливаются на первой ошибке, а одним нажатием всё откатывается. Пароли скрыты от текста, который уходит ИИ.

<img src="docs/screenshots/ru-ai-plan.png" alt="План ИИ" width="900" />

### Туннели

Откройте закрытую базу данных или админку на `127.0.0.1` либо запустите SOCKS5-прокси. Туннели можно запускать вручную или при старте приложения.

<img src="docs/screenshots/ru-tunnels.png" alt="Туннели" width="900" />

### Светлая тема


<img src="docs/screenshots/ru-dashboard-light.png" alt="Светлая тема" width="900" />

## <img src="docs/icons/list.svg" width="26" height="26" align="top" />&nbsp; Что внутри


| Раздел | Что есть |
| --- | --- |
| Подключения | Вход по паролю или ключу, промежуточные серверы, проверка отпечатка, автопереподключение, импорт из `~/.ssh/config` и PuTTY |
| Терминал | Вкладки, разделение окна, сохранённые команды, защита от опасных команд, одна команда на несколько серверов |
| Файлы (SFTP) | Две панели, прогресс, архивы на сервере, права, редактор с проверкой конфигов |
| Мониторинг | Живой дашборд, упавшие службы, диски, топ процессов, время отклика, статус бэкапов |
| Docker | Контейнеры и их состояние |
| Туннели | Проброс локальных портов и SOCKS5, автозапуск |
| ИИ | Работает с Anthropic или любым API, совместимым с OpenAI, три режима (Спрашивать, Читать, Авто), планы с откатом |
| Безопасность | Чек-лист защиты сервера, готовые рецепты усиления |
| Удобство | Палитра команд на <kbd>Ctrl</kbd>+<kbd>K</kbd>, экспорт и импорт данных |

## <img src="docs/icons/privacy.svg" width="26" height="26" align="top" />&nbsp; Безопасность и приватность


- Пароли и приватные ключи хранятся в хранилище учётных данных Windows.
- При первом подключении приложение показывает отпечаток сервера и просит подтвердить его. Если ключ потом изменится, соединение остановится.
- ИИ видит только то, что вы разрешили прочитать, а пароли скрываются. В режиме «Спрашивать» ничего не запускается без вашего нажатия.
- Телеметрии нет. Приложение общается с вашими серверами и, если вы включите, с выбранным ИИ-провайдером.

## <img src="docs/icons/rocket.svg" width="26" height="26" align="top" />&nbsp; Как запустить


Понадобятся [Node.js](https://nodejs.org) 20 или новее, [Rust](https://rustup.rs) и [требования Tauri для Windows](https://tauri.app/start/prerequisites/).

```powershell
git clone https://github.com/TheGudwinn/trovevps.git
cd trovevps
npm install
npm run tauri dev
```

Собрать установщик:

```powershell
npm run tauri build
```

Запустить только интерфейс в браузере (без SSH, удобно для работы над дизайном):

```powershell
npm run dev
```

## <img src="docs/icons/wrench.svg" width="26" height="26" align="top" />&nbsp; Как устроено


```
src/            React 19, TypeScript, Tailwind v4, zustand, TanStack Query, xterm.js
  modules/      серверы, терминал, sftp, дашборд, docker, туннели, ии, настройки
  i18n/         ключ — русский текст, английский лежит рядом
src-tauri/      Rust: russh (SSH, SFTP, туннели), keyring, команды Tauri
```

## <img src="docs/icons/map.svg" width="26" height="26" align="top" />&nbsp; Планы


- [ ] Автообновление и публичные релизы
- [ ] Графики истории на дашборде
- [ ] Сборки для macOS и Linux

## <img src="docs/icons/heart.svg" width="26" height="26" align="top" />&nbsp; Обратная связь


Нашли ошибку или есть идея? Напишите в [Issues](https://github.com/TheGudwinn/trovevps/issues).
