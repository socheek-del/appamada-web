import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type BookRecord, type Observation, bookIdFor, revisionFor, sha256Hex } from "./model";
import { reconcile } from "./reconcile";

const NOW = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-02T00:00:00.000Z";
const A = "https://dhammadownload.com/File/a.pdf";
const B = "https://dhammadownload.com/File/b.pdf";
const D1 = sha256Hex("first");
const D2 = sha256Hex("second");

function obs(url: string, digest: string, overrides: Partial<Observation> = {}): Observation {
  return {
    url,
    digest,
    byteLength: 100,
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
  it("gives new editions an ID derived from URL and digest", () => {
    const record = only(reconcile([], [obs(A, D1)], NOW));
    assert.equal(record.id, bookIdFor(`${A}|${D1}`));
    assert.equal(record.revision, revisionFor(D1));
    assert.equal(record.firstSeen, NOW);
    assert.equal(record.availability, "available");
  });

  it("keeps identity and first-seen time across rescans", () => {
    const first = only(reconcile([], [obs(A, D1)], NOW));
    const second = only(reconcile([first], [obs(A, D1)], LATER));
    assert.equal(second.id, first.id);
    assert.equal(second.firstSeen, NOW);
    assert.equal(second.lastSeen, LATER);
  });

  it("keeps the ID when a file's bytes change and advances the revision", () => {
    const first = only(reconcile([], [obs(A, D1)], NOW));
    const second = only(reconcile([first], [obs(A, D2, { byteLength: 200 })], LATER));
    assert.equal(second.id, first.id);
    assert.equal(second.revision, revisionFor(D2));
    assert.equal(second.byteLength, 200);
    assert.ok(second.aliases.includes(A));
  });

  it("merges identical content published at several URLs into one book", () => {
    const record = only(reconcile([], [obs(A, D1), obs(B, D1)], NOW));
    assert.equal(record.canonicalUrl, A);
    assert.deepEqual(record.aliases, [A, B]);
  });

  it("keeps distinct volumes with the same title separate", () => {
    const records = reconcile([], [obs(A, D1, { title: "Vol" }), obs(B, D2, { title: "Vol" })], NOW);
    assert.equal(records.length, 2);
    assert.notEqual(records[0].id, records[1].id);
  });

  it("follows a book to its new URL when the same bytes move", () => {
    const first = only(reconcile([], [obs(A, D1)], NOW));
    const second = only(reconcile([first], [obs(B, D1)], LATER));
    assert.equal(second.id, first.id);
    assert.equal(second.canonicalUrl, B);
    assert.deepEqual(second.aliases, [A, B]);
  });

  it("does not reuse an ID when a URL now carries different content", () => {
    const first = only(reconcile([], [obs(A, D1)], NOW));
    const second = reconcile([first], [obs(B, D1), obs(A, D2)], LATER);
    assert.equal(second.length, 2);
    assert.notEqual(second[0].id, second[1].id);
    assert.deepEqual(second.map((record) => record.digest).sort(), [D1, D2].sort());
  });

  it("marks a missing book missing, withdraws it after two scans, and restores it on return", () => {
    const first = only(reconcile([], [obs(A, D1)], NOW));
    const missing = only(reconcile([first], [], LATER));
    assert.equal(missing.availability, "missing");
    assert.equal(missing.missingScans, 1);

    const withdrawn = only(reconcile([missing], [], LATER));
    assert.equal(withdrawn.availability, "withdrawn");
    assert.equal(withdrawn.missingScans, 2);

    const restored = only(reconcile([withdrawn], [obs(A, D1)], LATER));
    assert.equal(restored.id, first.id);
    assert.equal(restored.availability, "available");
    assert.equal(restored.missingScans, 0);
  });

  it("withdraws after exactly two missed scans", () => {
    const first = only(reconcile([], [obs(A, D1)], NOW));
    const once = only(reconcile([first], [], LATER));
    assert.notEqual(once.availability, "withdrawn");
    const twice = only(reconcile([once], [], LATER));
    assert.equal(twice.availability, "withdrawn");
  });

  it("returns records sorted by ID", () => {
    const records = reconcile([], [obs(A, D1), obs(B, D2)], NOW);
    const ids = records.map((record) => record.id);
    assert.deepEqual(ids, [...ids].sort());
  });
});
