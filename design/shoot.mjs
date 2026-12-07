// Screenshots of the design prototype: node design/shoot.mjs
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
const { chromium } = createRequire(execSync("npm root -g").toString().trim() + "/")("playwright");
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const page = new URL("./prototype/index.html", import.meta.url);
const out = fileURLToPath(new URL("./screens/", import.meta.url));
mkdirSync(out, { recursive: true });

const shots = [
  ["desktop-books", "books", "light", 1440, 900],
  ["desktop-books-detail", "books/detail", "light", 1440, 900],
  ["desktop-talks", "talks", "light", 1440, 900],
  ["desktop-talks-dark", "talks", "dark", 1440, 900],
  ["desktop-reader", "books/reader", "light", 1440, 900],
  ["desktop-settings", "settings", "light", 1440, 900],
  ["mobile-books", "books", "light", 390, 844],
  ["mobile-books-detail", "books/detail", "light", 390, 844],
  ["mobile-talks", "talks", "light", 390, 844],
  ["mobile-now-playing", "talks/now", "dark", 390, 844],
  ["mobile-reader", "books/reader", "light", 390, 844],
  ["mobile-saved", "saved", "dark", 390, 844],
];

const browser = await chromium.launch();
for (const [name, state, theme, width, height] of shots) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  const tab = await ctx.newPage();
  await tab.goto(`${page.href}?theme=${theme}#${state}`);
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: `${out}${name}.png` });
  await ctx.close();
}
await browser.close();
console.log(`wrote ${shots.length} screens to ${out}`);
