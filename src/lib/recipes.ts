import { t } from "../i18n";
export interface RecipeParam {
  key: string;
  label: string;
  placeholder: string;
  def?: string;
}

export interface Recipe {
  id: string;
  title: string;
  about: string;
  command: string;
  params?: RecipeParam[];
}

export const RECIPES: Recipe[] = [
  { id: "disk", get title() { return t("Что занимает место"); }, get about() { return t("Самые тяжёлые папки в выбранной папке."); }, command: "sudo du -xh --max-depth=1 {{path}} 2>/dev/null | sort -h | tail -15", params: [{ key: "path", get label() { return t("Папка"); }, placeholder: "/var", def: "/var" }] },
  { id: "ports", get title() { return t("Какие порты открыты"); }, get about() { return t("Что слушает сервер и какая программа."); }, command: "sudo ss -tulpn" },
  { id: "update", get title() { return t("Обновить систему"); }, get about() { return t("Debian и Ubuntu: обновить пакеты."); }, command: "sudo apt update && sudo apt upgrade -y" },
  { id: "swap", get title() { return t("Добавить swap"); }, get about() { return t("Файл подкачки, если не хватает памяти."); }, command: "sudo fallocate -l {{size}} /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab", params: [{ key: "size", get label() { return t("Размер"); }, placeholder: "2G", def: "2G" }] },
  { id: "ufw", get title() { return t("Включить файрвол"); }, get about() { return t("Разрешит SSH, веб и включит ufw."); }, command: "sudo ufw allow {{ssh}}/tcp && sudo ufw allow 80,443/tcp && sudo ufw --force enable", params: [{ key: "ssh", get label() { return t("Порт SSH"); }, placeholder: "22", def: "22" }] },
  { id: "user", get title() { return t("Создать пользователя"); }, get about() { return t("Обычный пользователь с sudo, чтобы не работать под root."); }, command: "sudo adduser {{name}} && sudo usermod -aG sudo {{name}}", params: [{ key: "name", get label() { return t("Имя"); }, placeholder: "deploy", def: "deploy" }] },
  { id: "docker", get title() { return t("Установить Docker"); }, get about() { return t("Официальный установочный скрипт Docker."); }, command: "curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh" },
  { id: "certbot", get title() { return t("Сертификат HTTPS"); }, get about() { return t("Бесплатный сертификат Let's Encrypt для nginx."); }, command: "sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d {{domain}}", params: [{ key: "domain", get label() { return t("Домен"); }, placeholder: "example.com" }] },
  { id: "logs", get title() { return t("Логи службы"); }, get about() { return t("Последние строки журнала службы."); }, command: "sudo journalctl -u {{unit}} -n {{lines}} --no-pager", params: [{ key: "unit", get label() { return t("Служба"); }, placeholder: "nginx", def: "nginx" }, { key: "lines", get label() { return t("Строк"); }, placeholder: "100", def: "100" }] },
  { id: "restart", get title() { return t("Перезапустить службу"); }, get about() { return t("Перезапуск и проверка статуса."); }, command: "sudo systemctl restart {{unit}} && systemctl status {{unit}} --no-pager", params: [{ key: "unit", get label() { return t("Служба"); }, placeholder: "nginx" }] },
  { id: "nginxtest", get title() { return t("Проверить конфиг nginx"); }, get about() { return t("Безопасно: ничего не меняет."); }, command: "sudo nginx -t" },
];

/** Допускаем только безопасные символы, чтобы значение не превратилось в чужую команду. */
export const SAFE_PARAM = /^[A-Za-z0-9._@:/+-]*$/;

export function fillRecipe(r: Recipe, values: Record<string, string>): string {
  return r.command.replace(/\{\{(\w+)\}\}/g, (_, k) => values[k] ?? "");
}
