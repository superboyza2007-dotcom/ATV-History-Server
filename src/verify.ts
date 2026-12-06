import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import type { HistoryCategory } from "./categories";

type Source = { table: string; category: HistoryCategory };
const SOURCES: readonly Source[] = [
  { table: "vehicleStatusHistory", category: "vehicle_status_history" },
  { table: "vehicleHistoryCycles", category: "vehicle_history_cycles" },
  { table: "vehicleHistoryEvents", category: "vehicle_history_events" },
  { table: "repairHistoryRecords", category: "repair_history_records" },
  { table: "repairHistoryStatusEvents", category: "repair_history_status_events" },
  { table: "appOperationalHistory", category: "app_operational_history" },
  { table: "appDailyArchives", category: "daily_archives" },
  { table: "mechanicRepairRecords", category: "mechanic_repair_records" },
];

function arg(name: string): string | undefined {
  const prefix = `${name}=`;
  return process.argv.find(value => value.startsWith(prefix))?.slice(prefix.length) || undefined;
}

async function countSource(pool: Pool, table: string): Promise<number | null> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS count FROM \`${table}\``);
    return Number(rows[0]?.count ?? 0);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/doesn't exist|does not exist|unknown table/i.test(message)) return null;
    throw error;
  }
}

async function main() {
  const only = arg("--only");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (!process.env.HISTORY_DATABASE_URL) throw new Error("HISTORY_DATABASE_URL is required");
  const source = mysql.createPool({ uri: process.env.DATABASE_URL, waitForConnections: true, connectionLimit: 2, dateStrings: true });
  const history = mysql.createPool({ uri: process.env.HISTORY_DATABASE_URL, waitForConnections: true, connectionLimit: 2, dateStrings: true });
  const rows: Array<{ source: string; category: string; sourceCount: number | null; historyCount: number; status: string }> = [];
  try {
    for (const item of SOURCES) {
      if (only && item.table !== only && item.category !== only) continue;
      const sourceCount = await countSource(source, item.table);
      const [historyRows] = await history.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM history_records WHERE source_table = ? AND category = ?", [item.table, item.category]);
      const historyCount = Number(historyRows[0]?.count ?? 0);
      const status = sourceCount === null ? "MISSING_SOURCE_TABLE" : historyCount >= sourceCount ? "OK" : "INCOMPLETE";
      rows.push({ source: item.table, category: item.category, sourceCount, historyCount, status });
    }
    const [snapshotRows] = await history.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM history_records WHERE source_table IN ('maintenanceResetHistory', 'sessionActivityHistory', 'vehicleHistoryEvents') AND source_record_id LIKE 'snapshot:%'");
    rows.push({ source: "appOperationsSnapshots(history fields)", category: "snapshot-expanded", sourceCount: null, historyCount: Number(snapshotRows[0]?.count ?? 0), status: "REPORT_ONLY" });
    console.table(rows);
    const failed = rows.some(row => row.status === "INCOMPLETE");
    if (failed) throw new Error("History backfill verification found incomplete categories");
  } finally {
    await source.end();
    await history.end();
  }
}

main().catch(error => {
  console.error("[history-verify] failed", error);
  process.exitCode = 1;
});
