import { type BookRecord, type Observation, bookIdFor } from "./model";

export const WITHDRAW_AFTER_MISSING_SCANS = 2;

export function reconcile(previous: readonly BookRecord[], observations: readonly Observation[], now: string): BookRecord[] {
  const previousByUrl = new Map(previous.map((record) => [record.canonicalUrl, record]));
  const observedUrls = new Set<string>();
  const result: BookRecord[] = observations.map((observation) => {
    observedUrls.add(observation.url);
    const before = previousByUrl.get(observation.url);
    return before ? refresh(before, observation, now) : create(observation, now);
  });

  for (const record of previous) {
    if (observedUrls.has(record.canonicalUrl)) continue;
    const missingScans = record.missingScans + 1;
    result.push({
      ...record,
      missingScans,
      availability: missingScans >= WITHDRAW_AFTER_MISSING_SCANS ? "withdrawn" : "missing",
    });
  }

  return result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function refresh(previous: BookRecord, observation: Observation, now: string): BookRecord {
  return {
    ...previous,
    ...fieldsOf(observation),
    lastSeen: now,
    availability: "available",
    missingScans: 0,
  };
}

function create(observation: Observation, now: string): BookRecord {
  return {
    id: bookIdFor(observation.url),
    ...fieldsOf(observation),
    firstSeen: now,
    lastSeen: now,
    availability: "available",
    missingScans: 0,
  };
}

function fieldsOf(observation: Observation): Omit<BookRecord, "id" | "firstSeen" | "lastSeen" | "availability" | "missingScans"> {
  return {
    title: observation.title,
    author: observation.author,
    language: observation.language,
    canonicalUrl: observation.url,
    kind: observation.kind,
    revision: observation.revision,
    byteLength: observation.byteLength,
    validators: observation.validators,
    sourcePages: [...observation.sourcePages].sort(),
    section: observation.section,
  };
}
