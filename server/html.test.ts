import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeBody, extractAnchors } from "./html";

const PAGE = "https://dhammadownload.com/eBook-English.htm";

describe("extractAnchors", () => {
  it("resolves links against a base href", () => {
    const [anchor] = extractAnchors(`<base href="https://dhammadownload.com/File-Library/"><a href="x.pdf">X</a>`, PAGE);
    assert.equal(anchor.url.href, "https://dhammadownload.com/File-Library/x.pdf");
  });

  it("decodes entities and normalizes whitespace in labels", () => {
    const [anchor] = extractAnchors(`<a href="File/Tom&amp;Jerry.pdf">  Tom &amp;\n   Jerry  </a>`, PAGE);
    assert.equal(anchor.url.href, "https://dhammadownload.com/File/Tom&Jerry.pdf");
    assert.equal(anchor.text, "Tom & Jerry");
  });

  it("skips fragments and non-web schemes", () => {
    const anchors = extractAnchors(
      `<a href="#top">a</a><a href="javascript:void(0)">b</a><a href="mailto:x@y.z">c</a><a href="/ok.htm">d</a>`,
      PAGE,
    );
    assert.deepEqual(anchors.map((anchor) => anchor.url.pathname), ["/ok.htm"]);
  });

  it("keeps Myanmar labels intact", () => {
    const [anchor] = extractAnchors(`<a href="/File/x.pdf">မြန်မာ ကျမ်း</a>`, PAGE);
    assert.equal(anchor.text, "မြန်မာ ကျမ်း");
  });
});

describe("decodeBody", () => {
  it("prefers the declared charset", () => {
    assert.equal(decodeBody(Buffer.from("café", "latin1"), "text/html; charset=iso-8859-1"), "café");
  });

  it("sniffs a meta charset when the header has none", () => {
    assert.equal(decodeBody(Buffer.from(`<meta charset="iso-8859-1">café`, "latin1"), "text/html"), `<meta charset="iso-8859-1">café`);
  });

  it("defaults to UTF-8 for Myanmar text", () => {
    const text = "မြန်မာ";
    assert.equal(decodeBody(Buffer.from(text, "utf8"), "text/html"), text);
  });

  it("falls back to UTF-8 for an unknown charset label", () => {
    assert.equal(decodeBody(Buffer.from("ok"), "text/html; charset=x-unknown-thing"), "ok");
  });
});
