<div align="center">

<img src="public/logo.svg" width="84" alt="TroveVPS" />

# TroveVPS

**A desktop app for people who run their own servers.**
Terminal, files, server stats, tunnels and an AI helper, all in one window.

[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-russh-DEA584?style=flat-square&logo=rust&logoColor=white)](https://github.com/Eugeny/russh)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Tailwind 4](https://img.shields.io/badge/Tailwind-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square&logo=windows&logoColor=white)

**English** · [Русский](README.ru.md)

<br />

<img src="docs/screenshots/en-servers.png" alt="TroveVPS, the servers screen" width="900" />

</div>

<br />

## <img src="docs/icons/compass.svg" width="26" height="26" align="top" />&nbsp; What it is

TroveVPS is a Windows app for connecting to your Linux servers over SSH. You can open a terminal, move files, see how loaded a server is, forward ports and ask an AI to help. It tries to be calm and clear, and it warns you before you do something risky.

A few things I care about:

- **Your secrets stay on your computer.** Passwords and keys go into the Windows credential store, not into a settings file.
- **It is hard to break things by accident.** The app checks the server's fingerprint, warns about dangerous commands and can undo what the AI did.
- **Everything is in one place.** Servers, terminal, files, stats, Docker, tunnels and AI.
- **Russian and English** interface, dark and light theme.

## <img src="docs/icons/tour.svg" width="26" height="26" align="top" />&nbsp; A quick look


### Servers

Simple tiles by default. If you want more, switch to live cards: each server shows CPU, memory, disk and response time.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/en-servers.png" alt="Tiles" /><br /><sub>Tiles: quiet, with key and backup status.</sub></td>
<td width="50%"><img src="docs/screenshots/en-servers-live.png" alt="Live cards" /><br /><sub>Live cards: the rings refresh every 15 seconds.</sub></td>
</tr>
</table>

### Dashboard

CPU, memory and swap, load, disks and the heaviest processes on one page. If something is wrong, like a failed service or a full disk, you see it at the top.

<img src="docs/screenshots/en-dashboard.png" alt="Dashboard" width="900" />

### Terminal

Tabs, split view, saved commands, and a Protection mode that stops you before something like `rm -rf /` on a production server.

<img src="docs/screenshots/en-terminal.png" alt="Terminal" width="900" />

### Files

Your computer on the left, the server on the right. You can see transfer progress, pack and unpack archives right on the server, change permissions and edit files. Before saving a config, the editor can check it for errors.

<img src="docs/screenshots/en-files.png" alt="Files" width="900" />

### AI helper

Tell it what you want. It suggests a plan, and every step shows the command and how to undo it. Nothing runs until you press the button. Steps run in order, stop at the first error, and one click rolls everything back. Passwords are hidden from the text sent to the AI.

<img src="docs/screenshots/en-ai-plan.png" alt="AI plan" width="900" />

### Tunnels

Open a closed database or admin panel on `127.0.0.1`, or start a SOCKS5 proxy. Tunnels can start by hand or when the app launches.

<img src="docs/screenshots/en-tunnels.png" alt="Tunnels" width="900" />

### Light theme


<img src="docs/screenshots/en-dashboard-light.png" alt="Light theme" width="900" />

## <img src="docs/icons/list.svg" width="26" height="26" align="top" />&nbsp; What is inside


| Area | What you get |
| --- | --- |
| Connections | Password or key login, jump hosts, fingerprint check, auto-reconnect, import from `~/.ssh/config` and PuTTY |
| Terminal | Tabs, split view, saved commands, protection from dangerous commands, one command on many servers |
| Files (SFTP) | Two panes, progress, archives on the server, permissions, editor with config checks |
| Monitoring | Live dashboard, failed services, disks, top processes, response time, backup status |
| Docker | Containers and their state |
| Tunnels | Local port forwarding and SOCKS5, autostart |
| AI | Works with Anthropic or any OpenAI-compatible API, three modes (Ask, Read, Auto), plans with rollback |
| Security | Server security checklist, ready-made hardening recipes |
| Comfort | Command palette on <kbd>Ctrl</kbd>+<kbd>K</kbd>, export and import of your data |

## <img src="docs/icons/privacy.svg" width="26" height="26" align="top" />&nbsp; Security and privacy


- Passwords and private keys are stored in the Windows credential store.
- On the first connection the app shows the server's fingerprint and asks you to confirm it. If the key changes later, the connection is stopped.
- The AI sees only what you let it read, and passwords are masked. In Ask mode nothing runs without your click.
- There is no telemetry. The app talks to your servers and, if you turn it on, to the AI provider you chose.

## <img src="docs/icons/rocket.svg" width="26" height="26" align="top" />&nbsp; Getting started


You need [Node.js](https://nodejs.org) 20 or newer, [Rust](https://rustup.rs) and the [Tauri requirements for Windows](https://tauri.app/start/prerequisites/).

```powershell
git clone https://github.com/TheGudwinn/trovevps.git
cd trovevps
npm install
npm run tauri dev
```

To build an installer:

```powershell
npm run tauri build
```

To run just the interface in a browser (no SSH, handy for design work):

```powershell
npm run dev
```

## <img src="docs/icons/wrench.svg" width="26" height="26" align="top" />&nbsp; How it is built


```
src/            React 19, TypeScript, Tailwind v4, zustand, TanStack Query, xterm.js
  modules/      servers, terminal, sftp, dashboard, docker, tunnels, ai, settings
  i18n/         the Russian text is the key, English sits next to it
src-tauri/      Rust: russh (SSH, SFTP, tunnels), keyring, Tauri commands
```

## <img src="docs/icons/map.svg" width="26" height="26" align="top" />&nbsp; Plans


- [ ] Auto-update and public releases
- [ ] History charts on the dashboard
- [ ] macOS and Linux builds

## <img src="docs/icons/heart.svg" width="26" height="26" align="top" />&nbsp; Feedback


Found a bug or have an idea? Open an [issue](https://github.com/TheGudwinn/trovevps/issues).
