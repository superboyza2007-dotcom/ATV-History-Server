import type { HistoryCategory } from "./categories";

export type HistoryCatalogEntry = {
  category: HistoryCategory;
  sourceTable: string;
  storageTable: "history_records";
  schemaVersion: number;
  description: string;
};

/**
 * The only place that needs updating when ATV adds a new history source.
 * The companion syncs this manifest on every startup before accepting data.
 */
export const ATV_HISTORY_CATALOG: readonly HistoryCatalogEntry[] = [
  {
    category: "vehicle_status_history",
    sourceTable: "vehicleStatusHistory",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Vehicle status transitions and lifecycle events",
  },
  {
    category: "vehicle_history_cycles",
    sourceTable: "vehicleHistoryCycles",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Central vehicle history cycles",
  },
  {
    category: "vehicle_history_events",
    sourceTable: "vehicleHistoryEvents",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Events inside central vehicle history cycles",
  },
  {
    category: "repair_history_records",
    sourceTable: "repairHistoryRecords",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Validated repair history records",
  },
  {
    category: "repair_history_status_events",
    sourceTable: "repairHistoryStatusEvents",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Repair status transitions",
  },
  {
    category: "app_operational_history",
    sourceTable: "appOperationalHistory",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Application operational audit history",
  },
  {
    category: "maintenance_reset_history",
    sourceTable: "maintenanceResetHistory",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Maintenance reset and cycle history",
  },
  {
    category: "session_activity_history",
    sourceTable: "sessionActivityHistory",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Session activity and vehicle membership history",
  },
  {
    category: "daily_archives",
    sourceTable: "appDailyArchives",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Daily archived operational snapshots",
  },
  {
    category: "mechanic_repair_records",
    sourceTable: "mechanicRepairRecords",
    storageTable: "history_records",
    schemaVersion: 1,
    description: "Mechanic repair log source records",
  },
];
