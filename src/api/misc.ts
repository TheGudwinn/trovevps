import { invoke } from "@tauri-apps/api/core";
import { t } from "../i18n";

export interface AuditRow {
  id: string;
  ts: string;
  serverName: string | null;
  action: string;
  target: string | null;
  result: string;
  error: string | null;
}

export interface SshCandidate {
  alias: string;
  host: string;
  port: number;
  user: string;
  identityFile: string | null;
  proxyJump?: string | null;
}

export const miscApi = {
  auditList: (onlyErrors: boolean) => invoke<AuditRow[]>("audit_list", { limit: 300, onlyErrors }),
  sshScan: () => invoke<SshCandidate[]>("sshconfig_scan"),
  sshImport: (aliases: string[]) => invoke<{ imported: number; skipped: string[] }>("sshconfig_import", { aliases }),
};

export const ACTION_LABELS: Record<string, string> = {
  get "terminal.open"() { return t("Открыт терминал"); },
  get "sftp.mkdir"() { return t("Создана папка"); },
  get "sftp.rename"() { return t("Переименовано"); },
  get "sftp.move"() { return t("Перемещено"); },
  get "sftp.remove"() { return t("Удалено"); },
  get "sftp.chmod"() { return t("Изменены права"); },
  get "sftp.symlink"() { return t("Создана ссылка"); },
  get "sftp.write"() { return t("Сохранён файл"); },
  get "sftp.upload"() { return t("Загрузка на сервер"); },
  get "sftp.download"() { return t("Скачивание"); },
  get "archive.download"() { return t("Скачан архив"); },
  get "archive.upload"() { return t("Распаковка архива"); },
  get "backup.install"() { return t("Бэкап: установка"); },
  get "backup.run"() { return t("Бэкап: запуск"); },
  get "backup.restore"() { return t("Бэкап: восстановление"); },
  get "backup.uninstall"() { return t("Бэкап: снятие с сервера"); },
  get "git.bundle"() { return t("Выгрузка git bundle"); },
  get "server.import"() { return t("Импорт серверов"); },
  get "bulk.exec"() { return t("Массовая команда"); },
  get "security.check"() { return t("Проверка безопасности"); },
  get "data.export"() { return t("Экспорт данных"); },
  get "data.import"() { return t("Импорт данных"); },
};
