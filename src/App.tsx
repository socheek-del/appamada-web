import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BooksView } from "./components/BooksView";
import { errorKeyFor } from "./components/errors";
import { Player } from "./components/Player";
import { Reader } from "./components/Reader";
import { Settings } from "./components/Settings";
import { isAbort, exportFile, FileError, fileNameFor, saveToDevice } from "./library/book-files";
import { usePreferences } from "./preferences";
import type { BookItem } from "./types";

type Route =
  | { name: "books" }
  | { name: "reader"; id: string; item: BookItem | null }
  | { name: "player"; id: string; item: BookItem | null };

interface ExportState {
  item: BookItem;
  status: "downloading" | "saving" | "saved" | "cancelled" | "failed";
  percent: number | null;
  savedName: string;
  reason: string;
}

const OVERLAY_PATTERN = /^#\/(read|listen)\/(.+)$/;

function routeFromLocation(): Route {
  const match = OVERLAY_PATTERN.exec(window.location.hash);
  if (!match) return { name: "books" };
  const id = decodeURIComponent(match[2]);
  return match[1] === "listen" ? { name: "player", id, item: null } : { name: "reader", id, item: null };
}

export default function App() {
  const { t } = usePreferences();
  const [route, setRoute] = useState<Route>(routeFromLocation);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exported, setExported] = useState<ExportState | null>(null);
  const exportController = useRef<AbortController | null>(null);
  const savedScroll = useRef(0);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onPopState = () => setRoute(routeFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("reader-open", route.name !== "books");
    if (route.name === "books") {
      window.scrollTo(0, savedScroll.current);
      returnFocus.current?.focus();
    }
  }, [route.name]);

  const openBook = useCallback((item: BookItem) => {
    savedScroll.current = window.scrollY;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const audio = item.kind === "audio";
    history.pushState({ overlay: item.id }, "", `#/${audio ? "listen" : "read"}/${encodeURIComponent(item.id)}`);
    setRoute(audio ? { name: "player", id: item.id, item } : { name: "reader", id: item.id, item });
  }, []);

  const closeOverlay = useCallback(() => {
    if (history.state?.overlay) {
      history.back();
      return;
    }
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    setRoute({ name: "books" });
  }, []);

  const startExport = useCallback(
    (item: BookItem) => {
      exportController.current?.abort();
      const controller = new AbortController();
      exportController.current = controller;
      setExported({ item, status: "downloading", percent: null, savedName: "", reason: "" });

      (async () => {
        const blob = await exportFile(item, {
          signal: controller.signal,
          onProgress: ({ received, total }) => {
            if (!total || controller.signal.aborted) return;
            const percent = Math.round((received / total) * 100);
            setExported((previous) => (previous?.item.id === item.id ? { ...previous, percent } : previous));
          },
        });
        if (controller.signal.aborted) return;
        const name = fileNameFor(item.title, item.kind);
        setExported((previous) => (previous?.item.id === item.id ? { ...previous, status: "saving" } : previous));
        const result = await saveToDevice(blob, name, item.kind);
        if (controller.signal.aborted) return;
        setExported((previous) =>
          previous?.item.id === item.id
            ? { ...previous, status: result === "saved" ? "saved" : "cancelled", savedName: name }
            : previous,
        );
      })()
        .catch((error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          const reason = error instanceof FileError ? t(errorKeyFor(error.code)) : t("errorGeneric");
          setExported((previous) => (previous?.item.id === item.id ? { ...previous, status: "failed", reason } : previous));
        })
        .finally(() => {
          if (exportController.current === controller) exportController.current = null;
        });
    },
    [t],
  );

  const cancelExport = useCallback(() => {
    exportController.current?.abort();
    setExported((previous) => (previous ? { ...previous, status: "cancelled" } : previous));
  }, []);

  const overlayOpen = route.name !== "books";

  return (
    <>
      <div className="app" inert={overlayOpen}>
        <header className="app-bar">
          <p className="app-name">{t("appName")}</p>
          <button className="btn" type="button" onClick={() => setSettingsOpen(true)}>
            {t("settings")}
          </button>
        </header>
        <main className="content">
          <h1 className="page-title">{t("books")}</h1>
          <BooksView onOpen={openBook} onDownload={startExport} />
        </main>
      </div>

      {route.name === "reader" && (
        <Reader
          key={route.id}
          id={route.id}
          item={route.item}
          onClose={closeOverlay}
          onSettings={() => setSettingsOpen(true)}
        />
      )}

      {route.name === "player" && (
        <Player key={route.id} id={route.id} item={route.item} onClose={closeOverlay} onDownload={startExport} />
      )}

      {exported && <ExportStatus state={exported} onCancel={cancelExport} onDismiss={() => setExported(null)} />}

      <Settings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}

function ExportStatus({
  state,
  onCancel,
  onDismiss,
}: {
  state: ExportState;
  onCancel: () => void;
  onDismiss: () => void;
}) {
  const { t } = usePreferences();
  let message: string;
  switch (state.status) {
    case "downloading":
      message = t("downloadingBook", { percent: state.percent ?? 0 });
      break;
    case "saving":
      message = t("saving");
      break;
    case "saved":
      message = t("savedAs", { name: state.savedName });
      break;
    case "cancelled":
      message = t("downloadCancelled");
      break;
    case "failed":
      message = t("downloadFailed", { reason: state.reason });
      break;
  }

  return (
    <div className="export-status" role="status" aria-live="polite">
      <p className="export-message">{message}</p>
      {state.status === "downloading" && (
        <button className="btn" type="button" onClick={onCancel}>
          {t("cancel")}
        </button>
      )}
      {state.status !== "downloading" && state.status !== "saving" && (
        <button className="btn" type="button" onClick={onDismiss}>
          {t("dismiss")}
        </button>
      )}
    </div>
  );
}
