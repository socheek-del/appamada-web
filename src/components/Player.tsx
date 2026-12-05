import { useEffect, useState } from "react";
import { ApiError } from "../api";
import { resolveItem } from "../library/book-files";
import { scriptLang } from "../i18n";
import { usePreferences } from "../preferences";
import type { BookItem, FileFormat } from "../types";
import { errorKeyFor } from "./errors";

interface PlayerProps {
  id: string;
  item: BookItem | null;
  onClose: () => void;
  onDownload: (item: BookItem, format: FileFormat) => void;
}

export function Player({ id, item: known, onClose, onDownload }: PlayerProps) {
  const { t } = usePreferences();
  const [item, setItem] = useState<BookItem | null>(known);
  const [loadError, setLoadError] = useState("");
  const [playbackFailed, setPlaybackFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    resolveItem("audio", id, known)
      .then((book) => {
        if (cancelled) return;
        setItem(book);
        setLoadError("");
        setPlaybackFailed(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof ApiError ? error.code : "network");
      });
    return () => {
      cancelled = true;
    };
  }, [id, known]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const title = item?.title ?? "";

  return (
    <section className="reader player" role="dialog" aria-modal="true" aria-label={title ? t("listeningTo", { title }) : t("openingBook")}>
      <header className="reader-bar">
        <button className="btn" type="button" onClick={onClose} autoFocus>
          {t("back")}
        </button>
        <h2 className="reader-title" lang={scriptLang(title)}>
          {title}
        </h2>
        <button className="btn" type="button" onClick={() => item && onDownload(item, "mp3")} disabled={!item}>
          {t("download")}
        </button>
      </header>

      <div className="player-body">
        {loadError && (
          <p className="status status-error" role="alert">
            {t(errorKeyFor(loadError))}
          </p>
        )}
        {!item && !loadError && <p className="status" role="status">{t("openingBook")}</p>}
        {item && (
          <>
            {item.author && (
              <p className="player-meta" lang={scriptLang(item.author)}>
                {item.author}
              </p>
            )}
            <audio
              className="player-audio"
              controls
              preload="metadata"
              src={item.contentUrl}
              onError={() => setPlaybackFailed(true)}
            />
            {playbackFailed && (
              <p className="status status-error" role="alert">
                {t("playbackFailed")}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
