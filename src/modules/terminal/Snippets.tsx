import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, CornerDownLeft } from "lucide-react";
import { errorMessage } from "../../api/app";
import { snippetsApi } from "../../api/terminal";
import { Button, Input, Textarea } from "../../components/ui";
import { termWriters } from "../../store/terminals";
import { fillRecipe, RECIPES, SAFE_PARAM, type Recipe } from "../../lib/recipes";
import { t } from "../../i18n";

export function Snippets({ serverId, tabId }: { serverId: string; tabId: string }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["snippets", serverId], queryFn: () => snippetsApi.list(serverId) });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [command, setCommand] = useState("");
  const [onlyHere, setOnlyHere] = useState(false);
  const [tab, setTab] = useState<"mine" | "recipes">("mine");
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});

  const pick = (r: Recipe) => {
    if (!r.params?.length) {
      termWriters.write(tabId, r.command);
      return;
    }
    setRecipe(r);
    setVals(Object.fromEntries(r.params.map((p) => [p.key, p.def ?? ""])));
  };
  const badParam = recipe?.params?.some((p) => !vals[p.key]?.trim() || !SAFE_PARAM.test(vals[p.key] ?? ""));

  const refresh = () => qc.invalidateQueries({ queryKey: ["snippets"] });
  const save = useMutation({
    mutationFn: () => snippetsApi.save({ title, command, serverId: onlyHere ? serverId : null }),
    onSuccess: () => {
      refresh();
      setAdding(false);
      setTitle("");
      setCommand("");
      setOnlyHere(false);
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => snippetsApi.remove(id), onSuccess: refresh });

  return (
    <aside className="mb-5 mr-5 flex w-64 shrink-0 flex-col overflow-hidden rounded-[30px] bg-panel">
      <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-4">
        <div className="flex gap-1 rounded-full bg-bg p-1 text-xs">
          {(["mine", "recipes"] as const).map((k) => (
            <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className="rounded-full px-3 py-1.5 text-muted transition-colors aria-pressed:bg-fg aria-pressed:text-bg">
              {k === "mine" ? t("Мои") : t("Готовые")}
            </button>
          ))}
        </div>
        {tab === "mine" && (
          <button onClick={() => setAdding((a) => !a)} aria-label={t("Добавить сниппет")} className="rounded-full p-1.5 text-muted hover:bg-raised hover:text-fg">
            <Plus size={16} />
          </button>
        )}
      </div>

      {tab === "recipes" && (
        <ul className="flex-1 overflow-y-auto px-2 pb-2">
          {recipe && (
            <li className="mb-2 rounded-[24px] bg-raised p-3">
              <form
                className="flex flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (badParam) return;
                  termWriters.write(tabId, fillRecipe(recipe, vals));
                  setRecipe(null);
                }}
              >
                <div className="text-sm font-medium">{recipe.title}</div>
                {recipe.params!.map((p) => (
                  <div key={p.key}>
                    <label className="mb-1 block text-xs text-muted">{p.label}</label>
                    <Input value={vals[p.key] ?? ""} placeholder={p.placeholder} onChange={(e) => setVals((v) => ({ ...v, [p.key]: e.target.value }))} />
                  </div>
                ))}
                {badParam && <p className="text-xs text-muted">{t("Заполните поля: только буквы, цифры и . _ - / : @")}</p>}
                <div className="flex gap-2">
                  <Button type="submit" variant="primary" disabled={!!badParam}>{t("Вставить")}</Button>
                  <Button type="button" onClick={() => setRecipe(null)}>{t("Отмена")}</Button>
                </div>
              </form>
            </li>
          )}
          {RECIPES.map((r) => (
            <li key={r.id}>
              <button onClick={() => pick(r)} title={r.command} className="w-full rounded-[20px] px-3 py-2 text-left transition-colors hover:bg-raised">
                <div className="truncate text-sm">{r.title}</div>
                <div className="text-xs leading-snug text-muted">{r.about}</div>
              </button>
            </li>
          ))}
          <li className="px-3 py-2 text-[11px] leading-relaxed text-muted">{t("Команда вставляется в терминал, Enter нажимаете сами. Перед этим можно прочитать команду.")}</li>
        </ul>
      )}

      {tab === "mine" && adding && (
        <form
          className="flex flex-col gap-2 border-b border-line px-4 pb-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Input autoFocus placeholder={t("Название")} value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea rows={3} placeholder="df -h" value={command} onChange={(e) => setCommand(e.target.value)} />
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} />
            
            {t("Только для этого сервера")}
          </label>
          {save.isError && <p className="text-xs text-danger">{errorMessage(save.error)}</p>}
          <Button type="submit" variant="primary" disabled={save.isPending}>
            
            {t("Сохранить")}
          </Button>
        </form>
      )}

      <ul className="flex-1 overflow-y-auto px-2 py-2" hidden={tab !== "mine"}>
        {list.data?.length === 0 && !adding && (
          <li className="px-2 py-3 text-xs leading-relaxed text-muted">{t("Здесь будут ваши частые команды. Клик вставит команду в терминал, Enter нажимаете сами.")}</li>
        )}
        {list.data?.map((s) => (
          <li key={s.id} className="group flex items-center gap-1 rounded-lg hover:bg-raised">
            <button
              onClick={() => termWriters.write(tabId, s.command)}
              title={s.command}
              className="min-w-0 flex-1 px-2 py-2 text-left"
            >
              <div className="flex items-center gap-1.5 truncate text-sm">
                <CornerDownLeft size={12} className="shrink-0 text-muted" />
                <span className="truncate">{s.title}</span>
              </div>
              <div className="truncate pl-[18px] font-mono text-[11px] text-muted">{s.command}</div>
            </button>
            <button
              onClick={() => remove.mutate(s.id)}
              aria-label={t("Удалить {0}", s.title)}
              className="mr-1 hidden rounded-md p-1 text-muted hover:text-danger group-hover:block"
            >
              <Trash2 size={13} />
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
