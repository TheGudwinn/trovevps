<div align="center">

<img src="public/logo.svg" width="84" alt="TroveVPS" />

# TroveVPS

**Your servers in one calm window.**
SSH terminal, files, dashboard, tunnels and an AI helper that asks before it acts.

[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-russh-DEA584?style=flat-square&logo=rust&logoColor=white)](https://github.com/Eugeny/russh)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Tailwind 4](https://img.shields.io/badge/Tailwind-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square&logo=windows&logoColor=white)](#-getting-started)

**English** · [Русский](README.ru.md)

<br />

<img src="docs/screenshots/en-servers.png" alt="TroveVPS: servers" width="900" />

</div>

<br />

## ✨ Why TroveVPS

Most SSH clients look like 2008. TroveVPS is a desktop app for people who run a few VPS boxes and want to **see what is going on, fix it, and not break anything**: a dark graphite interface, big rounded shapes, calm animations, and safety rails built in rather than bolted on.

- 🔐 **Secrets stay local.** Passwords and keys live in the Windows credential store, never in a config file.
- 🧭 **One window for everything.** Servers, terminal, SFTP, metrics, Docker, tunnels, AI.
- 🛟 **Guard rails.** Fingerprint check on first connect, a warning before dangerous commands, rollback for AI plans.
- 🌍 **Two languages.** Full Russian and English UI, switch on the fly.
- 🌗 **Dark and light themes**, and `prefers-reduced-motion` is respected.

## 🖼 Tour

### Servers: two ways to look at them

Plain tiles by default, or switch to **live cards** with CPU, memory and disk rings and response time for each server.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/en-servers.png" alt="Tiles" /><br /><sub><b>Tiles.</b> Quiet, with key and backup status.</sub></td>
<td width="50%"><img src="docs/screenshots/en-servers-live.png" alt="Live cards" /><br /><sub><b>Live cards.</b> Rings update every 15 seconds.</sub></td>
</tr>
</table>

### Dashboard: one look, whole server

CPU, memory with swap, load average, disks with free space and the heaviest processes. If something is wrong (failed services, a full disk) a red notice says so first.

<img src="docs/screenshots/en-dashboard.png" alt="Dashboard" width="900" />

### Terminal, with a safety net

Tabs, split view, snippets (your own and ready-made), and a **Protection** mode that stops you before `rm -rf /` on a production box.

<img src="docs/screenshots/en-terminal.png" alt="Terminal" width="900" />

### Files: two panes, drag in either direction

Local on the left, server on the right. Transfers with progress, archives packed and unpacked **on the server**, permissions, a built-in editor that checks configs before saving.

<img src="docs/screenshots/en-files.png" alt="Files" width="900" />

### AI helper that asks first

Describe the goal. The assistant proposes a **plan**: every step shows its command and how to undo it. You approve, steps run in order and stop on the first error, and one click rolls everything back. Output sent to the AI has passwords hidden.

<img src="docs/screenshots/en-ai-plan.png" alt="AI plan" width="900" />

### Tunnels

Forward a remote database or panel to `127.0.0.1`, or raise a SOCKS5 proxy. Start manually or on app launch.

<img src="docs/screenshots/en-tunnels.png" alt="Tunnels" width="900" />

### Light theme

<img src="docs/screenshots/en-dashboard-light.png" alt="Light theme" width="900" />

## 🧰 Features

| Area | What you get |
| --- | --- |
| **Connections** | Password or key auth, jump hosts, host fingerprint confirmation, auto-reconnect, import from `~/.ssh/config` and PuTTY |
| **Terminal** | Tabs, split view, snippets, dangerous-command guard, bulk commands over several servers |
| **Files (SFTP)** | Dual-pane manager, progress, archive and extract on the server, permissions, editor with config checks |
| **Monitoring** | Live dashboard, failed services, disks, top processes, response time, backup badges |
| **Docker** | Containers and their state at a glance |
| **Tunnels** | Local port forwarding and SOCKS5, autostart |
| **AI** | OpenAI-compatible or Anthropic provider, Ask / Read / Auto modes, plans with rollback |
| **Security** | Server security checklist, recipes for common hardening, secrets in the OS store |
| **Comfort** | Command palette <kbd>Ctrl</kbd>+<kbd>K</kbd>, export and import of data, RU / EN, dark / light |

## 🔒 Security and privacy

- Passwords and private keys are kept in the **Windows credential store** (via `keyring`).
- The first connection shows the server's **fingerprint**; a changed key is a hard stop.
- The AI gets only what you let it read, with passwords masked. In *Ask* mode nothing runs without your click.
- No telemetry. The app talks to your servers and, if you enable it, to the AI provider you chose.

## 🚀 Getting started

You need [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for Windows.

```powershell
git clone https://github.com/TheGudwinn/trovevps.git
cd trovevps
npm install
npm run tauri dev
```

Build an installer:

```powershell
npm run tauri build
```

Run only the interface in a browser (no SSH, handy for design work):

```powershell
npm run dev
```

## 🏗 Under the hood

```
src/            React 19 + TypeScript, Tailwind v4, zustand, TanStack Query, xterm.js
  modules/      servers · terminal · sftp · dashboard · docker · tunnels · ai · settings
  i18n/         Russian text is the key, English lives next to it
src-tauri/      Rust: russh (SSH, SFTP, tunnels), keyring, Tauri commands
```

## 🗺 Roadmap

- [ ] Auto-update and public releases
- [ ] More dashboard history (charts over time)
- [ ] macOS and Linux builds

## 🤝 Contributing

Ideas and bug reports are welcome in [Issues](https://github.com/TheGudwinn/trovevps/issues).

<div align="center"><sub>Made with care for people who keep servers alive.</sub></div>
