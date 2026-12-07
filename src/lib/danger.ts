import { t } from "../i18n";
/** Эвристика по тексту команды: ловит типичные необратимые операции. Это подсказка, а не защита от всего. */
export interface Danger {
  reason: string;
}

const RULES: { re: RegExp; reason: string }[] = [
  { re: /\brm\s+(-\S+\s+)*-\S*[rR]/, get reason() { return t("rm -r удаляет папки вместе со всем содержимым. Корзины нет, вернуть файлы нельзя."); } },
  { re: /\b(iptables|ip6tables|nft)\b.*(\s-F\b|\sflush\b)/, get reason() { return t("Сброс правил файрвола: защита пропадёт, а при политике DROP можно потерять доступ по SSH."); } },
  { re: /\bufw\s+(reset|disable)\b/, get reason() { return t("Отключение или сброс ufw снимает защиту сервера."); } },
  { re: /\bsystemctl\s+(disable|stop|mask)\s+.*\b(ssh|sshd|networking|NetworkManager|systemd-networkd)\b/, get reason() { return t("Остановка SSH или сети может закрыть вам доступ к серверу."); } },
  { re: /sshd_config/, get reason() { return t("Ошибка в настройках SSH может закрыть вход. Держите вторую сессию открытой и проверьте конфиг командой sshd -t."); } },
  { re: /\bdd\b.*\bof=\/dev\//, get reason() { return t("dd пишет прямо на диск и затирает данные."); } },
  { re: /\bmkfs(\.\w+)?\b/, get reason() { return t("mkfs форматирует раздел: все данные на нём пропадут."); } },
  { re: />\s*\/dev\/(sd|nvme|vd)/, get reason() { return t("Запись прямо в устройство диска затрёт данные."); } },
  { re: /\bch(mod|own)\s+(-\S+\s+)*-\S*R/, get reason() { return t("Рекурсивная смена прав или владельца легко ломает службы, особенно на системных папках."); } },
  { re: /:\(\)\s*\{\s*:\s*\|\s*:&\s*\}\s*;\s*:/, get reason() { return t("Это fork-бомба: сервер зависнет."); } },
  { re: /\b(shutdown|poweroff|halt|reboot)\b/, get reason() { return t("Сервер выключится или перезагрузится, сессии оборвутся."); } },
  { re: /\bdrop\s+(database|table|schema)\b/i, get reason() { return t("DROP удаляет данные из базы безвозвратно."); } },
  { re: /\bdocker\s+(system\s+prune|volume\s+(rm|prune))\b/, get reason() { return t("Удаляет тома и данные контейнеров, которые могут быть единственной копией."); } },
  { re: /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba)?sh\b/, get reason() { return t("Скачанный скрипт запускается сразу, без проверки. Сначала лучше посмотреть, что в нём."); } },
];

export function checkDanger(text: string, extra: string[] = []): Danger | null {
  for (const line of text.split(/\r?\n|\r/)) {
    const l = line.trim();
    if (!l) continue;
    for (const r of RULES) if (r.re.test(l)) return { reason: r.reason };
    for (const x of extra) if (x && l.toLowerCase().includes(x.toLowerCase())) return { reason: t("Команда содержит «{0}» из вашего списка осторожных.", x) };
  }
  return null;
}
