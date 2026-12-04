import { Firestore } from "@google-cloud/firestore";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { Fetcher } from "../server/fetcher";
import { runIndex } from "../server/indexer";
import { FirestoreStore } from "../server/firestore-store";
import { DHAMMA_SOURCE } from "../server/sources";

const root = fileURLToPath(new URL("..", import.meta.url));

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error("FIRESTORE_EMULATOR_HOST is not set. Run `npm run index`, which starts the emulator.");
  process.exit(1);
}

const db = new Firestore({ projectId: "appamada-local" });
try {
  const result = await runIndex({
    store: new FirestoreStore(db),
    source: DHAMMA_SOURCE,
    fetcher: new Fetcher({ source: DHAMMA_SOURCE }),
    reportDir: join(root, "data", "reports"),
  });
  const { books, pagesVisited, pagesFailed, uniquePdfUrls, validatedPdfs, issues } = result.report;
  console.log(
    `${result.report.status} generation ${result.generation}: ${books.listed} listed ` +
      `(${books.created} new, ${books.revised} revised, ${books.unchanged} unchanged, ` +
      `${books.missing} missing, ${books.withdrawn} withdrawn); ${pagesVisited} pages (${pagesFailed} failed), ` +
      `${uniquePdfUrls} PDF URLs, ${validatedPdfs} validated, ${issues.length} issues`,
  );
  if (result.reportPath) console.log(`report: ${result.reportPath}`);
  process.exitCode = result.published ? 0 : 2;
} finally {
  await db.terminate();
}
