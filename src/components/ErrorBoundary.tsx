import { Component, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { t } from "../i18n";

/** Если раздел упал при отрисовке, показываем сообщение с кнопкой вместо пустого окна. Сбрасывается сменой `key`. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center p-10" role="alert">
        <div className="flex max-w-md flex-col items-center gap-3 text-center">
          <TriangleAlert size={30} strokeWidth={1.5} className="text-warn" />
          <h2 className="text-lg font-medium">{t("Раздел не открылся")}</h2>
          <p className="break-words text-sm text-muted">{error.message}</p>
          <button type="button" onClick={() => this.setState({ error: null })} className="rounded-full bg-fg px-5 py-2 text-sm font-medium text-bg transition-opacity hover:opacity-90">
            {t("Повторить")}
          </button>
        </div>
      </div>
    );
  }
}
