import type { Express } from "express";
import { createHistoryApp } from "./app";
import { ATV_HISTORY_CATALOG } from "./contract";
import { createHistoryStore, type HistoryStore } from "./store";

let companionHistoryStore: HistoryStore | null = null;

export function getCompanionHistoryStore(): HistoryStore | null {
  return companionHistoryStore;
}

export async function mountHistoryCompanion(app: Express): Promise<boolean> {
  const databaseUrl = process.env.HISTORY_DATABASE_URL;
  if (!databaseUrl) {
    console.warn(
      "[history-server] HISTORY_DATABASE_URL is not configured; companion service is disabled"
    );
    return false;
  }
  if (!process.env.HISTORY_ADMIN_PASSWORD || !process.env.HISTORY_API_TOKEN) {
    console.warn(
      "[history-server] HISTORY_ADMIN_PASSWORD and HISTORY_API_TOKEN are required; companion service is disabled"
    );
    return false;
  }

  const store = createHistoryStore(databaseUrl);
  try {
    await store.ensureSchema();
    await store.syncCatalog(ATV_HISTORY_CATALOG);
    companionHistoryStore = store;
    app.use("/history", createHistoryApp(store));
    console.log(
      "[history-server] companion mounted at /history/ with a separate database"
    );
    return true;
  } catch (error) {
    await store.close();
    companionHistoryStore = null;
    console.error(
      "[history-server] companion failed to initialize; ATV will continue without it",
      error
    );
    return false;
  }
}
