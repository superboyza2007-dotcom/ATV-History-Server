import mysql, {
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";
import type { HistoryCategory } from "./categories";
import type { HistoryCatalogEntry } from "./contract";

export type HistoryRecordInput = {
  category: HistoryCategory;
  sourceTable: string;
  sourceRecordId: string;
  vehicleNumber?: number | null;
  occurredAt?: string | null;
  actor?: string | null;
  payload: Record<string, unknown>;
};

export type HistoryRecord = {
  id: number;
  category: HistoryCategory;
  sourceTable: string;
  sourceRecordId: string;
  vehicleNumber: number | null;
  occurredAt: string | null;
  recordedAt: string;
  actor: string | null;
  payload: Record<string, unknown>;
};

type HistoryRow = RowDataPacket & {
  id: number;
  category: HistoryCategory;
  source_table: string;
  source_record_id: string;
  vehicle_number: number | null;
  occurred_at: Date | string | null;
  recorded_at: Date | string;
  actor: string | null;
  payload: string | Record<string, unknown>;
};

function asIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function mapRow(row: HistoryRow): HistoryRecord {
  const payload =
    typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
  return {
    id: Number(row.id),
    category: row.category,
    sourceTable: row.source_table,
    sourceRecordId: row.source_record_id,
    vehicleNumber:
      row.vehicle_number === null ? null : Number(row.vehicle_number),
    occurredAt: asIso(row.occurred_at),
    recordedAt: asIso(row.recorded_at) as string,
    actor: row.actor,
    payload,
  };
}

export function createHistoryStore(databaseUrl: string) {
  const pool = mysql.createPool({
    uri: databaseUrl,
    waitForConnections: true,
    connectionLimit: Number(process.env.HISTORY_DB_POOL_SIZE ?? 5),
    dateStrings: true,
  });

  return {
    async ensureSchema() {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS history_records (
          id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
          category VARCHAR(64) NOT NULL,
          source_table VARCHAR(128) NOT NULL,
          source_record_id VARCHAR(191) NOT NULL,
          vehicle_number INT NULL,
          occurred_at DATETIME(3) NULL,
          recorded_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          actor VARCHAR(191) NULL,
          payload JSON NOT NULL,
          PRIMARY KEY (id),
          UNIQUE KEY history_records_source_unique (source_table, source_record_id),
          KEY history_records_category_time (category, occurred_at, id),
          KEY history_records_vehicle_time (vehicle_number, occurred_at, id),
          KEY history_records_source_time (source_table, occurred_at, id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS history_ingest_batches (
          batch_id VARCHAR(191) NOT NULL,
          source_system VARCHAR(128) NOT NULL,
          received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          record_count INT NOT NULL,
          PRIMARY KEY (batch_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS history_read_checkpoints (
          consumer_name VARCHAR(128) NOT NULL,
          category VARCHAR(64) NOT NULL,
          last_record_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (consumer_name, category)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS history_catalog (
          category VARCHAR(64) NOT NULL,
          source_table VARCHAR(128) NOT NULL,
          storage_table VARCHAR(128) NOT NULL,
          schema_version INT NOT NULL,
          description VARCHAR(512) NOT NULL,
          registered_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (category),
          UNIQUE KEY history_catalog_source_unique (source_table)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    },

    async ping() {
      await pool.query("SELECT 1");
    },

    async syncCatalog(entries: readonly HistoryCatalogEntry[]) {
      for (const entry of entries) {
        await pool.execute(
          `INSERT INTO history_catalog (category, source_table, storage_table, schema_version, description)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             source_table = VALUES(source_table),
             storage_table = VALUES(storage_table),
             schema_version = VALUES(schema_version),
             description = VALUES(description)`,
          [
            entry.category,
            entry.sourceTable,
            entry.storageTable,
            entry.schemaVersion,
            entry.description,
          ]
        );
      }
      return entries.length;
    },

    async listCatalog() {
      const [rows] = await pool.query<RowDataPacket[]>(
        "SELECT category, source_table AS sourceTable, storage_table AS storageTable, schema_version AS schemaVersion, description, updated_at AS updatedAt FROM history_catalog ORDER BY category"
      );
      return rows;
    },

    async ingest(
      batchId: string,
      sourceSystem: string,
      records: HistoryRecordInput[]
    ) {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [batchResult] = await connection.execute<ResultSetHeader>(
          "INSERT INTO history_ingest_batches (batch_id, source_system, record_count) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE batch_id = batch_id",
          [batchId, sourceSystem, records.length]
        );
        if (batchResult.affectedRows === 0) {
          await connection.rollback();
          return { inserted: 0, duplicateBatch: true };
        }

        let inserted = 0;
        for (const record of records) {
          const [result] = await connection.execute<ResultSetHeader>(
            `INSERT INTO history_records
              (category, source_table, source_record_id, vehicle_number, occurred_at, actor, payload)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               category = VALUES(category),
               vehicle_number = VALUES(vehicle_number),
               occurred_at = VALUES(occurred_at),
               actor = VALUES(actor),
               payload = VALUES(payload)`,
            [
              record.category,
              record.sourceTable,
              record.sourceRecordId,
              record.vehicleNumber ?? null,
              record.occurredAt ? new Date(record.occurredAt) : null,
              record.actor ?? null,
              JSON.stringify(record.payload),
            ]
          );
          if (result.affectedRows === 1) inserted += 1;
        }
        await connection.commit();
        return { inserted, duplicateBatch: false };
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    },

    async list(
      category: HistoryCategory,
      limit: number,
      afterId: number,
      vehicleNumber?: number
    ) {
      const params: Array<string | number> = [category, afterId];
      let where = "category = ? AND id > ?";
      if (vehicleNumber !== undefined) {
        where += " AND vehicle_number = ?";
        params.push(vehicleNumber);
      }
      const [rows] = await pool.query<HistoryRow[]>(
        `SELECT id, category, source_table, source_record_id, vehicle_number, occurred_at, recorded_at, actor, payload
         FROM history_records WHERE ${where} ORDER BY id ASC LIMIT ?`,
        [...params, limit]
      );
      return rows.map(mapRow);
    },

    async vehicleContext(vehicleNumber: number, limitPerCategory = 500) {
      const context = {} as Record<HistoryCategory, HistoryRecord[]>;
      const categories: HistoryCategory[] = [
        "vehicle_status_history",
        "vehicle_history_cycles",
        "vehicle_history_events",
        "repair_history_records",
        "repair_history_status_events",
        "maintenance_reset_history",
        "app_operational_history",
        "session_activity_history",
        "daily_archives",
        "mechanic_repair_records",
      ];
      for (const category of categories) {
        context[category] = await this.list(
          category,
          limitPerCategory,
          0,
          vehicleNumber
        );
      }
      return context;
    },

    async close() {
      await pool.end();
    },
  };
}

export type HistoryStore = ReturnType<typeof createHistoryStore>;
