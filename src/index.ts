import "dotenv/config";
import type { Server } from "node:http";
import { createHistoryApp } from "./app";
import { ATV_HISTORY_CATALOG } from "./contract";
import { createHistoryStore } from "./store";

const databaseUrl =
  process.env.HISTORY_DATABASE_URL ??
  (process.env.HISTORY_USE_MANAGED_DATABASE === "true"
    ? process.env.DATABASE_URL
    : undefined);

if (!databaseUrl) {
  throw new Error(
    "HISTORY_DATABASE_URL is required, or set HISTORY_USE_MANAGED_DATABASE=true with a separate managed DATABASE_URL"
  );
}

const port = Number(process.env.HISTORY_PORT ?? 3400);
const store = createHistoryStore(databaseUrl);
let server: Server | undefined;

async function start() {
  await store.ensureSchema();
  await store.syncCatalog(ATV_HISTORY_CATALOG);
  const app = createHistoryApp(store);
  server = app.listen(port, "0.0.0.0", () => {
    console.log(`[history-server] listening on http://0.0.0.0:${port}`);
  });
}

async function shutdown(signal: string) {
  console.log(`[history-server] ${signal}; shutting down`);
  if (server) {
    server.close(async () => {
      await store.close();
      process.exit(0);
    });
    return;
  }
  await store.close();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

start().catch(async error => {
  console.error("[history-server] failed to initialize", error);
  await store.close();
  process.exit(1);
});
