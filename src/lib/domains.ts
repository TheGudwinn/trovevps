/** Чистая логика раздела «Домены и SSL»: разбор проверки сервера и сборка команд certbot. */

export interface CertInfo {
  name: string;
  /** дата окончания (ms) или null, если не разобрали */
  endMs: number | null;
  names: string[];
}

export interface DomainsScan {
  ip: string;
  certbot: boolean;
  nginx: boolean;
  timer: boolean;
  root: boolean;
  certs: CertInfo[];
  /** домены из конфигов nginx */
  sites: string[];
}

/** Начало сценария: если не root, используем sudo без пароля. */
const PRE = 'S=""; [ "$(id -u)" = 0 ] || S="sudo -n"';

export const DOMAINS_SCAN = [
  PRE,
  'echo "root=$([ "$(id -u)" = 0 ] && echo 1 || echo 0)"',
  'echo "ip=$(curl -4 -s --max-time 6 https://api.ipify.org 2>/dev/null)"',
  'echo "certbot=$(command -v certbot >/dev/null 2>&1 && echo 1 || echo 0)"',
  'echo "nginx=$(command -v nginx >/dev/null 2>&1 && echo 1 || echo 0)"',
  'echo "timer=$(systemctl is-active certbot.timer 2>/dev/null)"',
  'echo "---CERTS---"',
  'for d in /etc/letsencrypt/live/*/; do n=$(basename "$d"); if $S test -f "$d/cert.pem"; then e=$($S openssl x509 -enddate -noout -in "$d/cert.pem" 2>/dev/null | cut -d= -f2); a=$($S openssl x509 -noout -ext subjectAltName -in "$d/cert.pem" 2>/dev/null | tr -d " \\n"); echo "$n|$e|$a"; fi; done',
  'echo "---SITES---"',
  `$S nginx -T 2>/dev/null | grep -E '^\\s*server_name ' | sed -E 's/^\\s*server_name\\s+//; s/;.*//' | tr ' ' '\\n' | grep -vE '^(_|)$' | sort -u`,
].join("\n");

export function parseDomainsScan(out: string): DomainsScan {
  const [head, rest = ""] = out.split("---CERTS---");
  const [certsPart, sitesPart = ""] = rest.split("---SITES---");
  const kv: Record<string, string> = {};
  for (const l of head.split("\n")) {
    const i = l.indexOf("=");
    if (i > 0) kv[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  const certs: CertInfo[] = [];
  for (const l of certsPart.split("\n")) {
    const p = l.trim().split("|");
    if (p.length < 2 || !p[0]) continue;
    const t = Date.parse(p[1].replace(/\s+/g, " "));
    const names = [...(p[2] ?? "").matchAll(/DNS:([^,\s]+)/g)].map((m) => m[1]);
    certs.push({ name: p[0], endMs: Number.isNaN(t) ? null : t, names: names.length ? names : [p[0]] });
  }
  const sites = sitesPart.split("\n").map((s) => s.trim()).filter((s) => s && isDomain(s.replace(/^\*\./, "")));
  return {
    ip: /^\d{1,3}(\.\d{1,3}){3}$/.test(kv.ip ?? "") ? kv.ip : "",
    certbot: kv.certbot === "1",
    nginx: kv.nginx === "1",
    timer: kv.timer === "active",
    root: kv.root === "1",
    certs,
    sites,
  };
}

export function daysLeft(endMs: number | null, now = Date.now()): number | null {
  return endMs === null ? null : Math.floor((endMs - now) / 86_400_000);
}

const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const isDomain = (s: string) => DOMAIN_RE.test(s.trim());

/** Домены через запятую или пробел. null, если хоть один неверный. */
export function parseDomains(s: string): string[] | null {
  const parts = s.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0 || parts.length > 20) return null;
  if (!parts.every(isDomain)) return null;
  return [...new Set(parts)];
}

export const isEmail = (s: string) => /^[^\s@'";|&$`\\]+@[^\s@'";|&$`\\]+\.[a-z]{2,}$/i.test(s.trim());

/** Названия из nginx, которые ещё не покрыты ни одним сертификатом. */
export function uncovered(sites: string[], certs: CertInfo[]): string[] {
  const covered = new Set<string>();
  const wild: string[] = [];
  for (const c of certs) for (const n of c.names) (n.startsWith("*.") ? wild.push(n.slice(1)) : covered.add(n.toLowerCase()));
  return sites.filter((s) => {
    const x = s.toLowerCase();
    if (covered.has(x)) return false;
    return !wild.some((w) => x.endsWith(w) && x.split(".").length === w.split(".").length);
  });
}

export interface IssueOpts {
  domains: string[];
  email: string;
  redirect: boolean;
  nginx: boolean;
}

export function issueScript(o: IssueOpts): string {
  const d = o.domains.map((x) => `-d ${x}`).join(" ");
  const plugin = o.nginx ? "--nginx" : "--standalone";
  return `S=""; [ "$(id -u)" = 0 ] || S="sudo -n"; $S certbot ${plugin} ${d} --non-interactive --agree-tos -m ${o.email.trim()} ${o.redirect && o.nginx ? "--redirect" : ""} 2>&1`.replace(/\s+2>&1$/, " 2>&1").replace(/ {2,}/g, " ");
}

export const INSTALL_CERTBOT =
  'S=""; [ "$(id -u)" = 0 ] || S="sudo -n"; export DEBIAN_FRONTEND=noninteractive; $S apt-get update -y && $S apt-get install -y certbot python3-certbot-nginx 2>&1';

export const RENEW_SCRIPT = 'S=""; [ "$(id -u)" = 0 ] || S="sudo -n"; $S certbot renew 2>&1';
export const RENEW_TEST_SCRIPT = 'S=""; [ "$(id -u)" = 0 ] || S="sudo -n"; $S certbot renew --dry-run 2>&1';

/** Что видит сам сервер при запросе этого домена. */
export const dnsScript = (domain: string) => `getent ahostsv4 ${domain} | awk '{print $1; exit}'`;
