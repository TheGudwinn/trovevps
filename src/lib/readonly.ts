/** Команды, которые только читают. ИИ может запускать их сам, если это включено в настройках. */
const SAFE = new Set([
  "ls", "df", "du", "free", "uptime", "uname", "whoami", "id", "hostname", "date", "cat", "head", "tail", "wc", "grep", "egrep",
  "ps", "top", "ss", "netstat", "lsblk", "lscpu", "lsof", "stat", "file", "find", "which", "whereis", "pwd", "echo", "printf",
  "journalctl", "dmesg", "env", "nproc", "tree", "sort", "uniq", "cut", "awk", "tr", "basename", "dirname", "readlink", "ip",
]);

const SAFE_SUB: Record<string, string[]> = {
  systemctl: ["status", "is-active", "is-enabled", "list-units", "list-unit-files", "list-timers", "show", "cat"],
  docker: ["ps", "images", "logs", "inspect", "stats", "info", "version", "system df", "volume ls", "network ls"],
  pm2: ["list", "ls", "jlist", "status", "logs", "describe"],
  git: ["status", "log", "diff", "branch", "remote", "show"],
  nginx: ["-t", "-T", "-v"],
  apt: ["list"],
  ufw: ["status"],
};

/** Файлы с секретами: даже чтение не отдаём ИИ без подтверждения. */
const SECRET = /(\.env\b|id_rsa|id_ed25519|\.pem\b|\.key\b|shadow|\.pgpass|credentials|\.npmrc|\.netrc|secret|passwd\s*$|\/\.ssh\/)/i;

// Всё, что может писать, подменять или запускать другое: пайпы в sh/bash, подстановки, перенаправление в файл, sudo.
const UNSAFE = /(>|<\(|\$\(|`|\bsudo\b|\|\s*(ba|z)?sh\b|\btee\b|\bxargs\b|\bsed\s+(-\S*i)|\bfind\b.*(-delete|-exec|-ok)|\bawk\b.*(system|>))/;

/** true, если команда состоит только из безопасных чтений. Неизвестное считается небезопасным. */
export function isReadOnly(command: string): boolean {
  const c = command.trim();
  if (!c || c.length > 600 || UNSAFE.test(c) || SECRET.test(c)) return false;
  if (/&(?!&)/.test(c) && !/&&/.test(c)) return false;
  for (const part of c.split(/&&|\|\||;|\|/)) {
    const words = part.trim().split(/\s+/);
    const bin = words[0]?.replace(/^.*\//, "");
    if (!bin) return false;
    if (SAFE.has(bin)) continue;
    const subs = SAFE_SUB[bin];
    if (!subs) return false;
    const rest = words.slice(1).filter((w) => !w.startsWith("--") || bin === "nginx");
    const two = rest.slice(0, 2).join(" ");
    if (!subs.some((s) => rest[0] === s || two === s)) return false;
  }
  return true;
}
