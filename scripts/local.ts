import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Firestore } from "@google-cloud/firestore";
import { createAppHandler } from "../server/app";
import { AUDIO_CATALOG, BOOKS_CATALOG, type CatalogDefinition } from "../server/catalogs";
import { Fetcher } from "../server/fetcher";
import { runIndex } from "../server/indexer";
import { FirestoreStore } from "../server/firestore-store";
import { DHAMMA_SOURCE } from "../server/sources";
import type { CatalogStore } from "../server/store";

const root = fileURLToPath(new URL("..", import.meta.url));
const dataDir = join(root, "data");
const distDir = join(root, "dist");
const logDir = join(dataDir, "logs");
const FIRESTORE_HOST = "127.0.0.1";
const FIRESTORE_PORT = 8180;
const HTTP_PORT = Number(process.env.HTTP_PORT ?? 8080);
const HTTPS_PORT = Number(process.env.HTTPS_PORT ?? 8443);
const INDEX_INTERVAL_MS = 6 * 60 * 60 * 1000;
const EMULATOR_READY_TIMEOUT_MS = 120_000;

function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

if (!existsSync(join(distDir, "index.html"))) {
  console.error("dist/ is missing. Run `npm run build` first.");
  process.exit(1);
}

const certs = spawnSync("sh", [join(root, "scripts", "make-certs.sh")], { encoding: "utf8" });
if (certs.status !== 0) {
  console.error(certs.stderr || "certificate setup failed");
  process.exit(1);
}
const lanIp = /LAN_IP=(\S+)/.exec(certs.stdout)?.[1];
if (!lanIp) {
  console.error("could not determine the LAN IP");
  process.exit(1);
}
const tlsDir = join(dataDir, "tls");
const tls = { key: readFileSync(join(tlsDir, "server.key")), cert: readFileSync(join(tlsDir, "server.crt")) };
const caFile = join(tlsDir, "ca.crt");

mkdirSync(logDir, { recursive: true });
mkdirSync(join(dataDir, "firestore"), { recursive: true });

const emulator: ChildProcess = spawn(
  join(root, "node_modules", ".bin", "firebase"),
  [
    "emulators:start",
    "--only",
    "firestore",
    "--project",
    "appamada-local",
    "--import",
    join(dataDir, "firestore"),
    "--export-on-exit",
    join(dataDir, "firestore"),
  ],
  { cwd: root, stdio: ["ignore", openSync(join(logDir, "firestore-emulator.log"), "a"), "inherit"] },
);
let emulatorExited = false;
const emulatorDone = new Promise<void>((resolve) =>
  emulator.once("exit", (code) => {
    emulatorExited = true;
    if (!shuttingDown) {
      log(`Firestore emulator exited unexpectedly (code ${code}); see data/logs/firestore-emulator.log`);
      process.exit(1);
    }
    resolve();
  }),
);

let shuttingDown = false;

function waitForPort(port: number, host: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (emulatorExited) return reject(new Error("emulator exited before becoming ready"));
      const socket = connect({ port, host });
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) return reject(new Error(`timed out waiting for ${host}:${port}`));
        setTimeout(attempt, 500);
      });
    };
    attempt();
  });
}

process.env.FIRESTORE_EMULATOR_HOST = `${FIRESTORE_HOST}:${FIRESTORE_PORT}`;
log(`starting Firestore emulator on ${process.env.FIRESTORE_EMULATOR_HOST}`);
await waitForPort(FIRESTORE_PORT, FIRESTORE_HOST, EMULATOR_READY_TIMEOUT_MS);
log("Firestore emulator ready");

const db = new Firestore({ projectId: "appamada-local" });
const booksStore = new FirestoreStore(db, BOOKS_CATALOG.namespace);
const audioStore = new FirestoreStore(db, AUDIO_CATALOG.namespace);
const fetcher = new Fetcher({ source: DHAMMA_SOURCE });
const handler = createAppHandler({ books: booksStore, audio: audioStore, fetcher, distDir, caFile });

const httpServer: Server = createHttpServer((req, res) => void handler(req, res));
const httpsServer: Server = createHttpsServer(tls, (req, res) => void handler(req, res));
await new Promise<void>((resolve) => httpServer.listen(HTTP_PORT, "0.0.0.0", resolve));
await new Promise<void>((resolve) => httpsServer.listen(HTTPS_PORT, "0.0.0.0", resolve));

log(`app on http://${lanIp}:${HTTP_PORT} (this Mac: http://127.0.0.1:${HTTP_PORT})`);
log(`app on https://${lanIp}:${HTTPS_PORT} (this Mac: https://127.0.0.1:${HTTPS_PORT})`);
log(`install the local CA on other devices from http://${lanIp}:${HTTP_PORT}/tls/ca.crt`);

interface Schedule {
  catalog: CatalogDefinition;
  store: CatalogStore;
  indexing: boolean;
  timer: NodeJS.Timeout | null;
}

const schedules: Schedule[] = [
  { catalog: BOOKS_CATALOG, store: booksStore, indexing: false, timer: null },
  { catalog: AUDIO_CATALOG, store: audioStore, indexing: false, timer: null },
];

async function reindex(schedule: Schedule, reason: string): Promise<void> {
  const { catalog } = schedule;
  if (schedule.indexing) return log(`${catalog.name}: skipping ${reason} index, a scan is already running`);
  schedule.indexing = true;
  log(`${catalog.name}: index started (${reason})`);
  try {
    const result = await runIndex({
      store: schedule.store,
      source: catalog.source,
      kind: catalog.kind,
      fetcher,
      reportDir: join(dataDir, "reports", catalog.name),
    });
    const { books, pagesVisited, pagesFailed } = result.report;
    log(
      `${catalog.name}: index ${result.report.status} generation ${result.generation}: ${books.listed} listed, ` +
        `${pagesVisited} pages (${pagesFailed} failed)`,
    );
  } catch (error) {
    log(`${catalog.name}: index failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    schedule.indexing = false;
  }
}

function scheduleIndex(schedule: Schedule, delayMs: number): void {
  schedule.timer = setTimeout(async () => {
    await reindex(schedule, "scheduled");
    if (!shuttingDown) scheduleIndex(schedule, INDEX_INTERVAL_MS);
  }, delayMs);
}

for (const schedule of schedules) {
  const current = await schedule.store.currentMeta();
  if (!current) {
    void reindex(schedule, "initial").then(() => {
      if (!shuttingDown) scheduleIndex(schedule, INDEX_INTERVAL_MS);
    });
  } else {
    const due = Date.parse(current.publishedAt) + INDEX_INTERVAL_MS - Date.now();
    log(`${schedule.catalog.name}: generation ${current.generation} published ${current.publishedAt}`);
    scheduleIndex(schedule, Math.max(0, due));
  }
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`${signal}: stopping`);
  for (const schedule of schedules) if (schedule.timer) clearTimeout(schedule.timer);
  httpServer.closeAllConnections();
  httpsServer.closeAllConnections();
  await Promise.all([
    new Promise<void>((resolve) => httpServer.close(() => resolve())),
    new Promise<void>((resolve) => httpsServer.close(() => resolve())),
  ]);
  for (const schedule of schedules) {
    if (schedule.indexing) log(`${schedule.catalog.name}: an index scan was in progress and is abandoned; the published generation is unchanged`);
  }
  emulator.kill("SIGINT");
  const forceKill = setTimeout(() => emulator.kill("SIGKILL"), 60_000);
  await emulatorDone;
  clearTimeout(forceKill);
  await db.terminate().catch(() => {});
  log("stopped");
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
