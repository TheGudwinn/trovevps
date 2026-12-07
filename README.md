<div align="center">

<img src="docs/banner.en.svg" alt="TroveVPS" width="900" />

<br />

[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-russh-DEA584?style=flat-square&logo=rust&logoColor=white)](https://github.com/Eugeny/russh)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Tailwind 4](https://img.shields.io/badge/Tailwind-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square&logo=windows&logoColor=white)

**English** · [Русский](README.ru.md)

**Website:** [trovevps.guddion.ru](https://trovevps.guddion.ru/en/) · [SSH client for Windows](https://trovevps.guddion.ru/en/ssh-client-for-windows/) · [PuTTY and WinSCP alternative](https://trovevps.guddion.ru/en/putty-winscp-alternative/) · [SSH tunnel to a database](https://trovevps.guddion.ru/en/ssh-tunnel-to-database/)

[Overview](#overview) · [Tour](#tour) · [Features](#features) · [Security](#security) · [Run it](#run-it) · [Plans](#plans)

<img src="docs/screenshots/en-servers-live.png" alt="TroveVPS" width="900" />

</div>

## Overview

TroveVPS is a Windows app for working with Linux servers over SSH. Open a terminal, move files, check how loaded a server is, forward ports, or ask an AI for help. The interface is calm and clear, and the app warns you before anything risky.

<table>
<tr>
<td width="33%" valign="top"><img src="docs/icons/lock.svg" width="28" height="28" /><br /><b>Secrets stay with you</b><br /><sub>Passwords and keys live in the Windows credential store, not in a settings file.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/shield.svg" width="28" height="28" /><br /><b>Hard to break things</b><br /><sub>Fingerprint check, warnings for dangerous commands, undo for what the AI did.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/compass.svg" width="28" height="28" /><br /><b>Everything in one place</b><br /><sub>Servers, terminal, files, stats, Docker, tunnels and AI in one window.</sub></td>
</tr>
</table>

## Tour

### Servers

Simple tiles by default. Switch to live cards when you want CPU, memory, disk and response time for every server at a glance.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/en-servers.png" alt="Tiles" /><br /><b>Tiles</b><br /><sub>Quiet, with key and backup status.</sub></td>
<td width="50%" valign="top"><img src="docs/screenshots/en-servers-live.png" alt="Live cards" /><br /><b>Live cards</b><br /><sub>Rings refresh every 15 seconds.</sub></td>
</tr>
</table>

### Dashboard

CPU, memory and swap, load, disks and the heaviest processes on one page. If something is wrong, like a failed service or a full disk, it shows at the top.

<img src="docs/screenshots/en-dashboard.png" alt="Dashboard" width="900" />

### Terminal and files

The terminal has tabs, split view, saved commands and a Protection mode that stops you before something like `rm -rf /`. The file manager shows your computer and the server side by side, packs and unpacks archives right on the server, and checks configs before you save them.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/en-terminal.png" alt="Terminal" /><br /><b>Terminal</b><br /><sub>Snippets on the right, Protection on top.</sub></td>
<td width="50%" valign="top"><img src="docs/screenshots/en-files.png" alt="Files" /><br /><b>Files</b><br /><sub>Two panes with transfer progress.</sub></td>
</tr>
</table>

### AI helper and tunnels

Tell the AI what you want. It suggests a plan, and every step shows its command and how to undo it. Nothing runs until you press the button, steps stop at the first error, and one click rolls everything back. Tunnels open a closed database or panel on `127.0.0.1`, or start a SOCKS5 proxy.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/en-ai-plan.png" alt="AI plan" /><br /><b>AI plan</b><br /><sub>Review, run, roll back.</sub></td>
<td width="50%" valign="top"><img src="docs/screenshots/en-tunnels.png" alt="Tunnels" /><br /><b>Tunnels</b><br /><sub>Forwarded ports and a SOCKS5 proxy.</sub></td>
</tr>
</table>

<details>
<summary><b>Light theme</b></summary>

<img src="docs/screenshots/en-dashboard-light.png" alt="Light theme" width="900" />

</details>

## Features

<table>
<tr>
<td width="33%" valign="top"><img src="docs/icons/server.svg" width="28" height="28" /><br /><b>Connections</b><br /><sub>Password or key, jump hosts, auto-reconnect, import from ssh config and PuTTY.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/terminal.svg" width="28" height="28" /><br /><b>Terminal</b><br /><sub>Tabs, split view, saved commands, one command on many servers.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/files.svg" width="28" height="28" /><br /><b>Files (SFTP)</b><br /><sub>Two panes, archives on the server, permissions, editor with config checks.</sub></td>
</tr>
<tr>
<td width="33%" valign="top"><img src="docs/icons/gauge.svg" width="28" height="28" /><br /><b>Monitoring</b><br /><sub>Live dashboard, failed services, disks, top processes, backup status.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/tunnel.svg" width="28" height="28" /><br /><b>Tunnels</b><br /><sub>Local port forwarding and SOCKS5, autostart.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/ai.svg" width="28" height="28" /><br /><b>AI</b><br /><sub>Anthropic or any OpenAI-compatible API. Ask, Read and Auto modes, plans with rollback.</sub></td>
</tr>
<tr>
<td width="33%" valign="top"><img src="docs/icons/list.svg" width="28" height="28" /><br /><b>Security checks</b><br /><sub>A server security checklist and ready-made hardening recipes.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/theme.svg" width="28" height="28" /><br /><b>Looks</b><br /><sub>Dark and light theme, Russian and English.</sub></td>
<td width="33%" valign="top"><img src="docs/icons/compass.svg" width="28" height="28" /><br /><b>Comfort</b><br /><sub>Command palette on Ctrl+K, export and import of your data.</sub></td>
</tr>
</table>

## Security

- Passwords and private keys are stored in the Windows credential store.
- On the first connection the app shows the server's fingerprint and asks you to confirm it. If the key changes later, the connection is stopped.
- The AI sees only what you let it read, and passwords are masked. In Ask mode nothing runs without your click.
- There is no telemetry. The app talks to your servers and, if you turn it on, to the AI provider you chose.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer, [Rust](https://rustup.rs) and the [Tauri requirements for Windows](https://tauri.app/start/prerequisites/).

```powershell
git clone https://github.com/TheGudwinn/trovevps.git
cd trovevps
npm install
npm run tauri dev
```

Build an installer with `npm run tauri build`. To run only the interface in a browser (no SSH, handy for design work), use `npm run dev`.

<details>
<summary><b>How it is built</b></summary>

```
src/            React 19, TypeScript, Tailwind v4, zustand, TanStack Query, xterm.js
  modules/      servers, terminal, sftp, dashboard, docker, tunnels, ai, settings
  i18n/         the Russian text is the key, English sits next to it
src-tauri/      Rust: russh (SSH, SFTP, tunnels), keyring, Tauri commands
```

</details>

## Plans

- [ ] Auto-update and public releases
- [ ] History charts on the dashboard
- [ ] macOS and Linux builds

Found a bug or have an idea? Open an [issue](https://github.com/TheGudwinn/trovevps/issues).

## License

GPL-3.0, see [LICENSE](LICENSE).
