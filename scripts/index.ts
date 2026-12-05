import { Firestore } from "@google-cloud/firestore";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { AUDIO_CATALOG, BOOKS_CATALOG } from "../server/catalogs";
import { Fetcher, type Outcome } from "../server/fetcher";
import type { BookKind, Validators } from "../server/model";
import { runIndex } from "../server/indexer";
import { FirestoreStore } from "../server/firestore-store";
import { DHAMMA_SOURCE } from "../server/sources";

const root = fileURLToPath(new URL("..", import.meta.url));

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error("FIRESTORE_EMULATOR_HOST is not set. Run `npm run index` or `npm run index:audio`, which start the emulator.");
  process.exit(1);
}

const catalog = process.argv[2] === "audio" ? AUDIO_CATALOG : BOOKS_CATALOG;

class LoggingFetcher extends Fetcher {
  private readonly started = Date.now();
  private requests = 0;

  override page(url: URL): Promise<Outcome> {
    return this.logged("page", url, () => super.page(url));
  }

  override probe(url: URL, validators: Validators | null, fileKind: BookKind): Promise<Outcome> {
    return this.logged("probe", url, () => super.probe(url, validators, fileKind));
  }

  private async logged(kind: string, url: URL, run: () => Promise<Outcome>): Promise<Outcome> {
    const began = Date.now();
    const outcome = await run();
    this.requests++;
    const elapsed = ((Date.now() - this.started) / 1000).toFixed(0);
    const detail = outcome.kind === "probed" ? ` ${outcome.byteLength}B` : outcome.kind === "failed" ? ` ${outcome.reason}` : "";
    console.log(`[${elapsed}s #${this.requests}] ${kind} ${outcome.kind} ${Date.now() - began}ms ${url.href}${detail}`);
    return outcome;
  }
}

const db = new Firestore({ projectId: "appamada-local" });
try {
  const result = await runIndex({
    store: new FirestoreStore(db, catalog.namespace),
    source: catalog.source,
    kind: catalog.kind,
    fetcher: new LoggingFetcher({ source: DHAMMA_SOURCE }),
    reportDir: join(root, "data", "reports", catalog.name),
  });
  const { books, pagesVisited, pagesFailed, uniqueFileUrls, validatedFiles, issues } = result.report;
  console.log(
    `${catalog.name} ${result.report.status} generation ${result.generation}: ${books.listed} listed ` +
      `(${books.created} new, ${books.revised} revised, ` +
      `${books.unchanged} unchanged, ${books.missing} missing, ${books.withdrawn} withdrawn); ` +
      `${pagesVisited} pages (${pagesFailed} failed), ${uniqueFileUrls} file URLs, ${validatedFiles} validated, ` +
      `${issues.length} issues`,
  );
  if (result.reportPath) console.log(`report: ${result.reportPath}`);
  process.exitCode = result.published ? 0 : 2;
} finally {
  await db.terminate();
}
