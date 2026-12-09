import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { GenkiWorkbenchStore } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Works both under tsx (src/server/index.ts -> repoRoot = ../..) and compiled dist/server/server/index.js (-> ../../..)
const repoRoot = __dirname.includes(`${path.sep}dist${path.sep}`)
  ? path.resolve(__dirname, "../../..")
  : path.resolve(__dirname, "../..");

const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 4210);
const dbPath = process.env.GENKI_DB ?? path.join(repoRoot, "data", "genki-workbench.sqlite3");
const fixturesDir = path.join(repoRoot, "fixtures", "pdfs");
const clientDistDir = path.join(repoRoot, "dist", "client");

const store = new GenkiWorkbenchStore(dbPath, fixturesDir);
const app = createApp(store, clientDistDir);

const server = app.listen(port, host, () => {
  console.log(`Genki Member Workbench listening at http://${host}:${port}`);
  console.log(`SQLite WAL database: ${dbPath}`);
  console.log(`Synthetic PDF fixtures: ${fixturesDir}`);
});

function shutdown() {
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
