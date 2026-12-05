import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CatalogList } from "./components/CatalogList";
import { errorKeyFor } from "./components/errors";
import { Player } from "./components/Player";
import { Reader } from "./components/Reader";
import { Settings } from "./components/Settings";
import { isAbort, exportFile, FileError, fileNameFor, saveToDevice } from "./library/book-files";
import { usePreferences } from "./preferences";
import type { BookItem, CatalogName, FileFormat } from "./types";

type Route =
  | { name: "list" }
  | { name: "reader"; id: string; item: BookItem | null }
  | { name: "player"; id: string; item: BookItem | null };

type OverlayRoute = Exclude<Route, { name: "list" }>;

interface ExportState {
  item: BookItem;
  status: "downloading" | "saving" | "saved" | "cancelled" | "failed";
  percent: number | null;
  savedName: string;
  reason: string;
}

const OVERLAY_PATTERN = /^#\/(read|listen)\/(.+)$/;
const CATALOGS: CatalogName[] = ["books", "audio"];

function routeFromLocation(): Route {
  const match = OVERLAY_PATTERN.exec(window.location.hash);
  if (!match) return { name: "list" };
  const id = decodeURIComponent(match[2]);
  return match[1] === "listen" ? { name: "player", id, item: null } : { name: "reader", id, item: null };
}

export default function App() {
  const { t } = usePreferences();
  const [route, setRoute] = useState<Route>(routeFromLocation);
  const [tab, setTab] = useState<CatalogName>(() => (route.name === "player" ? "audio" : "books"));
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
    document.documentElement.classList.toggle("reader-open", route.name !== "list");
    if (route.name === "list") {
      window.scrollTo(0, savedScroll.current);
      returnFocus.current?.focus();
    }
  }, [route.name]);

  const openOverlay = useCallback((next: OverlayRoute) => {
    savedScroll.current = window.scrollY;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const segment = next.name === "player" ? "listen" : "read";
    history.pushState({ overlay: next.id }, "", `#/${segment}/${encodeURIComponent(next.id)}`);
    setRoute(next);
  }, []);

  const openReader = useCallback((item: BookItem) => openOverlay({ name: "reader", id: item.id, item }), [openOverlay]);
  const openPlayer = useCallback((item: BookItem) => openOverlay({ name: "player", id: item.id, item }), [openOverlay]);

  const closeOverlay = useCallback(() => {
    if (history.state?.overlay) {
      history.back();
      return;
    }
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    setRoute({ name: "list" });
  }, []);

  const startExport = useCallback(
    (item: BookItem, format: FileFormat) => {
      exportController.current?.abort();
      const controller = new AbortController();
      exportController.current = controller;
      setExported({ item, status: "downloading", percent: null, savedName: "", reason: "" });

      (async () => {
        const blob = await exportFile(item, format, {
          signal: controller.signal,
          onProgress: ({ received, total }) => {
            if (!total || controller.signal.aborted) return;
            const percent = Math.round((received / total) * 100);
            setExported((previous) => (previous?.item.id === item.id ? { ...previous, percent } : previous));
          },
        });
        if (controller.signal.aborted) return;
        const name = fileNameFor(item.title, format);
        setExported((previous) => (previous?.item.id === item.id ? { ...previous, status: "saving" } : previous));
        const result = await saveToDevice(blob, name, format);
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

  const overlayOpen = route.name !== "list";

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
          <nav className="catalog-tabs">
            {CATALOGS.map((name) => (
              <button
                key={name}
                className="catalog-tab"
                type="button"
                aria-pressed={tab === name}
                onClick={() => setTab(name)}
              >
                {t(name)}
              </button>
            ))}
          </nav>
          <h1 className="visually-hidden">{t(tab)}</h1>
          <CatalogList
            key={tab}
            catalog={tab}
            onOpen={tab === "audio" ? openPlayer : openReader}
            onDownload={startExport}
          />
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
