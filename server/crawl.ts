import type { Fetcher, Outcome } from "./fetcher";
import { extractAnchors } from "./html";
import { type BookKind, type BookRecord, type FileFacts, type Observation, revisionFor, sha256Hex } from "./model";
import {
  type Language,
  type SourceConfig,
  canonicalKey,
  canonicalize,
  classifyLink,
  displayFilename,
  fileExtension,
  isAllowedHost,
  isNavigationPage,
} from "./sources";

export interface PageContext {
  section: string;
  language: Language;
  author: string | null;
}

interface QueueItem {
  url: URL;
  key: string;
  depth: number;
  parent: string | null;
  navigation: boolean;
  context: PageContext;
}

interface CandidateRef {
  page: string;
  label: string;
  context: PageContext;
}

interface Candidate {
  url: URL;
  key: string;
  kind: BookKind;
  refs: CandidateRef[];
}

export interface PageVisit {
  url: string;
  depth: number;
  section: string;
  status: "ok" | "gone" | "failed" | "unsupported";
  documentLinks: number;
}

export interface Issue {
  kind: "failure" | "unresolved";
  url: string;
  page: string | null;
  reason: string;
}

export interface CrawlOptions {
  source: SourceConfig;
  kind: BookKind;
  fetcher: Fetcher;
  previous: ReadonlyMap<string, BookRecord>;
}

export interface CrawlResult {
  observations: Observation[];
  pages: PageVisit[];
  issues: Issue[];
  skippedByExtension: Record<string, number>;
  offsiteLinks: number;
  documentLinks: number;
  candidates: number;
  complete: boolean;
  budgetExhausted: boolean;
}

export async function crawl(options: CrawlOptions): Promise<CrawlResult> {
  const { source, fetcher } = options;
  const pages: PageVisit[] = [];
  const issues: Issue[] = [];
  const skippedByExtension: Record<string, number> = {};
  const candidates = new Map<string, Candidate>();
  const queue: QueueItem[] = [];
  const queued = new Set<string>();
  let offsiteLinks = 0;
  let documentLinks = 0;
  let transientIssues = false;

  for (const seed of source.seeds) {
    const url = canonicalize(new URL(seed.url), source);
    const key = canonicalKey(url);
    queue.push({
      url,
      key,
      depth: 0,
      parent: null,
      navigation: isNavigationPage(url, source),
      context: { section: displayFilename(url.pathname), language: seed.language, author: null },
    });
    queued.add(key);
  }

  let cursor = 0;
  let budgetExhausted = false;
  let seedFailed = false;
  while (cursor < queue.length) {
    if (pages.length >= source.maxPages) {
      budgetExhausted = true;
      break;
    }
    const item = queue[cursor++];
    const outcome = await fetcher.page(item.url);
    let pageDocumentLinks = 0;
    if (item.depth === 0 && outcome.kind !== "html") seedFailed = true;

    if (outcome.kind === "html") {
      for (const anchor of extractAnchors(outcome.html, outcome.url.href)) {
        const kind = classifyLink(anchor.url);
        if (!isAllowedHost(anchor.url.hostname, source)) {
          offsiteLinks++;
          if (options.kind === "pdf" && kind === "document" && fileExtension(anchor.url.pathname) === "pdf") {
            issues.push({ kind: "unresolved", url: anchor.url.href, page: item.key, reason: "PDF outside reviewed hosts" });
          }
          continue;
        }
        const canonical = canonicalize(anchor.url, source);
        if (kind === "skip") {
          const extension = fileExtension(anchor.url.pathname) || "(none)";
          skippedByExtension[extension] = (skippedByExtension[extension] ?? 0) + 1;
          continue;
        }
        if (kind === "page") {
          const key = canonicalKey(canonical);
          if (item.depth < source.maxDepth && !queued.has(key)) {
            queued.add(key);
            queue.push(childItem(item, canonical, anchor.text, source));
          }
          continue;
        }
        const candidateKind: BookKind = kind === "audio" ? "audio" : "pdf";
        if (candidateKind !== options.kind) continue;
        documentLinks++;
        pageDocumentLinks++;
        addCandidate(candidates, canonical, candidateKind, {
          page: item.key,
          label: anchor.text,
          context: item.context,
        });
      }
    } else if (outcome.kind === "open") {
      await outcome.response.body?.cancel();
    } else if (outcome.kind === "document") {
      if (options.kind === "pdf") {
        documentLinks++;
        pageDocumentLinks++;
        addCandidate(candidates, canonicalize(outcome.url, source), "pdf", { page: item.key, label: "", context: item.context });
      }
    } else if (outcome.kind === "failed") {
      issues.push({ kind: outcome.transient ? "failure" : "unresolved", url: item.key, page: null, reason: outcome.reason });
      if (outcome.transient) transientIssues = true;
    } else if (outcome.kind === "gone") {
      issues.push({ kind: "unresolved", url: item.key, page: null, reason: `HTTP ${outcome.status}` });
    } else if (outcome.kind === "unsupported") {
      issues.push({ kind: "unresolved", url: item.key, page: null, reason: outcome.reason });
    }

    pages.push({
      url: item.key,
      depth: item.depth,
      section: item.context.section,
      status: pageStatus(outcome),
      documentLinks: pageDocumentLinks,
    });
  }

  const observations: Observation[] = [];
  const fetched = await Promise.all(
    [...candidates.values()].map((candidate) => resolveCandidate(candidate, options)),
  );
  for (const result of fetched) {
    if (result.observation) observations.push(result.observation);
    if (result.issue) issues.push(result.issue);
    if (result.transient) transientIssues = true;
  }
  observations.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));

  const complete = !transientIssues && !budgetExhausted && !seedFailed;
  return {
    observations,
    pages,
    issues: issues.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)),
    skippedByExtension,
    offsiteLinks,
    documentLinks,
    candidates: candidates.size,
    complete,
    budgetExhausted,
  };
}

function pageStatus(outcome: Outcome): PageVisit["status"] {
  if (outcome.kind === "html" || outcome.kind === "document" || outcome.kind === "open") return "ok";
  if (outcome.kind === "gone") return "gone";
  if (outcome.kind === "unsupported") return "unsupported";
  return "failed";
}

function childItem(parent: QueueItem, url: URL, label: string, source: SourceConfig): QueueItem {
  const navigation = isNavigationPage(url, source);
  const listingParent = parent.depth === 0 || parent.navigation;
  const cleanLabel = label.replace(/\s+/g, " ").trim();
  let author = parent.context.author;
  if (navigation) author = null;
  else if (listingParent) author = usableLabel(cleanLabel, source) ?? null;
  return {
    url,
    key: canonicalKey(url),
    depth: parent.depth + 1,
    parent: parent.key,
    navigation,
    context: { section: parent.context.section, language: parent.context.language, author },
  };
}

function usableLabel(label: string, source: SourceConfig): string | null {
  if (!label || label.length > 160) return null;
  if (source.nonAuthorLabels.includes(label)) return null;
  return label;
}

function addCandidate(candidates: Map<string, Candidate>, url: URL, kind: BookKind, ref: CandidateRef): void {
  const key = canonicalKey(url);
  const candidate = candidates.get(key) ?? { url, key, kind, refs: [] };
  candidate.refs.push(ref);
  candidates.set(key, candidate);
}

interface ResolvedCandidate {
  observation?: Observation;
  issue?: Issue;
  transient: boolean;
}

async function resolveCandidate(candidate: Candidate, options: CrawlOptions): Promise<ResolvedCandidate> {
  if (candidate.kind === "audio") {
    const file: Omit<FileFacts, "kind"> = { revision: revisionFor(sha256Hex(candidate.key)), byteLength: null, validators: null };
    return { observation: observationFor(candidate, file), transient: false };
  }

  const before = options.previous.get(candidate.key);
  const outcome = await options.fetcher.probe(candidate.url, before?.validators ?? null);

  if (outcome.kind === "probed") {
    const file: Omit<FileFacts, "kind"> = {
      revision: revisionFor(outcome.fingerprint),
      byteLength: outcome.byteLength,
      validators: outcome.validators,
    };
    return { observation: observationFor(candidate, file), transient: false };
  }
  if (outcome.kind === "notModified") {
    if (before) return { observation: observationFor(candidate, before), transient: false };
    return { issue: { kind: "failure", url: candidate.key, page: null, reason: "unexpected 304 without cache" }, transient: true };
  }
  if (outcome.kind === "gone") {
    return { issue: { kind: "unresolved", url: candidate.key, page: candidate.refs[0].page, reason: `HTTP ${outcome.status}` }, transient: false };
  }
  if (outcome.kind === "failed") {
    return {
      issue: {
        kind: outcome.transient ? "failure" : "unresolved",
        url: candidate.key,
        page: candidate.refs[0].page,
        reason: outcome.reason,
      },
      transient: outcome.transient,
    };
  }
  const reason = outcome.kind === "unsupported" ? outcome.reason : "unexpected response";
  return { issue: { kind: "unresolved", url: candidate.key, page: candidate.refs[0].page, reason }, transient: false };
}

function observationFor(candidate: Candidate, file: Omit<FileFacts, "kind">): Observation {
  const labels = unique(candidate.refs.map((ref) => ref.label.replace(/\s+/g, " ").trim()).filter(Boolean));
  const title = labels.sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))[0]
    ?? displayFilename(candidate.url.pathname).replace(/\s+/g, " ").trim();
  const first = candidate.refs[0];
  return {
    url: candidate.key,
    kind: candidate.kind,
    revision: file.revision,
    byteLength: file.byteLength,
    validators: file.validators,
    title: title.normalize("NFC"),
    author: candidate.refs.map((ref) => ref.context.author).find((author): author is string => Boolean(author)) ?? null,
    language: first.context.language,
    sourcePages: unique(candidate.refs.map((ref) => ref.page)),
    section: first.context.section,
  };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}
