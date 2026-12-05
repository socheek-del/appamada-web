import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DHAMMA_SOURCE,
  canonicalize,
  classifyLink,
  displayFilename,
  isAllowedHost,
  isNavigationPage,
  resolveLink,
} from "./sources";

describe("classifyLink", () => {
  it("treats HTML-family links as pages, regardless of case", () => {
    assert.equal(classifyLink(new URL("https://dhammadownload.com/Authors/x.htm")), "page");
    assert.equal(classifyLink(new URL("https://dhammadownload.com/Authors/x.ASP")), "page");
  });

  it("treats PDFs and extensionless files as documents", () => {
    assert.equal(classifyLink(new URL("https://dhammadownload.com/File/a.pdf")), "document");
    assert.equal(classifyLink(new URL("https://dhammadownload.com/File/a.PDF")), "document");
    assert.equal(classifyLink(new URL("https://dhammadownload.com/File/download")), "document");
  });

  it("classifies mp3 as audio and skips other media, scripts and archives", () => {
    assert.equal(classifyLink(new URL("https://dhammadownload.com/audio/track.mp3")), "audio");
    assert.equal(classifyLink(new URL("https://dhammadownload.com/audio/track.MP3")), "audio");
    assert.equal(classifyLink(new URL("https://dhammadownload.com/img/pic.JPG")), "skip");
    assert.equal(classifyLink(new URL("https://dhammadownload.com/audio/track.wma")), "skip");
    assert.equal(classifyLink(new URL("https://dhammadownload.com/x/y.zip")), "skip");
  });
});

describe("navigation pages", () => {
  it("recognizes listed navigation pages regardless of case", () => {
    assert.equal(isNavigationPage(new URL("https://www.dhammadownload.com/eBook-Myanmar.htm"), DHAMMA_SOURCE), true);
    assert.equal(isNavigationPage(new URL("https://www.dhammadownload.com/ebook-english.HTM"), DHAMMA_SOURCE), true);
    assert.equal(isNavigationPage(new URL("https://www.dhammadownload.com/Authors/x.htm"), DHAMMA_SOURCE), false);
  });
});

describe("resolveLink", () => {
  const base = "https://dhammadownload.com/Authors/a.htm";

  it("resolves relative links and drops fragments", () => {
    assert.equal(resolveLink("../File/x.pdf#page=2", base)?.href, "https://dhammadownload.com/File/x.pdf");
  });

  it("rejects non-web schemes and malformed URLs", () => {
    assert.equal(resolveLink("mailto:a@b.c", base), null);
    assert.equal(resolveLink("http://[bad", base), null);
  });
});

describe("canonicalize", () => {
  it("forces the canonical origin and drops the fragment", () => {
    const url = resolveLink("http://www.dhammadownload.com/File/A.pdf#top", "https://www.dhammadownload.com/")!;
    assert.equal(canonicalize(url, DHAMMA_SOURCE).href, "https://dhammadownload.com/File/A.pdf");
  });

  it("re-encodes path segments to one form", () => {
    const encoded = resolveLink("/File/Tom%20%26%20Jerry%20(2).pdf", "https://dhammadownload.com/")!;
    const raw = resolveLink("/File/Tom & Jerry (2).pdf", "https://dhammadownload.com/")!;
    assert.equal(canonicalize(encoded, DHAMMA_SOURCE).pathname, "/File/Tom%20%26%20Jerry%20(2).pdf");
    assert.equal(canonicalize(raw, DHAMMA_SOURCE).href, canonicalize(encoded, DHAMMA_SOURCE).href);
  });
});

describe("isAllowedHost", () => {
  it("matches reviewed hosts case-insensitively and rejects others", () => {
    assert.equal(isAllowedHost("WWW.DhammaDownload.com", DHAMMA_SOURCE), true);
    assert.equal(isAllowedHost("dhammadownload.com.evil.example", DHAMMA_SOURCE), false);
  });
});

describe("displayFilename", () => {
  it("decodes the filename and drops the PDF extension", () => {
    assert.equal(displayFilename("/File/Sample%20Book.pdf"), "Sample Book");
    assert.equal(displayFilename("/MP3Library/Dhamma%20Talk.mp3"), "Dhamma Talk");
  });

  it("keeps undecodable names as written", () => {
    assert.equal(displayFilename("/File/%E0%A4%A.pdf"), "%E0%A4%A");
  });
});
