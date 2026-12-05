import { useEffect, useState } from "react";
import { ApiError, fetchBooksPage } from "../api";
import { listViewed, type ViewedRecord } from "../library/db";
import { scriptLang } from "../i18n";
import { usePreferences } from "../preferences";
import type { BookItem } from "../types";
import { errorKeyFor } from "./errors";

interface BooksViewProps {
  onOpen: (item: BookItem) => void;
  onDownload: (item: BookItem) => void;
}

type Phase = "loading" | "ready" | "failed";

function mergeUnique(existing: BookItem[], incoming: BookItem[]): BookItem[] {
  const seen = new Set(existing.map((item) => item.id));
  return [...existing, ...incoming.filter((item) => !seen.has(item.id))];
}

export function BooksView({ onOpen, onDownload }: BooksViewProps) {
  const { t } = usePreferences();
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
    fetchBooksPage(null, controller.signal)
      .then((page) => {
        setItems(page.items);
        setCursor(page.nextCursor);
        setMoreFailed(false);
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setFailure(error instanceof ApiError ? error.code : "network");
        setPhase("failed");
        listViewed().then(setSaved, () => setSaved([]));
      });
    return () => controller.abort();
  }, [attempt]);

  async function loadMore() {
    if (!cursor) return;
    setMoreLoading(true);
    setMoreFailed(false);
    try {
      const page = await fetchBooksPage(cursor);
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
    return <p className="status" role="status">{t("loadingBooks")}</p>;
  }

  if (phase === "failed") {
    const offline = failure === "network";
    return (
      <section aria-live="polite">
        <p className="status status-error" role="alert">
          {offline ? t("offlineNotice") : t("loadError")}
        </p>
        <p className="status-detail">{t(errorKeyFor(failure))}</p>
        <button className="btn btn-primary" type="button" onClick={() => setAttempt((value) => value + 1)}>
          {t("retry")}
        </button>
        {offline && (
          <section className="saved-section" aria-labelledby="saved-heading">
            <h2 id="saved-heading" className="section-heading">{t("savedOnDevice")}</h2>
            {saved.length === 0 ? (
              <p className="status">{t("noSavedBooks")}</p>
            ) : (
              <ul className="book-list">
                {saved.map((record) => (
                  <BookRow key={record.id} item={record.item} onOpen={onOpen} onDownload={onDownload} />
                ))}
              </ul>
            )}
          </section>
        )}
      </section>
    );
  }

  if (items.length === 0) {
    return <p className="status">{t("emptyBooks")}</p>;
  }

  return (
    <>
      <ul className="book-list">
        {items.map((item) => (
          <BookRow key={item.id} item={item} onOpen={onOpen} onDownload={onDownload} />
        ))}
      </ul>
      {moreFailed && (
        <p className="status status-error" role="alert">
          {t("loadMoreError")}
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
  onOpen: (item: BookItem) => void;
  onDownload: (item: BookItem) => void;
}

function BookRow({ item, onOpen, onDownload }: BookRowProps) {
  const { t } = usePreferences();
  const author = item.author;
  const audio = item.kind === "audio";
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
          {audio && <span className="pill">{t("audioKind")}</span>}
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
        <button className="btn" type="button" onClick={() => onDownload(item)} aria-label={t("downloadBook", { title: item.title })}>
          {t("download")}
        </button>
      </div>
    </li>
  );
}
