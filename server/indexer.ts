import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type CrawlResult, type Issue, crawl } from "./crawl";
import type { Fetcher } from "./fetcher";
import type { BookRecord } from "./model";
import { reconcile } from "./reconcile";
import type { SourceConfig } from "./sources";
import type { CatalogMeta, CatalogStore } from "./store";

export interface IndexOptions {
  store: CatalogStore;
  source: SourceConfig;
  fetcher: Fetcher;
  reportDir: string | null;
  now?: () => Date;
}

export interface IndexReport {
  status: "published" | "partial";
  generation: number;
  generatedAt: string;
  durationMs: number;
  seeds: string[];
  pagesVisited: number;
  pagesFailed: number;
  budgetExhausted: boolean;
  documentLinks: number;
  uniqueFileUrls: number;
  duplicateLinkOccurrences: number;
  validatedFiles: number;
  books: {
    listed: number;
    missing: number;
    withdrawn: number;
    created: number;
    revised: number;
    unchanged: number;
    byKind: { pdf: number; audio: number };
  };
  sections: Array<{ section: string; pagesVisited: number; documentLinks: number; uniqueFiles: number }>;
  pages: CrawlResult["pages"];
  issues: Issue[];
  skippedByExtension: Record<string, number>;
  offsiteLinks: number;
}

export interface IndexResult {
  published: boolean;
  generation: number;
  report: IndexReport;
  reportPath: string | null;
}

export async function runIndex(options: IndexOptions): Promise<IndexResult> {
  const { store, source, fetcher } = options;
  const started = Date.now();
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();

  const meta = await store.currentMeta();
  const generation = (meta?.generation ?? 0) + 1;
  const previous = meta ? await store.readGeneration(meta.generation) : [];

  const crawled = await crawl({
    source,
    fetcher,
    previous: new Map(previous.map((record) => [record.canonicalUrl, record])),
  });
  const records = reconcile(previous, crawled.observations, generatedAt);
  const published = crawled.complete;
  const report = buildReport({
    crawled,
    records,
    previous,
    generation,
    generatedAt,
    durationMs: Date.now() - started,
    published,
    seeds: source.seeds.map((seed) => seed.url),
  });

  await store.stage(generation, records);
  const reportPath = options.reportDir ? await writeReport(options.reportDir, generatedAt, report) : null;
  if (published) {
    const counts = countAvailability(records);
    const current: CatalogMeta = {
      generation,
      publishedAt: generatedAt,
      listed: counts.listed,
      withdrawn: counts.withdrawn,
      report: reportPath,
    };
    await store.publish(current);
    await store.retainFrom(generation - 1);
  } else {
    await store.dropGeneration(generation);
  }

  return { published, generation, report, reportPath };
}

function countAvailability(records: BookRecord[]): { listed: number; withdrawn: number } {
  const withdrawn = records.filter((record) => record.availability === "withdrawn").length;
  return { listed: records.length - withdrawn, withdrawn };
}

interface BuildInput {
  crawled: CrawlResult;
  records: BookRecord[];
  previous: BookRecord[];
  generation: number;
  generatedAt: string;
  durationMs: number;
  published: boolean;
  seeds: string[];
}

function buildReport(input: BuildInput): IndexReport {
  const { crawled, records, previous } = input;
  const previousById = new Map(previous.map((record) => [record.id, record]));
  const counts = countAvailability(records);
  let created = 0;
  let revised = 0;
  let unchanged = 0;
  for (const record of records) {
    const before = previousById.get(record.id);
    if (!before) created++;
    else if (before.revision !== record.revision) revised++;
    else unchanged++;
  }
  const missing = records.filter((record) => record.availability === "missing").length;
  const listedRecords = records.filter((record) => record.availability !== "withdrawn");
  const audio = listedRecords.filter((record) => record.kind === "audio").length;

  const sectionNames = [...new Set(crawled.pages.map((page) => page.section))];
  const sections = sectionNames.map((section) => {
    const pages = crawled.pages.filter((page) => page.section === section && page.status === "ok");
    const observed = crawled.observations.filter((observation) => observation.section === section);
    return {
      section,
      pagesVisited: pages.length,
      documentLinks: crawled.pages.filter((page) => page.section === section).reduce((sum, page) => sum + page.documentLinks, 0),
      uniqueFiles: observed.length,
    };
  });

  return {
    status: input.published ? "published" : "partial",
    generation: input.generation,
    generatedAt: input.generatedAt,
    durationMs: input.durationMs,
    seeds: input.seeds,
    pagesVisited: crawled.pages.filter((page) => page.status === "ok").length,
    pagesFailed: crawled.pages.filter((page) => page.status === "failed").length,
    budgetExhausted: crawled.budgetExhausted,
    documentLinks: crawled.documentLinks,
    uniqueFileUrls: crawled.candidates,
    duplicateLinkOccurrences: crawled.documentLinks - crawled.candidates,
    validatedFiles: crawled.observations.length,
    books: {
      listed: counts.listed,
      missing,
      withdrawn: counts.withdrawn,
      created,
      revised,
      unchanged,
      byKind: { pdf: listedRecords.length - audio, audio },
    },
    sections,
    pages: crawled.pages,
    issues: crawled.issues,
    skippedByExtension: crawled.skippedByExtension,
    offsiteLinks: crawled.offsiteLinks,
  };
}

async function writeReport(reportDir: string, generatedAt: string, report: IndexReport): Promise<string> {
  await mkdir(reportDir, { recursive: true });
  const name = `${generatedAt.replace(/[:.]/g, "-")}.json`;
  const path = join(reportDir, name);
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(reportDir, "latest.json"), `${JSON.stringify(report, null, 2)}\n`);
  return path;
}
