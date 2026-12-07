import { t } from "../i18n";
/** Пояснения к типичным папкам Linux: что это и можно ли чистить. */
export interface PathInfo {
  title: string;
  what: string;
  /** safe: чистить можно; careful: только зная, что делаете; keep: не трогать */
  clean: "safe" | "careful" | "keep";
  tip?: string;
}

const INFO: [RegExp, PathInfo][] = [
  [/^\/var\/lib\/docker(\/|$)/, { title: "Docker", get what() { return t("Образы, контейнеры и тома Docker. Тома могут хранить базы и загрузки."); }, clean: "careful", get tip() { return t("docker image prune убирает только неиспользуемые образы"); } }],
  [/^\/var\/lib\/containerd/, { title: "containerd", get what() { return t("Слои образов для контейнеров."); }, clean: "careful" }],
  [/^\/var\/lib\/mysql|^\/var\/lib\/mariadb/, { get title() { return t("База MySQL/MariaDB"); }, get what() { return t("Файлы базы данных. Удалять нельзя."); }, clean: "keep", get tip() { return t("Размер уменьшают очисткой старых данных или бинарных логов"); } }],
  [/^\/var\/lib\/postgresql/, { get title() { return t("База PostgreSQL"); }, get what() { return t("Файлы базы данных. Удалять нельзя."); }, clean: "keep", get tip() { return t("Размер растёт из-за журналов WAL и раздутых таблиц, помогает VACUUM"); } }],
  [/^\/var\/lib\/mongodb/, { get title() { return t("База MongoDB"); }, get what() { return t("Файлы базы данных. Удалять нельзя."); }, clean: "keep" }],
  [/^\/var\/lib\/redis/, { title: "Redis", get what() { return t("Снимки данных Redis на диске."); }, clean: "keep" }],
  [/^\/var\/lib\/snapd|^\/snap/, { title: "Snap", get what() { return t("Приложения в формате snap и их старые версии."); }, clean: "careful", get tip() { return t("Старые версии snap можно удалить: snap list --all"); } }],
  [/^\/var\/lib\/apt/, { get title() { return t("Списки пакетов apt"); }, get what() { return t("Индексы пакетов, обновляются сами."); }, clean: "keep" }],
  [/^\/var\/lib\/dpkg/, { get title() { return t("База пакетов dpkg"); }, get what() { return t("Список установленных пакетов. Без неё система не знает, что стоит."); }, clean: "keep" }],
  [/^\/var\/lib\/systemd/, { get title() { return t("Данные systemd"); }, get what() { return t("Состояние служб и таймеров."); }, clean: "keep" }],
  [/^\/var\/lib\/libvirt/, { get title() { return t("Виртуальные машины"); }, get what() { return t("Диски виртуальных машин libvirt."); }, clean: "keep" }],
  [/^\/var\/lib\/(letsencrypt|certbot)/, { title: "Certbot", get what() { return t("Служебные данные сертификатов."); }, clean: "keep" }],
  [/^\/var\/lib/, { get title() { return t("Данные программ"); }, get what() { return t("Здесь программы хранят свои данные: базы, очереди, состояния."); }, clean: "keep" }],
  [/^\/var\/log\/journal/, { get title() { return t("Журнал systemd"); }, get what() { return t("Записи о работе системы и служб."); }, clean: "safe", get tip() { return t("journalctl --vacuum-size=200M оставит последние 200 МБ"); } }],
  [/^\/var\/log\/nginx/, { get title() { return t("Логи nginx"); }, get what() { return t("Запросы к сайтам и ошибки."); }, clean: "safe", get tip() { return t("Обычно ротируются сами. Можно очистить: truncate -s 0 файл.log"); } }],
  [/^\/var\/log\/(apache2|httpd)/, { get title() { return t("Логи Apache"); }, get what() { return t("Запросы к сайтам и ошибки."); }, clean: "safe" }],
  [/^\/var\/log/, { get title() { return t("Логи"); }, get what() { return t("Записи о работе системы и программ. Старые обычно можно удалять."); }, clean: "safe", get tip() { return t("Сжатые и пронумерованные файлы (.gz, .1) — старые копии"); } }],
  [/^\/var\/cache\/apt/, { get title() { return t("Кэш apt"); }, get what() { return t("Скачанные пакеты после установки."); }, clean: "safe", tip: "apt clean" }],
  [/^\/var\/cache/, { get title() { return t("Кэш"); }, get what() { return t("Временные данные программ, пересоздаются сами."); }, clean: "safe" }],
  [/^\/var\/www/, { get title() { return t("Сайты"); }, get what() { return t("Файлы сайтов на этом сервере."); }, clean: "keep" }],
  [/^\/var\/backups/, { get title() { return t("Резервные копии системы"); }, get what() { return t("Копии списков пакетов и системных файлов."); }, clean: "careful" }],
  [/^\/var\/tmp/, { get title() { return t("Временные файлы"); }, get what() { return t("Временные файлы, которые переживают перезагрузку."); }, clean: "safe" }],
  [/^\/var\/mail|^\/var\/spool/, { get title() { return t("Почта и очереди"); }, get what() { return t("Письма и очереди задач."); }, clean: "careful" }],
  [/^\/var/, { get title() { return t("Изменяемые данные"); }, get what() { return t("Логи, кэш, базы и данные служб."); }, clean: "keep" }],
  [/^\/tmp/, { get title() { return t("Временные файлы"); }, get what() { return t("Чистится при перезагрузке. Сюда программы кладут файлы на время работы."); }, clean: "safe" }],
  [/^\/home\/[^/]+\/\.cache/, { get title() { return t("Кэш пользователя"); }, get what() { return t("Временные данные программ, пересоздаются сами."); }, clean: "safe" }],
  [/^\/home\/[^/]+\/\.docker/, { get title() { return t("Docker пользователя"); }, get what() { return t("Настройки Docker."); }, clean: "careful" }],
  [/^\/home\/[^/]+\/\.npm|^\/home\/[^/]+\/\.pnpm/, { get title() { return t("Кэш npm"); }, get what() { return t("Скачанные пакеты Node.js."); }, clean: "safe", tip: "npm cache clean --force" }],
  [/^\/home\/[^/]+\/node_modules|\/node_modules$/, { title: "node_modules", get what() { return t("Зависимости проекта Node.js. Восстанавливаются командой npm install."); }, clean: "careful" }],
  [/^\/home\/[^/]+\/\.ssh/, { get title() { return t("Ключи SSH"); }, get what() { return t("Доступы пользователя. Не удалять."); }, clean: "keep" }],
  [/^\/home\/[^/]+/, { get title() { return t("Домашняя папка"); }, get what() { return t("Файлы пользователя: проекты, загрузки, настройки."); }, clean: "careful" }],
  [/^\/home/, { get title() { return t("Пользователи"); }, get what() { return t("Домашние папки пользователей."); }, clean: "careful" }],
  [/^\/root/, { get title() { return t("Домашняя папка root"); }, get what() { return t("Файлы администратора: скрипты, архивы, кэш."); }, clean: "careful" }],
  [/^\/opt/, { get title() { return t("Сторонние программы"); }, get what() { return t("Программы и проекты, поставленные вручную."); }, clean: "keep" }],
  [/^\/srv/, { get title() { return t("Данные служб"); }, get what() { return t("Файлы, которые отдаёт сервер: сайты, FTP."); }, clean: "keep" }],
  [/^\/usr\/lib\/modules|^\/lib\/modules/, { get title() { return t("Модули ядра"); }, get what() { return t("Старые версии ядра занимают сотни мегабайт."); }, clean: "careful", get tip() { return t("apt autoremove уберёт неиспользуемые ядра"); } }],
  [/^\/usr/, { get title() { return t("Программы системы"); }, get what() { return t("Установленные программы и библиотеки."); }, clean: "keep" }],
  [/^\/boot/, { get title() { return t("Загрузчик и ядра"); }, get what() { return t("Файлы для запуска системы."); }, clean: "keep" }],
  [/^\/swapfile|^\/swap\.img/, { get title() { return t("Файл подкачки"); }, get what() { return t("Запасная память на диске, когда не хватает оперативной."); }, clean: "keep" }],
  [/^\/etc/, { get title() { return t("Настройки"); }, get what() { return t("Конфигурация системы и программ."); }, clean: "keep" }],
  [/^\/lib|^\/bin|^\/sbin/, { get title() { return t("Система"); }, get what() { return t("Основные библиотеки и команды."); }, clean: "keep" }],
  [/^\/mnt|^\/media/, { get title() { return t("Подключённые диски"); }, get what() { return t("Сюда монтируются другие диски."); }, clean: "keep" }],
];

export function explainPath(path: string): PathInfo | null {
  return INFO.find(([re]) => re.test(path))?.[1] ?? null;
}

export const CLEAN_LABEL: Record<PathInfo["clean"], string> = {
  get safe() { return t("Можно чистить"); },
  get careful() { return t("Аккуратно"); },
  get keep() { return t("Не трогать"); },
};
