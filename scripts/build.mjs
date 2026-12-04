import { build } from "vite";
import { cp, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

await build();
const root = process.cwd();
const dist = join(root, "dist");
const packageRoot = join(root, "node_modules", "pdfjs-dist");
await Promise.all(["cmaps", "standard_fonts", "wasm", "iccs", "image_decoders"].map((directory) =>
  cp(join(packageRoot, directory), join(dist, "pdfjs", directory), { recursive: true })));

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = await Promise.all(entries.map((entry) => {
    const full = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(full) : Promise.resolve([full]);
  }));
  return paths.flat();
}

const shellFiles = (await filesUnder(dist)).filter((file) => {
  const path = relative(dist, file).split(sep).join("/");
  return !file.endsWith(`${sep}sw.js`) && !path.startsWith("pdfjs/");
}).map((file) =>
  `./${relative(dist, file).split(sep).join("/")}`);
const template = await readFile(join(root, "scripts", "service-worker.template.js"), "utf8");
await writeFile(join(dist, "sw.js"), template.replace("__APP_SHELL__", JSON.stringify(shellFiles)));
