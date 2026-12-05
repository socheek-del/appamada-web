import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Validators } from "./model";
import { DHAMMA_SOURCE } from "./sources";
import { fetcherFor } from "./testing/catalog-fixture";
import { makePdf } from "./testing/fixture-site";

const PDF_URL = new URL("https://dhammadownload.com/File/probe.pdf");

type FetchImpl = typeof fetch;

interface Call {
  range: string | null;
  ifNoneMatch: string | null;
}

function stub(respond: (call: Call, attempt: number) => Response): { fetch: FetchImpl; calls: Call[] } {
  const calls: Call[] = [];
  const impl = async (_input: unknown, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    const call = { range: headers.get("range"), ifNoneMatch: headers.get("if-none-match") };
    calls.push(call);
    return respond(call, calls.length);
  };
  return { fetch: impl as FetchImpl, calls };
}

function slice(pdf: Buffer, range: string | null): Response {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(range ?? "") ?? [];
  const start = first === "" ? Math.max(0, pdf.length - Number(last)) : Number(first);
  const end = first === "" ? pdf.length - 1 : Math.min(Number(last), pdf.length - 1);
  return new Response(new Uint8Array(pdf.subarray(start, end + 1)), {
    status: 206,
    headers: { etag: '"a"', "content-range": `bytes ${start}-${end}/${pdf.length}`, "accept-ranges": "bytes" },
  });
}

function probe(fetchImpl: FetchImpl, validators: Validators | null = null) {
  return fetcherFor(DHAMMA_SOURCE, { fetch: fetchImpl }).probe(PDF_URL, validators);
}

describe("Fetcher.probe", () => {
  it("reads the head and tail ranges and takes the size from Content-Range", async () => {
    const pdf = makePdf("probe");
    const { fetch, calls } = stub((call) => slice(pdf, call.range));
    const outcome = await probe(fetch);
    assert.equal(outcome.kind, "probed");
    if (outcome.kind !== "probed") return;
    assert.equal(outcome.byteLength, pdf.length);
    assert.match(outcome.fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(outcome.validators.etag, '"a"');
    assert.deepEqual(
      calls.map((call) => call.range),
      ["bytes=0-1023", "bytes=-1024"],
    );
  });

  it("sends the previous validators and reports notModified on 304", async () => {
    const { fetch, calls } = stub(() => new Response(null, { status: 304 }));
    const outcome = await probe(fetch, { etag: '"a"', lastModified: null });
    assert.equal(outcome.kind, "notModified");
    assert.deepEqual(
      calls.map((call) => call.ifNoneMatch),
      ['"a"'],
    );
  });

  it("treats a 200 answer to a range request as a permanent failure", async () => {
    const pdf = makePdf("whole");
    const { fetch, calls } = stub(() => new Response(new Uint8Array(pdf), { status: 200 }));
    const outcome = await probe(fetch);
    assert.equal(outcome.kind, "failed");
    if (outcome.kind !== "failed") return;
    assert.equal(outcome.reason, "server ignored the byte range request");
    assert.equal(outcome.transient, false);
    assert.equal(calls.length, 1);
  });

  it("reports an HTML body at a PDF URL as unsupported after one request", async () => {
    const { fetch, calls } = stub(
      () => new Response("<html>not a pdf</html>", { status: 206, headers: { "content-range": "bytes 0-21/22" } }),
    );
    const outcome = await probe(fetch);
    assert.equal(outcome.kind, "unsupported");
    assert.equal(calls.length, 1);
  });

  it("retries the whole probe when the file changes between the head and tail requests", async () => {
    const pdf = makePdf("stable");
    const grown = Buffer.concat([pdf, Buffer.from("\n")]);
    const { fetch, calls } = stub((call, attempt) => slice(attempt === 2 ? grown : pdf, call.range));
    const outcome = await probe(fetch);
    assert.equal(outcome.kind, "probed");
    if (outcome.kind !== "probed") return;
    assert.equal(outcome.byteLength, pdf.length);
    assert.equal(calls.length, 4);
  });
});

describe("Fetcher.openFile", () => {
  it("starts a playback request before crawl requests that are already waiting for a slot", async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((resolve) => (releaseFirst = resolve));
    const impl = async (input: unknown): Promise<Response> => {
      const { pathname } = new URL(String(input));
      order.push(pathname);
      if (pathname === "/first.htm") await firstHeld;
      if (pathname.endsWith(".mp3")) return new Response("talk", { headers: { "content-type": "audio/mpeg" } });
      return new Response("<html></html>", { headers: { "content-type": "text/html" } });
    };
    const fetcher = fetcherFor(DHAMMA_SOURCE, { fetch: impl as FetchImpl, concurrency: 1 });
    const page = (path: string) => fetcher.page(new URL(`https://dhammadownload.com${path}`));
    const crawl = [page("/first.htm"), page("/p1.htm"), page("/p2.htm"), page("/p3.htm")];
    const playing = fetcher.openFile(new URL("https://dhammadownload.com/MP3Library/talk.mp3"));
    await new Promise((resolve) => setImmediate(resolve));
    releaseFirst();
    const opened = await playing;
    await Promise.all(crawl);
    assert.equal(opened.kind, "open");
    assert.deepEqual(order.slice(0, 2), ["/first.htm", "/MP3Library/talk.mp3"]);
  });
});
