import type { Container, Inventory, PortInfo, ProjectInfo, ServiceInfo, Site, SiteHealth } from "../api/tools";
import { t } from "../i18n";

export type CardKind = "site" | "bot" | "container" | "service" | "folder";

export interface Problem {
  tone: "warn" | "danger";
  text: string;
}

export interface Card {
  id: string;
  name: string;
  kinds: CardKind[];
  sites: Site[];
  services: ServiceInfo[];
  containers: Container[];
  folder: ProjectInfo | null;
  ports: PortInfo[];
  sizeKb: number | null;
  problems: Problem[];
  /** Всё, что описывает этот проект, одной строкой для поиска. */
  haystack: string;
}

export interface HealthInfo {
  code: number | null;
  days: number | null;
}

const portNum = (addr: string) => addr.slice(addr.lastIndexOf(":") + 1);
const within = (path: string, root: string) => path === root || path.startsWith(root + "/");
const isPublic = (addr: string) => addr.startsWith("0.0.0.0:") || addr.startsWith("[::]:") || addr.startsWith("*:");
const baseName = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
const isRunning = (s: string) => s === "active" || s === "online";

export function proxyPort(proxy: string | null): string | null {
  const m = proxy?.match(/:(\d{2,5})(?:\/|$)/);
  return m ? m[1] : null;
}

export function healthMap(list: SiteHealth[] | undefined): Map<string, HealthInfo> {
  const map = new Map<string, HealthInfo>();
  for (const h of list ?? []) {
    const t = h.certEnd ? Date.parse(h.certEnd) : NaN;
    map.set(h.domain, { code: h.code, days: Number.isFinite(t) ? Math.floor((t - Date.now()) / 86_400_000) : null });
  }
  return map;
}

/** Домены, которые стоит проверять на здоровье: настоящие имена без шаблонов. */
export function domainsOf(inv: Inventory): string[] {
  const out = new Set<string>();
  for (const s of inv.sites) for (const n of s.names) if (n.includes(".") && !n.includes("*") && n !== "localhost") out.add(n);
  return [...out].slice(0, 30);
}

/** Домены карточки: без дублей из блоков :80 и :443, без www-двойников. HTTPS, если он есть хотя бы в одном блоке. */
export function cardDomains(c: Card, inv?: Inventory): { n: string; ssl: boolean }[] {
  const ssl = new Map<string, boolean>();
  const all = inv ? inv.sites : c.sites;
  for (const s of all) for (const n of s.names) if (n && n !== "_" && !n.includes("*")) ssl.set(n, (ssl.get(n) ?? false) || s.ssl);
  const out = new Map<string, boolean>();
  for (const s of c.sites) for (const n of s.names) if (n && n !== "_" && !n.includes("*")) out.set(n, ssl.get(n) ?? s.ssl);
  return [...out].filter(([n]) => !(n.startsWith("www.") && out.has(n.slice(4)))).map(([n, v]) => ({ n, ssl: v }));
}

class Dsu {
  private p = new Map<string, string>();
  find(x: string): string {
    if (!this.p.has(x)) this.p.set(x, x);
    let r = x;
    while (this.p.get(r) !== r) r = this.p.get(r)!;
    this.p.set(x, r);
    return r;
  }
  union(a: string, b: string) {
    this.p.set(this.find(a), this.find(b));
  }
}

/** Склеивает сайты, службы, контейнеры, папки и порты в проекты по общим папкам и портам. */
export function buildCards(inv: Inventory, health: Map<string, HealthInfo>): { cards: Card[]; strayPorts: PortInfo[] } {
  const d = new Dsu();
  const deepest = (path: string | null | undefined) =>
    path ? inv.projects.filter((p) => within(path, p.path)).sort((a, b) => b.path.length - a.path.length)[0] : undefined;

  // Связь «сущность — общий узел» (папка или порт). Если к узлу липнет слишком много
  // сайтов, служб и контейнеров, это общий каталог или общий порт: по нему не склеиваем.
  const hubs = new Map<string, Set<string>>();
  const link = (entity: string, hub: string) => {
    if (!hubs.has(hub)) hubs.set(hub, new Set());
    hubs.get(hub)!.add(entity);
  };

  inv.sites.forEach((s, i) => {
    d.find(`s:${i}`);
    const proj = deepest(s.root);
    if (proj) link(`s:${i}`, `p:${proj.path}`);
    const port = proxyPort(s.proxy);
    if (port) {
      inv.ports.forEach((pt, j) => portNum(pt.port) === port && link(`s:${i}`, `o:${j}`));
      inv.containers.forEach((c) => new RegExp(`:${port}->`).test(c.ports) && link(`s:${i}`, `c:${c.name}`));
    }
  });
  inv.containers.forEach((c) => {
    d.find(`c:${c.name}`);
    const proj = deepest(c.workdir);
    if (proj) link(`c:${c.name}`, `p:${proj.path}`);
    for (const m of c.ports.matchAll(/(?:0\.0\.0\.0|\[::\]|127\.0\.0\.1):(\d+)->/g)) {
      inv.ports.forEach((pt, j) => portNum(pt.port) === m[1] && link(`c:${c.name}`, `o:${j}`));
    }
  });
  inv.services.forEach((sv) => {
    d.find(`v:${sv.source}:${sv.name}`);
    const proj = deepest(sv.workdir);
    if (proj) link(`v:${sv.source}:${sv.name}`, `p:${proj.path}`);
  });
  inv.ports.forEach((pt, j) => {
    d.find(`o:${j}`);
    const proj = deepest(pt.cwd);
    if (proj) link(`o:${j}`, `p:${proj.path}`);
    else if (pt.cwd) {
      // Служба без своей папки в списке проектов: связываем по рабочей папке.
      const sv = inv.services.find((x) => x.workdir && within(pt.cwd!, x.workdir) && x.workdir !== "/");
      if (sv) link(`o:${j}`, `v:${sv.source}:${sv.name}`);
    }
  });
  const HUB_LIMIT = 4;
  for (const [hub, ents] of hubs) {
    const owners = [...ents].filter((e) => !e.startsWith("o:")).length;
    if (owners > HUB_LIMIT) continue;
    for (const e of ents) d.union(e, hub);
  }
  inv.projects.forEach((p) => d.find(`p:${p.path}`));

  const groups = new Map<string, Card>();
  const get = (key: string): Card => {
    const root = d.find(key);
    let c = groups.get(root);
    if (!c) {
      c = { id: root, name: "", kinds: [], sites: [], services: [], containers: [], folder: null, ports: [], sizeKb: null, problems: [], haystack: "" };
      groups.set(root, c);
    }
    return c;
  };
  inv.sites.forEach((s, i) => get(`s:${i}`).sites.push(s));
  inv.containers.forEach((c) => get(`c:${c.name}`).containers.push(c));
  inv.services.forEach((sv) => get(`v:${sv.source}:${sv.name}`).services.push(sv));
  inv.ports.forEach((pt, j) => get(`o:${j}`).ports.push(pt));
  inv.projects.forEach((p) => {
    const c = get(`p:${p.path}`);
    // В одну карточку могут попасть вложенные папки: главной считаем самую большую.
    if (!c.folder || p.sizeKb > c.folder.sizeKb) c.folder = p;
  });

  const cards: Card[] = [];
  const strayPorts: PortInfo[] = [];
  for (const c of groups.values()) {
    const realSites = c.sites.filter((s) => s.names.some((n) => n && n !== "_"));
    if (c.sites.length === 0 && c.services.length === 0 && c.containers.length === 0 && !c.folder) {
      strayPorts.push(...c.ports);
      continue;
    }
    const domains = cardDomains(c, inv).map((x) => x.n);
    c.name = domains[0] ?? (c.folder ? baseName(c.folder.path) : c.services[0] ? c.services[0].name.replace(/\.service$/, "") : c.containers[0]?.name ?? t("без имени"));
    if (realSites.length) c.kinds.push("site");
    if (c.folder?.kinds.includes("Бот")) c.kinds.push("bot");
    if (c.containers.length) c.kinds.push("container");
    if (c.services.length) c.kinds.push("service");
    if (c.kinds.length === 0) c.kinds.push("folder");
    c.sizeKb = c.folder?.sizeKb ?? c.sites.find((s) => s.sizeKb != null)?.sizeKb ?? null;

    // Проблемы: упавшее, недоступное, истёкшее, открытое наружу.
    for (const sv of c.services) if (!isRunning(sv.active)) c.problems.push({ tone: "danger", text: t("служба {0} не работает ({1})", sv.name, sv.active || t("неизвестно")) });
    for (const ct of c.containers) if (!ct.status.startsWith("Up")) c.problems.push({ tone: "danger", text: t("контейнер {0} остановлен", ct.name) });
    const noSsl = cardDomains(c, inv).filter((x) => !x.ssl).map((x) => x.n);
    if (noSsl.length) c.problems.push({ tone: "warn", text: noSsl.length === 1 ? t("{0} без HTTPS", noSsl[0]) : t("без HTTPS: {0} домена(ов)", noSsl.length) });
    for (const { n } of cardDomains(c, inv)) {
      const h = health.get(n);
      if (!h) continue;
      if (h.code == null) c.problems.push({ tone: "danger", text: t("{0} не отвечает", n) });
      else if (h.code >= 500) c.problems.push({ tone: "danger", text: t("{0} отвечает ошибкой {1}", n, h.code) });
      if (h.days != null) {
        if (h.days < 0) c.problems.push({ tone: "danger", text: t("сертификат {0} истёк", n) });
        else if (h.days < 14) c.problems.push({ tone: "warn", text: t("сертификат {0} истекает через {1} дн.", n, h.days) });
      }
    }
    const seen = new Set<string>();
    for (const pt of c.ports) {
      const n = portNum(pt.port);
      if (seen.has(n) || !isPublic(pt.port) || ["22", "80", "443", "8443"].includes(n) || /nginx|sshd|apache|caddy/.test(pt.process)) continue;
      seen.add(n);
      c.problems.push({ tone: "warn", text: t("порт {0} открыт всем", n) });
    }
    c.problems = c.problems.filter((p, i, a) => a.findIndex((q) => q.text === p.text) === i);
    c.haystack = [c.name, ...domains, c.folder?.path, ...c.services.map((x) => x.name), ...c.containers.map((x) => `${x.name} ${x.image}`)].join(" ").toLowerCase();
    cards.push(c);
  }

  const sev = (c: Card) => (c.problems.some((p) => p.tone === "danger") ? 2 : c.problems.length ? 1 : 0);
  const orphan = (c: Card) => c.kinds.length === 1 && c.kinds[0] === "folder";
  cards.sort((a, b) => Number(orphan(a)) - Number(orphan(b)) || sev(b) - sev(a) || (b.sizeKb ?? 0) - (a.sizeKb ?? 0));
  return { cards, strayPorts };
}

export const isOrphan = (c: Card) => c.kinds.length === 1 && c.kinds[0] === "folder";
export const severity = (c: Card): 0 | 1 | 2 => (c.problems.some((p) => p.tone === "danger") ? 2 : c.problems.length ? 1 : 0);
