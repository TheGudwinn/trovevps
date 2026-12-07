/** Диагностика сервера: один сценарий собирает факты, правила превращают их в выводы. Без сети и UI. */

export const DIAG_SCRIPT = [
  'S=""; [ "$(id -u)" = 0 ] || S="sudo -n"',
  'echo "cores=$(nproc 2>/dev/null)"',
  'echo "load1=$(cut -d" " -f1 /proc/loadavg 2>/dev/null)"',
  'echo "memtotal=$(awk \'/^MemTotal/{print $2}\' /proc/meminfo)"',
  'echo "memavail=$(awk \'/^MemAvailable/{print $2}\' /proc/meminfo)"',
  'echo "swaptotal=$(awk \'/^SwapTotal/{print $2}\' /proc/meminfo)"',
  'echo "swapfree=$(awk \'/^SwapFree/{print $2}\' /proc/meminfo)"',
  'echo "uptime=$(cut -d. -f1 /proc/uptime)"',
  'echo "reboot=$([ -f /var/run/reboot-required ] && echo 1 || echo 0)"',
  'echo "oom=$($S journalctl -k --since -24h --no-pager 2>/dev/null | grep -ci \'out of memory\\|oom-kill\')"',
  'echo "sshfail=$($S journalctl -u ssh -u sshd --since -1h --no-pager 2>/dev/null | grep -c \'Failed password\\|Invalid user\')"',
  'echo "timesync=$(timedatectl show -p NTPSynchronized --value 2>/dev/null)"',
  'echo "---DISK---"; df -P -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null | tail -n +2 | awk \'{print $6"|"$5}\'',
  'echo "---INODE---"; df -Pi -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null | tail -n +2 | awk \'{print $6"|"$5}\'',
  'echo "---FAILED---"; systemctl --failed --no-legend --plain 2>/dev/null | awk \'{print $1}\'',
  'echo "---DOCKER---"; docker ps -a --filter status=exited --filter status=restarting --format \'{{.Names}}|{{.Status}}\' 2>/dev/null',
  'echo "---ERRORS---"; $S journalctl -p err -S -1h --no-pager -o cat 2>/dev/null | tail -n 15',
  'echo "---TOP---"; ps -eo comm,%cpu,%mem --sort=-%cpu --no-headers 2>/dev/null | head -n 5',
  'echo "---END---"',
].join("\n");

export type Severity = "ok" | "info" | "warn" | "bad";

export interface Finding {
  sev: Severity;
  /** русский шаблон + аргументы: переводится при показе */
  ru: string;
  args: (string | number)[];
}

export interface Facts {
  cores: number;
  load1: number;
  memTotalKb: number;
  memAvailKb: number;
  swapTotalKb: number;
  swapFreeKb: number;
  uptimeSec: number;
  reboot: boolean;
  oom: number;
  sshFail: number;
  timeSync: boolean | null;
  disks: { mount: string; pct: number }[];
  inodes: { mount: string; pct: number }[];
  failed: string[];
  docker: { name: string; status: string }[];
  errors: string[];
  top: { name: string; cpu: number; mem: number }[];
}

function section(out: string, name: string): string[] {
  const m = new RegExp(`---${name}---\\n([\\s\\S]*?)(?=\\n---[A-Z]+---|$)`).exec(out);
  return (m?.[1] ?? "").split("\n").map((l) => l.trimEnd()).filter(Boolean);
}

export function parseFacts(out: string): Facts {
  const head = out.split("---DISK---")[0];
  const kv: Record<string, string> = {};
  for (const l of head.split("\n")) {
    const i = l.indexOf("=");
    if (i > 0) kv[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  const n = (k: string) => (Number.isFinite(Number(kv[k])) && kv[k] !== "" && kv[k] !== undefined ? Number(kv[k]) : 0);
  const pairs = (name: string) =>
    section(out, name)
      .map((l) => l.split("|"))
      .filter((p) => p.length === 2 && /^\d+%$/.test(p[1]))
      .map((p) => ({ mount: p[0], pct: parseInt(p[1], 10) }));
  return {
    cores: n("cores") || 1,
    load1: n("load1"),
    memTotalKb: n("memtotal"),
    memAvailKb: n("memavail"),
    swapTotalKb: n("swaptotal"),
    swapFreeKb: n("swapfree"),
    uptimeSec: n("uptime"),
    reboot: kv.reboot === "1",
    oom: n("oom"),
    sshFail: n("sshfail"),
    timeSync: kv.timesync === "yes" ? true : kv.timesync === "no" ? false : null,
    disks: pairs("DISK"),
    inodes: pairs("INODE"),
    failed: section(out, "FAILED").filter((x) => /\.\w+$/.test(x)),
    docker: section(out, "DOCKER")
      .map((l) => l.split("|"))
      .filter((p) => p.length === 2)
      .map((p) => ({ name: p[0], status: p[1] })),
    errors: section(out, "ERRORS"),
    top: section(out, "TOP")
      .map((l) => l.trim().split(/\s+/))
      .filter((p) => p.length >= 3)
      .map((p) => ({ name: p.slice(0, -2).join(" "), cpu: parseFloat(p[p.length - 2]), mem: parseFloat(p[p.length - 1]) })),
  };
}

export function analyze(f: Facts): Finding[] {
  const r: Finding[] = [];
  const add = (sev: Severity, ru: string, ...args: (string | number)[]) => r.push({ sev, ru, args });

  for (const d of f.disks) {
    if (d.pct >= 95) add("bad", "Диск {0} почти полон: {1}%", d.mount, d.pct);
    else if (d.pct >= 85) add("warn", "Диск {0} заполняется: {1}%", d.mount, d.pct);
  }
  for (const d of f.inodes) if (d.pct >= 90) add("warn", "На диске {0} кончаются inode: {1}%. Обычно это тысячи мелких файлов (сессии, кэш).", d.mount, d.pct);

  const memPct = f.memTotalKb ? Math.round((1 - f.memAvailKb / f.memTotalKb) * 100) : 0;
  if (memPct >= 95) add("bad", "Память занята на {0}%", memPct);
  else if (memPct >= 85) add("warn", "Память занята на {0}%", memPct);
  if (f.swapTotalKb > 0) {
    const swapPct = Math.round((1 - f.swapFreeKb / f.swapTotalKb) * 100);
    if (swapPct >= 60) add("warn", "Подкачка занята на {0}%: серверу не хватает памяти", swapPct);
  } else if (f.memTotalKb && f.memTotalKb < 2_100_000) add("info", "Подкачки нет, а памяти немного. Помогает мастер настройки (swap).");
  if (f.oom > 0) add("bad", "За сутки ядро убивало процессы из-за нехватки памяти: {0} раз", f.oom);

  const loadPerCore = f.load1 / f.cores;
  if (loadPerCore >= 2) add("bad", "Нагрузка {0} на {1} ядер: сервер перегружен", f.load1, f.cores);
  else if (loadPerCore >= 1) add("warn", "Нагрузка {0} на {1} ядер: на пределе", f.load1, f.cores);

  for (const u of f.failed) add("bad", "Служба упала: {0}", u);
  for (const c of f.docker) add("warn", "Контейнер {0}: {1}", c.name, c.status);
  if (f.reboot) add("warn", "Нужна перезагрузка после обновлений");
  if (f.sshFail >= 50) add("warn", "За час {0} неудачных входов по SSH: идёт подбор пароля. Включите fail2ban и вход по ключу.", f.sshFail);
  if (f.timeSync === false) add("info", "Время на сервере не синхронизировано");
  if (f.errors.length > 0) add("warn", "В журнале за час {0} ошибок (последние ниже)", f.errors.length);
  if (r.every((x) => x.sev === "info")) add("ok", "Явных проблем не найдено");
  const order: Record<Severity, number> = { bad: 0, warn: 1, info: 2, ok: 3 };
  return r.sort((a, b) => order[a.sev] - order[b.sev]);
}

/** Короткий текст для помощника: факты и найденное. */
export function reportForAi(f: Facts, findings: Finding[], render: (ru: string, args: (string | number)[]) => string): string {
  const lines = findings.map((x) => `- ${render(x.ru, x.args)}`);
  const top = f.top.map((p) => `${p.name} cpu ${p.cpu}% mem ${p.mem}%`).join("; ");
  return [...lines, top && `top: ${top}`, f.errors.length ? "journal errors:\n" + f.errors.slice(-10).join("\n") : ""].filter(Boolean).join("\n");
}
