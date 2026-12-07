/** Чистая логика мастера настройки сервера: разбор проверки и сборка команд. Без обращений к сети и UI. */

export interface ScanState {
  root: boolean;
  apt: boolean;
  sshPort: number;
  passAuth: boolean;
  keys: number;
  ufw: "active" | "inactive" | "missing";
  fail2ban: boolean;
  unattended: boolean;
  swapMb: number;
  pending: number;
}

export const SCAN_CMD = [
  'echo "root=$([ "$(id -u)" = 0 ] && echo 1 || echo 0)"',
  'echo "apt=$(command -v apt-get >/dev/null 2>&1 && echo 1 || echo 0)"',
  'echo "sshport=$( (sshd -T 2>/dev/null || /usr/sbin/sshd -T 2>/dev/null) | awk \'/^port /{print $2; exit}\')"',
  'echo "passauth=$( (sshd -T 2>/dev/null || /usr/sbin/sshd -T 2>/dev/null) | awk \'/^passwordauthentication /{print $2; exit}\')"',
  'echo "keys=$(grep -cE \'^(ssh-|ecdsa-|sk-)\' ~/.ssh/authorized_keys 2>/dev/null || true)"',
  'echo "ufw=$(command -v ufw >/dev/null 2>&1 && (ufw status 2>/dev/null | head -1 | grep -qi \'status: active\' && echo active || echo inactive) || echo missing)"',
  'echo "f2b=$(systemctl is-active fail2ban 2>/dev/null)"',
  'echo "uu=$(dpkg -s unattended-upgrades >/dev/null 2>&1 && echo 1 || echo 0)"',
  'echo "swap=$(free -m 2>/dev/null | awk \'/^Swap/{print $2}\')"',
  'echo "pending=$(apt list --upgradable 2>/dev/null | grep -c upgradable || true)"',
].join("; ");

export function parseScan(out: string): ScanState {
  const kv: Record<string, string> = {};
  for (const l of out.split("\n")) {
    const i = l.indexOf("=");
    if (i > 0) kv[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  const num = (k: string, d = 0) => (/^\d+$/.test(kv[k] ?? "") ? Number(kv[k]) : d);
  return {
    root: kv.root === "1",
    apt: kv.apt === "1",
    sshPort: num("sshport", 22) || 22,
    passAuth: (kv.passauth ?? "yes") !== "no",
    keys: num("keys"),
    ufw: kv.ufw === "active" ? "active" : kv.ufw === "inactive" ? "inactive" : "missing",
    fail2ban: kv.f2b === "active",
    unattended: kv.uu === "1",
    swapMb: num("swap"),
    pending: num("pending"),
  };
}

const KEY_RE = /^(ssh-(rsa|ed25519)|ecdsa-sha2-nistp\d+|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+[A-Za-z0-9+/=]+(\s+[^\r\n]*)?$/;

export const isPublicKey = (s: string) => KEY_RE.test(s.trim());

/** Порты через запятую или пробел: только числа 1..65535. null, если есть мусор. */
export function parsePorts(s: string): number[] | null {
  const parts = s.split(/[\s,]+/).filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,5}$/.test(p)) return null;
    const n = Number(p);
    if (n < 1 || n > 65535) return null;
    out.push(n);
  }
  return [...new Set(out)];
}

export type StepId = "key" | "update" | "ufw" | "fail2ban" | "auto" | "nopass" | "swap";

const APT = "export DEBIAN_FRONTEND=noninteractive; ";

export function stepScript(id: StepId, o: { sshPort: number; ports: number[]; key: string; swapGb: number }): string {
  switch (id) {
    case "key": {
      const k = o.key.trim().replace(/'/g, "");
      return `mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && (grep -qxF '${k}' ~/.ssh/authorized_keys || echo '${k}' >> ~/.ssh/authorized_keys) && chmod 600 ~/.ssh/authorized_keys && echo 'Ключ добавлен'`;
    }
    case "update":
      return `${APT}apt-get update -y && apt-get upgrade -y && echo 'Обновлено'; [ -f /var/run/reboot-required ] && echo 'Нужна перезагрузка сервера' || true`;
    case "ufw": {
      const allow = [o.sshPort, 80, 443, ...o.ports].filter((p, i, a) => a.indexOf(p) === i);
      // SSH-порт разрешаем первым, до включения: иначе можно потерять доступ
      return `${APT}(command -v ufw >/dev/null || apt-get install -y ufw) && ${allow.map((p) => `ufw allow ${p}/tcp`).join(" && ")} && ufw --force enable && ufw status`;
    }
    case "fail2ban":
      return `${APT}apt-get install -y fail2ban && systemctl enable --now fail2ban && systemctl is-active fail2ban`;
    case "auto":
      return `${APT}apt-get install -y unattended-upgrades && printf 'APT::Periodic::Update-Package-Lists "1";\\nAPT::Periodic::Unattended-Upgrade "1";\\n' > /etc/apt/apt.conf.d/20auto-upgrades && echo 'Автообновления включены'`;
    case "nopass":
      return [
        "set -e",
        "f=/etc/ssh/sshd_config.d/00-vpsdesk.conf",
        "if grep -qiE '^Include.*sshd_config.d' /etc/ssh/sshd_config; then",
        "  mkdir -p /etc/ssh/sshd_config.d",
        "  printf 'PasswordAuthentication no\\nKbdInteractiveAuthentication no\\n' > $f",
        "else",
        "  cp /etc/ssh/sshd_config /etc/ssh/sshd_config.vpsdesk.bak",
        "  sed -i -E 's/^#?[[:space:]]*PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config",
        "fi",
        "if sshd -t; then (systemctl reload ssh 2>/dev/null || systemctl reload sshd); echo 'Вход по паролю отключён'; else rm -f $f; [ -f /etc/ssh/sshd_config.vpsdesk.bak ] && cp /etc/ssh/sshd_config.vpsdesk.bak /etc/ssh/sshd_config; echo 'Проверка sshd -t не прошла, изменения отменены'; exit 1; fi",
      ].join("\n");
    case "swap": {
      const g = Math.min(Math.max(Math.round(o.swapGb) || 1, 1), 16);
      return `[ -f /swapfile ] && { echo 'Файл /swapfile уже есть'; exit 1; }; (fallocate -l ${g}G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=${g * 1024}) && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && (grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab) && free -m`;
    }
  }
}

/** Оборачивает сценарий для отправки одной командой. Не root: через sudo без пароля. */
export function wrap(script: string, root: boolean): string {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(script)));
  return `echo '${b64}' | base64 -d | ${root ? "bash" : "sudo -n bash"} 2>&1`;
}
