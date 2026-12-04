import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import "pdfjs-dist/web/pdf_viewer.css";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, fetchBook } from "../api";
import { getViewed, savePage } from "../library/db";
import { FileError, isAbort, obtainPdf } from "../library/pdf-files";
import { scriptLang } from "../i18n";
import { usePreferences } from "../preferences";
import type { BookItem } from "../types";
import { errorKeyFor } from "./errors";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PDFJS_BASE = `${import.meta.env.BASE_URL}pdfjs/`;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;

interface ReaderProps {
  id: string;
  item: BookItem | null;
  onClose: () => void;
  onSettings: () => void;
}

type Status = "loading" | "ready" | "error";

function pdfErrorCode(error: unknown): string {
  return error instanceof Error && error.name === "InvalidPDFException" ? "invalid" : "generic";
}

async function resolveItem(id: string, known: BookItem | null): Promise<BookItem> {
  if (known) return known;
  const viewed = await getViewed(id).catch(() => null);
  try {
    return await fetchBook(id);
  } catch (error) {
    if (error instanceof ApiError && error.code === "network" && viewed) return viewed.item;
    throw error;
  }
}

export function Reader({ id, item: known, onClose, onSettings }: ReaderProps) {
  const { t } = usePreferences();
  const [status, setStatus] = useState<Status>("loading");
  const [errorCode, setErrorCode] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [item, setItem] = useState<BookItem | null>(known);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [stageWidth, setStageWidth] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let loader: PDFDocumentLoadingTask | null = null;
    setStatus("loading");
    setErrorCode("");
    setProgress(null);
    setDoc(null);

    (async () => {
      const book = await resolveItem(id, known);
      if (cancelled) return;
      setItem(book);
      const blob = await obtainPdf(book, ({ received, total }) => {
        if (!cancelled && total) setProgress(Math.round((received / total) * 100));
      });
      if (cancelled) return;
      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(await blob.arrayBuffer()),
        cMapUrl: `${PDFJS_BASE}cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${PDFJS_BASE}standard_fonts/`,
        wasmUrl: `${PDFJS_BASE}wasm/`,
      });
      loader = loadingTask;
      const pdf = await loadingTask.promise;
      if (cancelled) return;
      const saved = await getViewed(id).catch(() => null);
      const restored = saved && saved.item.revision === book.revision ? saved.page : 1;
      setPage(Math.min(Math.max(restored, 1), pdf.numPages));
      setDoc(pdf);
      setStatus("ready");
    })().catch((error: unknown) => {
      if (cancelled || isAbort(error)) return;
      if (error instanceof FileError || error instanceof ApiError) setErrorCode(error.code);
      else setErrorCode(pdfErrorCode(error));
      setStatus("error");
    });

    return () => {
      cancelled = true;
      if (loader) void loader.destroy();
    };
  }, [id, known, attempt]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => setStageWidth(stage.clientWidth));
    observer.observe(stage);
    setStageWidth(stage.clientWidth);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!doc || stageWidth === 0) return;
    const canvas = canvasRef.current;
    const layer = layerRef.current;
    if (!canvas || !layer) return;
    let cancelled = false;
    let task: RenderTask | null = null;

    (async () => {
      const pdfPage = await doc.getPage(page);
      if (cancelled) return;
      const base = pdfPage.getViewport({ scale: 1 });
      const fit = Math.max(0.1, (stageWidth - 24) / base.width);
      const viewport = pdfPage.getViewport({ scale: fit * zoom });
      const dpr = window.devicePixelRatio || 1;
      const cssWidth = Math.floor(viewport.width);
      const cssHeight = Math.floor(viewport.height);

      canvas.width = Math.floor(cssWidth * dpr);
      canvas.height = Math.floor(cssHeight * dpr);
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
      const context = canvas.getContext("2d");
      if (!context) return;

      layer.replaceChildren();
      layer.style.width = `${cssWidth}px`;
      layer.style.height = `${cssHeight}px`;
      layer.style.setProperty("--scale-factor", String(viewport.scale));
      layer.style.setProperty("--total-scale-factor", String(viewport.scale));

      task = pdfPage.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
      });
      await task.promise;
      if (cancelled) return;

      const textContent = await pdfPage.getTextContent();
      if (cancelled) return;
      const textLayer = new pdfjs.TextLayer({ textContentSource: textContent, container: layer, viewport });
      await textLayer.render();
    })().catch((error: unknown) => {
      if (cancelled || isAbort(error)) return;
      if (error instanceof Error && error.name === "RenderingCancelledException") return;
      setErrorCode(pdfErrorCode(error));
      setStatus("error");
    });

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page, zoom, stageWidth]);

  useEffect(() => {
    if (status !== "ready") return;
    const timer = window.setTimeout(() => void savePage(id, page).catch(() => undefined), 400);
    return () => window.clearTimeout(timer);
  }, [status, id, page]);

  const pageCount = doc?.numPages ?? 0;

  const goTo = useCallback(
    (next: number) => setPage(Math.min(Math.max(next, 1), pageCount || 1)),
    [pageCount],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "ArrowRight" || event.key === "PageDown") goTo(page + 1);
      if (event.key === "ArrowLeft" || event.key === "PageUp") goTo(page - 1);
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo, page, onClose]);

  const title = item?.title ?? "";

  return (
    <section className="reader" role="dialog" aria-modal="true" aria-label={title ? t("readingBook", { title }) : t("openingBook")}>
      <header className="reader-bar">
        <button className="btn" type="button" onClick={onClose} autoFocus>
          {t("back")}
        </button>
        <h2 className="reader-title" lang={scriptLang(title)}>
          {title}
        </h2>
        <div className="reader-zoom" role="group" aria-label={t("zoom")}>
          <button className="btn icon" type="button" onClick={() => setZoom((z) => Math.max(z / ZOOM_STEP, MIN_ZOOM))} disabled={status !== "ready"} aria-label={t("zoomOut")}>
            −
          </button>
          <button className="btn" type="button" onClick={() => setZoom(1)} disabled={status !== "ready"}>
            {t("fitWidth")}
          </button>
          <button className="btn icon" type="button" onClick={() => setZoom((z) => Math.min(z * ZOOM_STEP, MAX_ZOOM))} disabled={status !== "ready"} aria-label={t("zoomIn")}>
            +
          </button>
        </div>
        <button className="btn" type="button" onClick={onSettings}>
          {t("settings")}
        </button>
      </header>

      <div className="reader-stage" ref={stageRef}>
        {status === "loading" && (
          <div className="reader-state" role="status">
            <p>{t("openingBook")}</p>
            {progress !== null && <progress value={progress} max={100} aria-label={t("openingBook")} />}
          </div>
        )}
        {status === "error" && (
          <div className="reader-state" role="alert">
            <p>{t(errorKeyFor(errorCode))}</p>
            <button className="btn btn-primary" type="button" onClick={() => setAttempt((value) => value + 1)}>
              {t("retry")}
            </button>
          </div>
        )}
        <div className="page-frame" hidden={status !== "ready"}>
          <div className="page-wrap">
            <canvas ref={canvasRef} className="page-canvas" />
            <div ref={layerRef} className="textLayer" />
          </div>
        </div>
      </div>

      <footer className="reader-pager">
        <button className="btn" type="button" onClick={() => goTo(page - 1)} disabled={status !== "ready" || page <= 1} aria-label={t("previousPage")}>
          ‹
        </button>
        <span className="page-indicator" aria-live="polite">
          {status === "ready" ? t("pageOf", { page, total: pageCount }) : ""}
        </span>
        <button className="btn" type="button" onClick={() => goTo(page + 1)} disabled={status !== "ready" || page >= pageCount} aria-label={t("nextPage")}>
          ›
        </button>
      </footer>
    </section>
  );
}
