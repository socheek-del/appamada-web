import { useEffect, useState } from "react";
import { ApiError, fetchPage } from "../api";
import { listViewed, type ViewedRecord } from "../library/db";
import { scriptLang, type MessageKey } from "../i18n";
import { usePreferences } from "../preferences";
import type { BookItem, CatalogName, FileFormat } from "../types";
import { errorKeyFor } from "./errors";

interface CatalogListProps {
  catalog: CatalogName;
  onOpen: (item: BookItem) => void;
  onDownload: (item: BookItem, format: FileFormat) => void;
}

interface Labels {
  loading: MessageKey;
  empty: MessageKey;
  loadError: MessageKey;
  loadMoreError: MessageKey;
}

const LABELS: Record<CatalogName, Labels> = {
  books: { loading: "loadingBooks", empty: "emptyBooks", loadError: "loadError", loadMoreError: "loadMoreError" },
  audio: { loading: "loadingAudio", empty: "emptyAudio", loadError: "audioLoadError", loadMoreError: "audioLoadMoreError" },
};

type Phase = "loading" | "ready" | "failed";

function mergeUnique(existing: BookItem[], incoming: BookItem[]): BookItem[] {
  const seen = new Set(existing.map((item) => item.id));
  return [...existing, ...incoming.filter((item) => !seen.has(item.id))];
}

export function CatalogList({ catalog, onOpen, onDownload }: CatalogListProps) {
  const { t } = usePreferences();
  const labels = LABELS[catalog];
  const [items, setItems] = useState<BookItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [failure, setFailure] = useState<string>("");
  const [moreFailed, setMoreFailed] = useState(false);
  const [moreLoading, setMoreLoading] = useState(false);
  const [saved, setSaved] = useState<ViewedRecord[]>([]);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setPhase("loading");
    setFailure("");
    fetchPage(catalog, null, controller.signal)
      .then((page) => {
        setItems(page.items);
        setCursor(page.nextCursor);
        setMoreFailed(false);
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.code === "catalog_not_ready") {
          setItems([]);
          setCursor(null);
          setPhase("ready");
          return;
        }
        setFailure(error instanceof ApiError ? error.code : "network");
        setPhase("failed");
        if (catalog === "books") listViewed().then(setSaved, () => setSaved([]));
      });
    return () => controller.abort();
  }, [catalog, attempt]);

  async function loadMore() {
    if (!cursor) return;
    setMoreLoading(true);
    setMoreFailed(false);
    try {
      const page = await fetchPage(catalog, cursor);
      setItems((previous) => mergeUnique(previous, page.items));
      setCursor(page.nextCursor);
    } catch (error) {
      if (error instanceof ApiError && error.code === "cursor_expired") {
        setAttempt((value) => value + 1);
      } else {
        setMoreFailed(true);
      }
    } finally {
      setMoreLoading(false);
    }
  }

  if (phase === "loading") {
    return <p className="status" role="status">{t(labels.loading)}</p>;
  }

  if (phase === "failed") {
    const offline = failure === "network";
    const showSaved = offline && catalog === "books";
    return (
      <section aria-live="polite">
        <p className="status status-error" role="alert">
          {showSaved ? t("offlineNotice") : t(labels.loadError)}
        </p>
        <p className="status-detail">{t(errorKeyFor(failure))}</p>
        <button className="btn btn-primary" type="button" onClick={() => setAttempt((value) => value + 1)}>
          {t("retry")}
        </button>
        {showSaved && (
          <section className="saved-section" aria-labelledby="saved-heading">
            <h2 id="saved-heading" className="section-heading">{t("savedOnDevice")}</h2>
            {saved.length === 0 ? (
              <p className="status">{t("noSavedBooks")}</p>
            ) : (
              <ul className="book-list">
                {saved.map((record) => (
                  <BookRow key={record.id} item={record.item} catalog="books" onOpen={onOpen} onDownload={onDownload} />
                ))}
              </ul>
            )}
          </section>
        )}
      </section>
    );
  }

  if (items.length === 0) {
    return <p className="status">{t(labels.empty)}</p>;
  }

  return (
    <>
      <ul className="book-list">
        {items.map((item) => (
          <BookRow key={item.id} item={item} catalog={catalog} onOpen={onOpen} onDownload={onDownload} />
        ))}
      </ul>
      {moreFailed && (
        <p className="status status-error" role="alert">
          {t(labels.loadMoreError)}
        </p>
      )}
      {cursor && (
        <div className="load-more">
          <button className="btn" type="button" onClick={loadMore} disabled={moreLoading}>
            {moreLoading ? t("loadingMore") : moreFailed ? t("retry") : t("loadMore")}
          </button>
        </div>
      )}
    </>
  );
}

interface BookRowProps {
  item: BookItem;
  catalog: CatalogName;
  onOpen: (item: BookItem) => void;
  onDownload: (item: BookItem, format: FileFormat) => void;
}

function BookRow({ item, catalog, onOpen, onDownload }: BookRowProps) {
  const { t } = usePreferences();
  const author = item.author;
  const audio = catalog === "audio";
  return (
    <li className="book-row">
      <div className="book-text">
        <p className="book-title" lang={scriptLang(item.title)}>
          {item.title}
        </p>
        <p className="book-meta">
          {author ? (
            <span lang={scriptLang(author)}>{author}</span>
          ) : (
            <span className="muted">{t("unknownAuthor")}</span>
          )}
          {item.language && <span className="pill">{item.language}</span>}
        </p>
      </div>
      <div className="book-actions">
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => onOpen(item)}
          aria-label={audio ? t("playBook", { title: item.title }) : t("viewBook", { title: item.title })}
        >
          {audio ? t("play") : t("view")}
        </button>
        <button
          className="btn"
          type="button"
          onClick={() => onDownload(item, audio ? "mp3" : "pdf")}
          aria-label={t("downloadBook", { title: item.title })}
        >
          {t("download")}
        </button>
      </div>
    </li>
  );
}
