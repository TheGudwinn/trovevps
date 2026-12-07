import type { Server } from "../api/servers";
import { Select } from "./ui";
import { t } from "../i18n";

export function ServerSelect({ servers, value, onChange }: { servers: Server[] | undefined; value: string | null; onChange: (id: string) => void }) {
  return <Select ariaLabel={t("Сервер")} value={value} onChange={onChange} options={(servers ?? []).map((s) => ({ value: s.id, label: `${s.name} · ${s.host}` }))} className="min-w-64" />;
}
