import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type BookRecord, type Observation, bookIdFor, revisionFor, sha256Hex } from "./model";
import { reconcile } from "./reconcile";

const NOW = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-02T00:00:00.000Z";
const A = "https://dhammadownload.com/File/a.pdf";
const B = "https://dhammadownload.com/File/b.pdf";
const R1 = revisionFor(sha256Hex("first"));
const R2 = revisionFor(sha256Hex("second"));

function obs(url: string, revision: string, overrides: Partial<Observation> = {}): Observation {
  return {
    url,
    kind: "pdf",
    revision,
    byteLength: 100,
    validators: { etag: null, lastModified: null },
    title: "Book",
    author: null,
    language: "en",
    sourcePages: ["https://dhammadownload.com/eBook-English.htm"],
    section: "eBook-English",
    ...overrides,
  };
}

function only(records: BookRecord[]): BookRecord {
  assert.equal(records.length, 1);
  return records[0];
}

describe("reconcile", () => {
  it("derives the ID from the canonical URL and records the revision and validators", () => {
    const record = only(reconcile([], [obs(A, R1, { validators: { etag: '"e1"', lastModified: null } })], NOW));
    assert.equal(record.id, bookIdFor(A));
    assert.equal(record.revision, R1);
    assert.deepEqual(record.validators, { etag: '"e1"', lastModified: null });
    assert.equal(record.firstSeen, NOW);
    assert.equal(record.availability, "available");
  });

  it("keeps identity and first-seen time across rescans", () => {
    const first = only(reconcile([], [obs(A, R1)], NOW));
    const second = only(reconcile([first], [obs(A, R1)], LATER));
    assert.equal(second.id, first.id);
    assert.equal(second.firstSeen, NOW);
    assert.equal(second.lastSeen, LATER);
  });

  it("keeps the ID when a file's bytes change and advances the revision", () => {
    const first = only(reconcile([], [obs(A, R1)], NOW));
    const second = only(reconcile([first], [obs(A, R2, { byteLength: 200 })], LATER));
    assert.equal(second.id, first.id);
    assert.equal(second.revision, R2);
    assert.equal(second.byteLength, 200);
  });

  it("keeps identical content at two URLs as two books", () => {
    const records = reconcile([], [obs(A, R1), obs(B, R1)], NOW);
    assert.equal(records.length, 2);
    assert.notEqual(records[0].id, records[1].id);
  });

  it("treats a file that moves to a new URL as a new book and marks the old URL missing", () => {
    const first = only(reconcile([], [obs(A, R1)], NOW));
    const records = reconcile([first], [obs(B, R1)], LATER);
    const moved = records.find((record) => record.canonicalUrl === B);
    const old = records.find((record) => record.canonicalUrl === A);
    assert.equal(moved?.id, bookIdFor(B));
    assert.equal(moved?.availability, "available");
    assert.equal(old?.availability, "missing");
    assert.equal(old?.missingScans, 1);
  });

  it("marks a missing book missing, withdraws it after two scans, and restores it on return", () => {
    const first = only(reconcile([], [obs(A, R1)], NOW));
    const missing = only(reconcile([first], [], LATER));
    assert.equal(missing.availability, "missing");
    assert.equal(missing.missingScans, 1);

    const withdrawn = only(reconcile([missing], [], LATER));
    assert.equal(withdrawn.availability, "withdrawn");
    assert.equal(withdrawn.missingScans, 2);

    const restored = only(reconcile([withdrawn], [obs(A, R1)], LATER));
    assert.equal(restored.id, first.id);
    assert.equal(restored.availability, "available");
    assert.equal(restored.missingScans, 0);
  });

  it("withdraws after exactly two missed scans", () => {
    const first = only(reconcile([], [obs(A, R1)], NOW));
    const once = only(reconcile([first], [], LATER));
    assert.notEqual(once.availability, "withdrawn");
    const twice = only(reconcile([once], [], LATER));
    assert.equal(twice.availability, "withdrawn");
  });

  it("returns records sorted by ID", () => {
    const records = reconcile([], [obs(A, R1), obs(B, R2)], NOW);
    const ids = records.map((record) => record.id);
    assert.deepEqual(ids, [...ids].sort());
  });
});
