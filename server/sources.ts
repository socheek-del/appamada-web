export type Language = "en" | "my";

export interface Seed {
  url: string;
  language: Language;
}

export interface SourceConfig {
  seeds: readonly Seed[];
  allowedHosts: readonly string[];
  canonicalProtocol: "https:" | "http:";
  canonicalPort: string;
  canonicalHost: string;
  navigationPages: ReadonlySet<string>;
  nonAuthorLabels: readonly string[];
  maxPages: number;
  maxDepth: number;
  userAgent: string;
}

const NAVIGATION_PAGES = [
  "index.htm",
  "eBook-English.htm",
  "eBook-Myanmar.htm",
  "AbhidhammaInEnglish.htm",
  "AbhidhammaInMyanmar.htm",
  "AudioInEnglish.htm",
  "AudioInMyanmar.htm",
  "VideoInEnglish.htm",
  "VideoInMyanmar.htm",
  "dhammadownload-news.htm",
  "Contribute-to-dhammadownload.htm",
  "Suggestion-cbox.htm",
  "contact.htm",
  "usefullinks.htm",
  "live.htm",
  "dhammaschoolfoundation.htm",
];

export const DHAMMA_SOURCE: SourceConfig = {
  seeds: [
    { url: "https://www.dhammadownload.com/eBook-English.htm", language: "en" },
    { url: "https://www.dhammadownload.com/eBook-Myanmar.htm", language: "my" },
  ],
  allowedHosts: ["www.dhammadownload.com", "dhammadownload.com"],
  canonicalProtocol: "https:",
  canonicalPort: "",
  canonicalHost: "dhammadownload.com",
  navigationPages: new Set(NAVIGATION_PAGES.map((name) => name.toLowerCase())),
  nonAuthorLabels: ["Others titles", "Others", "Other titles"],
  maxPages: 2000,
  maxDepth: 3,
  userAgent: "AppamadaIndexer/1.0 (catalog indexer; respectful crawl)",
};

export const DHAMMA_AUDIO_SOURCE: SourceConfig = {
  ...DHAMMA_SOURCE,
  seeds: [
    { url: "https://www.dhammadownload.com/AudioInEnglish.htm", language: "en" },
    { url: "https://www.dhammadownload.com/AudioInMyanmar.htm", language: "my" },
  ],
};

const PAGE_EXTENSIONS = new Set(["htm", "html", "php", "asp", "aspx"]);
const AUDIO_EXTENSIONS = new Set(["mp3"]);
const MEDIA_EXTENSIONS = new Set([
  "jpg", "jpeg", "gif", "png", "bmp", "webp", "ico", "svg",
  "css", "js", "json", "xml",
  "m4a", "wav", "wma", "ogg", "mp4", "avi", "mpg", "mpeg", "wmv", "flv", "mov", "swf",
  "zip", "rar", "7z", "exe", "dmg",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "epub", "txt",
]);

export type LinkKind = "page" | "document" | "audio" | "skip";

export function isAllowedHost(hostname: string, config: SourceConfig): boolean {
  return config.allowedHosts.includes(hostname.toLowerCase());
}

export function fileExtension(pathname: string): string {
  const name = pathname.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

export function classifyLink(url: URL): LinkKind {
  const extension = fileExtension(url.pathname);
  if (PAGE_EXTENSIONS.has(extension)) return "page";
  if (AUDIO_EXTENSIONS.has(extension)) return "audio";
  if (MEDIA_EXTENSIONS.has(extension)) return "skip";
  return "document";
}

export function isNavigationPage(url: URL, config: SourceConfig): boolean {
  const name = decodeSegment(url.pathname.split("/").pop() ?? "").toLowerCase();
  return config.navigationPages.has(name);
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function resolveLink(raw: string, base: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  url.hash = "";
  return url;
}

export function canonicalize(url: URL, config: SourceConfig): URL {
  const canonical = new URL(url.href);
  canonical.protocol = config.canonicalProtocol;
  canonical.port = config.canonicalPort;
  canonical.hostname = config.canonicalHost;
  canonical.hash = "";
  canonical.pathname = canonical.pathname
    .split("/")
    .map((segment) => encodeURIComponent(decodeSegment(segment)))
    .join("/");
  return canonical;
}

export function canonicalKey(url: URL): string {
  return url.href;
}

export function displayFilename(pathname: string): string {
  return decodeSegment(pathname.split("/").pop() ?? "").replace(/\.(pdf|mp3)$/i, "");
}
