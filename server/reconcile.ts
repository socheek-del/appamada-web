import { type BookRecord, type Observation, bookIdFor, revisionFor } from "./model";

export const WITHDRAW_AFTER_MISSING_SCANS = 2;

interface Edition {
  digest: string;
  observations: Observation[];
}

export function reconcile(previous: readonly BookRecord[], observations: readonly Observation[], now: string): BookRecord[] {
  const editions = groupByDigest(observations);
  const prevByDigest = indexBy(previous, (record) => [record.digest]);
  const prevByAlias = indexBy(previous, (record) => [record.canonicalUrl, ...record.aliases]);
  const claimed = new Map<string, BookRecord>();
  const assigned = new Map<string, BookRecord>();

  for (const edition of editions) {
    const match = pickCandidate(prevByDigest.get(edition.digest), claimed, edition.observations[0].url);
    if (match) {
      claimed.set(match.id, match);
      assigned.set(edition.digest, match);
    }
  }

  for (const edition of editions) {
    if (assigned.has(edition.digest)) continue;
    const urls = edition.observations.map((observation) => observation.url);
    for (const url of urls) {
      const match = pickCandidate(prevByAlias.get(url), claimed, url);
      if (match) {
        claimed.set(match.id, match);
        assigned.set(edition.digest, match);
        break;
      }
    }
  }

  const result: BookRecord[] = [];
  const seenIds = new Set<string>();
  for (const edition of editions) {
    const previousRecord = assigned.get(edition.digest);
    const record = previousRecord
      ? refresh(previousRecord, edition, now)
      : create(edition, now);
    if (seenIds.has(record.id)) throw new Error(`duplicate book id ${record.id}`);
    seenIds.add(record.id);
    result.push(record);
  }

  for (const record of previous) {
    if (claimed.has(record.id)) continue;
    const missingScans = record.missingScans + 1;
    result.push({
      ...record,
      missingScans,
      availability: missingScans >= WITHDRAW_AFTER_MISSING_SCANS ? "withdrawn" : "missing",
    });
  }

  return result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function groupByDigest(observations: readonly Observation[]): Edition[] {
  const byDigest = new Map<string, Observation[]>();
  for (const observation of [...observations].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))) {
    const list = byDigest.get(observation.digest) ?? [];
    list.push(observation);
    byDigest.set(observation.digest, list);
  }
  return [...byDigest.entries()]
    .map(([digest, list]) => ({ digest, observations: list }))
    .sort((a, b) => (a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0));
}

function indexBy(records: readonly BookRecord[], keys: (record: BookRecord) => string[]): Map<string, BookRecord[]> {
  const map = new Map<string, BookRecord[]>();
  for (const record of records) {
    for (const key of new Set(keys(record))) {
      const list = map.get(key) ?? [];
      list.push(record);
      map.set(key, list);
    }
  }
  return map;
}

function pickCandidate(candidates: BookRecord[] | undefined, claimed: Map<string, BookRecord>, url: string): BookRecord | undefined {
  if (!candidates) return undefined;
  const free = candidates.filter((record) => !claimed.has(record.id));
  free.sort((a, b) => {
    const aExact = a.canonicalUrl === url ? 0 : 1;
    const bExact = b.canonicalUrl === url ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    if (a.firstSeen !== b.firstSeen) return a.firstSeen < b.firstSeen ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return free[0];
}

function refresh(previous: BookRecord, edition: Edition, now: string): BookRecord {
  const primary = edition.observations.find((observation) => observation.url === previous.canonicalUrl) ?? edition.observations[0];
  return {
    ...previous,
    title: primary.title,
    author: primary.author ?? edition.observations.find((observation) => observation.author)?.author ?? null,
    language: primary.language ?? edition.observations.find((observation) => observation.language)?.language ?? null,
    canonicalUrl: primary.url,
    aliases: unique([previous.canonicalUrl, ...previous.aliases, ...edition.observations.map((observation) => observation.url)]),
    digest: edition.digest,
    revision: revisionFor(edition.digest),
    byteLength: primary.byteLength,
    sourcePages: sourcePagesOf(edition),
    section: primary.section,
    lastSeen: now,
    availability: "available",
    missingScans: 0,
  };
}

function create(edition: Edition, now: string): BookRecord {
  const primary = edition.observations[0];
  return {
    id: bookIdFor(`${primary.url}|${edition.digest}`),
    title: primary.title,
    author: edition.observations.find((observation) => observation.author)?.author ?? null,
    language: edition.observations.find((observation) => observation.language)?.language ?? null,
    canonicalUrl: primary.url,
    aliases: unique(edition.observations.map((observation) => observation.url)),
    digest: edition.digest,
    revision: revisionFor(edition.digest),
    byteLength: primary.byteLength,
    sourcePages: sourcePagesOf(edition),
    section: primary.section,
    firstSeen: now,
    lastSeen: now,
    availability: "available",
    missingScans: 0,
  };
}

function sourcePagesOf(edition: Edition): string[] {
  return unique(edition.observations.flatMap((observation) => observation.sourcePages));
}

function unique(values: string[]): string[] {
  return [...new Set(values)].sort();
}
