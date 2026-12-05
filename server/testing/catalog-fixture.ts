import { type FetcherOptions, Fetcher } from "../fetcher";
import type { SourceConfig } from "../sources";
import { FixtureSite, type Route, htmlPage, makeMp3, makePdf } from "./fixture-site";

export interface CatalogOptions {
  audio?: boolean;
}

export function pdfRoute(text: string, etag: string): Route {
  return { body: makePdf(text), contentType: "application/pdf", etag };
}

export function installCatalog(site: FixtureSite, options: CatalogOptions = {}): void {
  const audioLink = options.audio ? `<a href="AudioInEnglish.htm">Audio</a>` : "";
  site.set("/eBook-English.htm", htmlPage(`
    <a href="AbhidhammaInEnglish.htm">Abhidhamma</a>
    <a href="Authors/Ajahn-Sample.htm">Ajahn Sample</a>
    <a href="Others/Misc.htm">Others titles</a>
    <a href="/File/one.pdf">  The   Dhamma &amp;  Path  </a>
    <a href="/File/dup-of-one.pdf">The Dhamma &amp; Path</a>
    <a href="/File/extless">Extensionless</a>
    <a href="/File/mislabeled.pdf">Mislabeled</a>
    <a href="http://offsite.example/x.pdf">Offsite</a>
    <a href="/img/pic.jpg">picture</a>
    ${audioLink}
  `));
  site.set("/eBook-Myanmar.htm", htmlPage(`<a href="/File/myanmar-sample.pdf">မြန်မာ ကျမ်း</a>`));
  site.set("/AbhidhammaInEnglish.htm", htmlPage(`<a href="/File/abhidhamma-vol-1.pdf">Abhidhamma Vol 1</a>`));
  site.set("/Authors/Ajahn-Sample.htm", htmlPage(`
    <a href="/File/Sample%20Book.pdf">Sample &amp; Book</a>
    <a href="/File/Sample%20Book.pdf">   </a>
  `));
  site.set("/Others/Misc.htm", htmlPage(`<a href="/File/misc.pdf">Misc</a>`));
  site.set("/File/one.pdf", pdfRoute("one", '"one-1"'));
  site.set("/File/dup-of-one.pdf", pdfRoute("one", '"dup-1"'));
  site.set("/File/extless", pdfRoute("extensionless", '"ext-1"'));
  site.set("/File/mislabeled.pdf", { body: "<html>not a pdf</html>", contentType: "text/html" });
  site.set("/File/Sample%20Book.pdf", pdfRoute("sample", '"sample-1"'));
  site.set("/File/misc.pdf", pdfRoute("misc", '"misc-1"'));
  site.set("/File/abhidhamma-vol-1.pdf", pdfRoute("abhidhamma", '"abh-1"'));
  site.set("/File/myanmar-sample.pdf", pdfRoute("myanmar", '"my-1"'));
  if (options.audio) installAudio(site);
}

function installAudio(site: FixtureSite): void {
  site.set("/AudioInEnglish.htm", htmlPage(`<a href="/Artists/Ajahn-Audio.htm">Ajahn Audio</a>`));
  site.set("/Artists/Ajahn-Audio.htm", htmlPage(`
    <a href="/MP3Library/Dhamma-Talk-1.mp3">Dhamma Talk One</a>
    <a href="/MP3Library/Dhamma%20Talk%202.mp3">Dhamma Talk Two</a>
    <a href="/MP3Library/notes.wma">Notes</a>
    <a href="/MP3Library/mislabeled.mp3">Mislabeled</a>
  `));
  site.set("/MP3Library/Dhamma-Talk-1.mp3", { body: makeMp3(20), contentType: "audio/mpeg", etag: '"talk-1"' });
  site.set("/MP3Library/Dhamma%20Talk%202.mp3", { body: makeMp3(30), contentType: "audio/mpeg", etag: '"talk-2"' });
  site.set("/MP3Library/mislabeled.mp3", { body: "<html>not audio</html>", contentType: "text/html" });
}

export async function withCatalogSite<T>(run: (site: FixtureSite) => Promise<T>, options: CatalogOptions = {}): Promise<T> {
  const site = new FixtureSite();
  await site.start();
  try {
    installCatalog(site, options);
    return await run(site);
  } finally {
    await site.stop();
  }
}

export function audioSourceFor(site: FixtureSite): SourceConfig {
  return { ...site.source(), seeds: [{ url: `${site.origin}/AudioInEnglish.htm`, language: "en" }] };
}

export function fetcherFor(source: SourceConfig, overrides: Partial<FetcherOptions> = {}): Fetcher {
  return new Fetcher({ source, minIntervalMs: 0, backoffMs: 1, sleep: async () => {}, ...overrides });
}
