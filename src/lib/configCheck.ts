/** Проверки конфигов вокруг редактора: до сохранения (локально) и после (командой на сервере). Чистая логика. */

export interface RemoteCheck {
  /** короткое имя проверки для интерфейса */
  label: string;
  command: string;
}

const base = (path: string) => path.split("/").pop()!.toLowerCase();
const quote = (s: string) => `'${s.replace(/'/g, `'\''`)}'`;

/** Команда, которая проверяет сохранённый файл на сервере, или null, если для него проверки нет. */
export function remoteCheck(path: string): RemoteCheck | null {
  const name = base(path);
  if (name.endsWith(".conf") && /\/nginx\//.test(path)) return { label: "nginx -t", command: "nginx -t 2>&1" };
  if (name === "sshd_config" || /\/sshd_config\.d\/.+\.conf$/.test(path)) return { label: "sshd -t", command: "sshd -t 2>&1" };
  if (name === "sudoers" || /\/sudoers\.d\//.test(path)) return { label: "visudo -c", command: `visudo -cf ${quote(path)} 2>&1` };
  if (/\.(service|timer|socket)$/.test(name) && /systemd/.test(path)) return { label: "systemd-analyze", command: `systemd-analyze verify ${quote(path)} 2>&1` };
  return null;
}

/** Ошибка в тексте до сохранения (пока только JSON) или null. */
export function localCheck(path: string, text: string): string | null {
  if (!base(path).endsWith(".json")) return null;
  try {
    JSON.parse(text);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Команда возврата файла из копии `.bak`. */
export const restoreCommand = (path: string) => `cp -f ${quote(path + ".bak")} ${quote(path)}`;
