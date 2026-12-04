import { parse } from "node-html-parser";
import { resolveLink } from "./sources";

export interface AnchorRef {
  url: URL;
  text: string;
}

const SKIPPED_SCHEMES = /^(javascript:|mailto:|tel:|data:)/i;

export function extractAnchors(html: string, pageUrl: string): AnchorRef[] {
  const root = parse(html, { lowerCaseTagName: true, comment: false });
  const baseHref = root.querySelector("base")?.getAttribute("href");
  const base = baseHref ? (resolveLink(baseHref, pageUrl)?.href ?? pageUrl) : pageUrl;
  const anchors: AnchorRef[] = [];
  for (const element of root.querySelectorAll("a[href]")) {
    const href = element.getAttribute("href")?.trim() ?? "";
    if (!href || href.startsWith("#") || SKIPPED_SCHEMES.test(href)) continue;
    const url = resolveLink(href, base);
    if (!url) continue;
    anchors.push({ url, text: element.text.replace(/\s+/g, " ").trim() });
  }
  return anchors;
}

export function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  const headerCharset = /charset=([^;\s]+)/i.exec(contentType ?? "")?.[1];
  const sniffed = /<meta[^>]+charset=["']?([\w-]+)/i.exec(
    new TextDecoder("latin1").decode(bytes.subarray(0, 4096)),
  )?.[1];
  const label = headerCharset ?? sniffed ?? "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}
