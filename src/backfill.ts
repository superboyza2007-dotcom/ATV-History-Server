import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { ATV_HISTORY_CATALOG } from "./contract";
import { createHistoryStore, type HistoryRecordInput } from "./store";
import type { HistoryCategory } from "./categories";

const CHUNK_SIZE = 500;

type BackfillSource = {
  table: string;
  category: HistoryCategory;
  idFields: string[];
  vehicleFields: string[];
  dateFields: string[];
  actorFields: string[];
};

const SOURCES: readonly BackfillSource[] = [
  { table: "vehicleStatusHistory", category: "vehicle_status_history", idFields: ["id"], vehicleFields: ["vehicleId", "vehicleNumber"], dateFields: ["createdAt"], actorFields: ["actorUserId"] },
  { table: "vehicleHistoryCycles", category: "vehicle_history_cycles", idFields: ["cycleId"], vehicleFields: ["vehicleNumber"], dateFields: ["startedAt", "createdAt"], actorFields: [] },
  { table: "vehicleHistoryEvents", category: "vehicle_history_events", idFields: ["eventId", "idempotencyKey"], vehicleFields: ["vehicleNumber"], dateFields: ["occurredAt", "recordedAt"], actorFields: ["actor"] },
  { table: "repairHistoryRecords", category: "repair_history_records", idFields: ["historyId", "mechanicRepairId"], vehicleFields: ["vehicleNumber"], dateFields: ["processedAt", "reportedAt"], actorFields: ["technician"] },
  { table: "repairHistoryStatusEvents", category: "repair_history_status_events", idFields: ["id"], vehicleFields: ["vehicleNumber"], dateFields: ["changedAt"], actorFields: ["changedBy"] },
  { table: "appOperationalHistory", category: "app_operational_history", idFields: ["id"], vehicleFields: ["vehicleId", "vehicleNumber"], dateFields: ["createdAt"], actorFields: ["actorDirectoryUserId"] },
  { table: "appDailyArchives", category: "daily_archives", idFields: ["businessDate", "id"], vehicleFields: [], dateFields: ["createdAt", "updatedAt"], actorFields: [] },
  { table: "mechanicRepairRecords", category: "mechanic_repair_records", idFields: ["id"], vehicleFields: ["vehicleNumber"], dateFields: ["updatedAt", "createdAt"], actorFields: ["technician"] },
];

function arg(name: string): string | undefined {
  const prefix = `${name}=`;
  const value = process.argv.find(item => item.startsWith(prefix));
  return value?.slice(prefix.length) || undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function valueFrom(row: Record<string, unknown>, fields: readonly string[]): unknown {
  for (const field of fields) {
    if (row[field] !== undefined && row[field] !== null && String(row[field]).trim() !== "") return row[field];
  }
  return null;
}

function parseJsonField(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try { return JSON.parse(trimmed); } catch { return value; }
}

function rowPayload(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, parseJsonField(value)]));
}

function sourceRecordId(source: BackfillSource, row: Record<string, unknown>): string {
  const value = valueFrom(row, source.idFields);
  return `${source.table}:${value ?? JSON.stringify(row)}`.slice(0, 191);
}

function vehicleNumber(source: BackfillSource, row: Record<string, unknown>): number | null {
  const value = Number(valueFrom(row, source.vehicleFields));
  return Number.isInteger(value) && value > 0 ? value : null;
}

function isoDate(source: BackfillSource, row: Record<string, unknown>): string | null {
  const value = valueFrom(row, source.dateFields);
  if (value === null) return null;
  const date = new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function actor(source: BackfillSource, row: Record<string, unknown>): string | null {
  const value = valueFrom(row, source.actorFields);
  return value === null ? null : String(value);
}

function standardRecord(source: BackfillSource, row: Record<string, unknown>): HistoryRecordInput {
  return {
    category: source.category,
    sourceTable: source.table,
    sourceRecordId: sourceRecordId(source, row),
    vehicleNumber: vehicleNumber(source, row),
    occurredAt: isoDate(source, row),
    actor: actor(source, row),
    payload: rowPayload(row),
  };
}

function snapshotRecords(row: Record<string, unknown>): HistoryRecordInput[] {
  const snapshotKey = String(row.snapshotKey ?? "unknown");
  let payload: Record<string, unknown>;
  try { payload = asObject(JSON.parse(String(row.payload ?? "{}"))); } catch { return []; }
  const records: HistoryRecordInput[] = [];
  const resets = Array.isArray(payload.maintenanceResetHistory) ? payload.maintenanceResetHistory : [];
  resets.forEach((item, index) => {
    const value = asObject(item);
    const id = `${value.ruleId ?? "rule"}:${value.vehicleNumber ?? "vehicle"}:${value.createdAt ?? index}`;
    records.push({ category: "maintenance_reset_history", sourceTable: "maintenanceResetHistory", sourceRecordId: `snapshot:${snapshotKey}:reset:${id}`, vehicleNumber: Number.isInteger(Number(value.vehicleNumber)) ? Number(value.vehicleNumber) : null, occurredAt: typeof value.createdAt === "string" ? value.createdAt : null, actor: typeof value.actor === "string" ? value.actor : null, payload: { snapshotKey, ...value } });
  });
  const sessions = Array.isArray(payload.sessions) ? payload.sessions : [];
  sessions.forEach(sessionItem => {
    const session = asObject(sessionItem);
    const sessionId = String(session.sessionId ?? "unknown-session");
    const activities = Array.isArray(session.activityLog) ? session.activityLog : [];
    activities.forEach((item, index) => {
      const value = asObject(item);
      const id = String(value.id ?? `${value.createdAt ?? index}`);
      records.push({ category: "session_activity_history", sourceTable: "sessionActivityHistory", sourceRecordId: `snapshot:${sessionId}:activity:${id}`, vehicleNumber: null, occurredAt: typeof value.createdAt === "string" ? value.createdAt : null, actor: typeof value.actorId === "string" ? value.actorId : null, payload: { sessionId, ...value } });
    });
    const vehicleHistory = Array.isArray(session.vehicleHistory) ? session.vehicleHistory : [];
    vehicleHistory.forEach((item, index) => {
      const value = asObject(item);
      const id = String(value.id ?? `${value.vehicleId ?? index}:${value.addedAt ?? ""}:${value.removedAt ?? ""}`);
      records.push({ category: "vehicle_history_events", sourceTable: "vehicleHistoryEvents", sourceRecordId: `snapshot:${sessionId}:vehicle:${id}`, vehicleNumber: Number.isInteger(Number(value.number)) ? Number(value.number) : null, occurredAt: typeof value.addedAt === "string" ? value.addedAt : null, actor: null, payload: { sessionId, ...value } });
    });
  });
  return records;
}

async function readRows(pool: Pool, table: string): Promise<Record<string, unknown>[]> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM \`${table}\``);
    return rows as Record<string, unknown>[];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/doesn't exist|does not exist|unknown table/i.test(message)) {
      console.warn(`[history-backfill] skip missing table ${table}`);
      return [];
    }
    throw error;
  }
}

async function main() {
  const apply = hasFlag("--apply");
  const only = arg("--only");
  const limit = arg("--limit") ? Math.max(1, Number(arg("--limit"))) : undefined;
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (apply && !process.env.HISTORY_DATABASE_URL) throw new Error("HISTORY_DATABASE_URL is required with --apply");

  const sourcePool = mysql.createPool({ uri: process.env.DATABASE_URL, waitForConnections: true, connectionLimit: 3, dateStrings: true });
  const historyStore = apply ? createHistoryStore(process.env.HISTORY_DATABASE_URL!) : null;
  if (historyStore) {
    await historyStore.ensureSchema();
    await historyStore.syncCatalog(ATV_HISTORY_CATALOG);
  }

  const sources = SOURCES.filter(source => !only || source.table === only || source.category === only);
  const vehicleRows = await readRows(sourcePool, "vehicles");
  const vehicleNumberById = new Map(vehicleRows.map(row => [Number(row.id), Number(row.vehicleNumber)]));
  const summary: Array<{ source: string; records: number; ingested: number }> = [];
  try {
    for (const source of sources) {
      const rows = await readRows(sourcePool, source.table);
      const records = rows.map(row => {
        const record = standardRecord(source, row);
        if ((source.table === "vehicleStatusHistory" || source.table === "appOperationalHistory") && record.vehicleNumber === null) {
          const vehicleId = Number(row.vehicleId);
          record.vehicleNumber = vehicleNumberById.get(vehicleId) ?? null;
        }
        return record;
      });
      const limited = limit ? records.slice(0, limit) : records;
      let ingested = 0;
      if (historyStore) {
        for (let offset = 0; offset < limited.length; offset += CHUNK_SIZE) {
          const batch = limited.slice(offset, offset + CHUNK_SIZE);
          if (!batch.length) continue;
          const first = batch[0].sourceRecordId;
          const last = batch.at(-1)?.sourceRecordId ?? first;
          const result = await historyStore.ingest(`backfill:${source.table}:${first}:${last}`, "atv-backfill", batch);
          ingested += result.inserted;
          console.log(`[history-backfill] ${source.table} ${Math.min(offset + batch.length, limited.length)}/${limited.length} inserted=${result.inserted}${result.duplicateBatch ? " duplicate-batch" : ""}`);
        }
      }
      summary.push({ source: source.table, records: limited.length, ingested });
    }

    // Snapshot rows are handled separately because they contain multiple history arrays.
    const snapshotRows = !only || only === "appOperationsSnapshots"
      ? await readRows(sourcePool, "appOperationsSnapshots")
      : [];
    const snapshotRecordsValue = snapshotRows.flatMap(snapshotRecords);
    const limitedSnapshots = limit ? snapshotRecordsValue.slice(0, limit) : snapshotRecordsValue;
    let snapshotIngested = 0;
    if (historyStore) {
      for (let offset = 0; offset < limitedSnapshots.length; offset += CHUNK_SIZE) {
        const batch = limitedSnapshots.slice(offset, offset + CHUNK_SIZE);
        if (!batch.length) continue;
        const result = await historyStore.ingest(`backfill:appOperationsSnapshots:${offset}`, "atv-backfill", batch);
        snapshotIngested += result.inserted;
      }
    }
    summary.push({ source: "appOperationsSnapshots(history fields)", records: limitedSnapshots.length, ingested: snapshotIngested });
    console.table(summary);
    console.log(apply ? "[history-backfill] APPLY complete; no ATV rows were deleted." : "[history-backfill] DRY RUN complete; no History rows were written. Re-run with --apply to ingest.");
  } finally {
    await sourcePool.end();
    await historyStore?.close();
  }
}

main().catch(error => {
  console.error("[history-backfill] failed", error);
  process.exitCode = 1;
});
