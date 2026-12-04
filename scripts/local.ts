import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Firestore } from "@google-cloud/firestore";
import { createAppHandler } from "../server/app";
import { Fetcher } from "../server/fetcher";
import { runIndex } from "../server/indexer";
import { FirestoreStore } from "../server/firestore-store";
import { DHAMMA_SOURCE } from "../server/sources";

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
const store = new FirestoreStore(db);
const fetcher = new Fetcher({ source: DHAMMA_SOURCE });
const handler = createAppHandler({ store, fetcher, distDir, caFile });

const httpServer: Server = createHttpServer((req, res) => void handler(req, res));
const httpsServer: Server = createHttpsServer(tls, (req, res) => void handler(req, res));
await new Promise<void>((resolve) => httpServer.listen(HTTP_PORT, "0.0.0.0", resolve));
await new Promise<void>((resolve) => httpsServer.listen(HTTPS_PORT, "0.0.0.0", resolve));

log(`app on http://${lanIp}:${HTTP_PORT} (this Mac: http://127.0.0.1:${HTTP_PORT})`);
log(`app on https://${lanIp}:${HTTPS_PORT} (this Mac: https://127.0.0.1:${HTTPS_PORT})`);
log(`install the local CA on other devices from http://${lanIp}:${HTTP_PORT}/tls/ca.crt`);

let indexing = false;
let nextTimer: NodeJS.Timeout | null = null;

async function reindex(reason: string): Promise<void> {
  if (indexing) return log(`skipping ${reason} index: a scan is already running`);
  indexing = true;
  log(`index started (${reason})`);
  try {
    const result = await runIndex({
      store,
      source: DHAMMA_SOURCE,
      fetcher,
      reportDir: join(dataDir, "reports"),
    });
    const { books, pagesVisited, pagesFailed } = result.report;
    log(
      `index ${result.report.status} generation ${result.generation}: ${books.listed} listed, ` +
        `${pagesVisited} pages (${pagesFailed} failed)`,
    );
  } catch (error) {
    log(`index failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    indexing = false;
  }
}

function scheduleIndex(delayMs: number): void {
  nextTimer = setTimeout(async () => {
    await reindex("scheduled");
    if (!shuttingDown) scheduleIndex(INDEX_INTERVAL_MS);
  }, delayMs);
}

const current = await store.currentMeta();
if (!current) {
  void reindex("initial").then(() => {
    if (!shuttingDown) scheduleIndex(INDEX_INTERVAL_MS);
  });
} else {
  const due = Date.parse(current.publishedAt) + INDEX_INTERVAL_MS - Date.now();
  log(`catalog generation ${current.generation} published ${current.publishedAt}`);
  scheduleIndex(Math.max(0, due));
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`${signal}: stopping`);
  if (nextTimer) clearTimeout(nextTimer);
  httpServer.closeAllConnections();
  httpsServer.closeAllConnections();
  await Promise.all([
    new Promise<void>((resolve) => httpServer.close(() => resolve())),
    new Promise<void>((resolve) => httpsServer.close(() => resolve())),
  ]);
  if (indexing) log("an index scan was in progress and is abandoned; the published generation is unchanged");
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
