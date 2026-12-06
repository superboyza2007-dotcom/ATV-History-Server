export const HISTORY_CATEGORIES = [
  "vehicle_status_history",
  "vehicle_history_cycles",
  "vehicle_history_events",
  "repair_history_records",
  "repair_history_status_events",
  "app_operational_history",
  "maintenance_reset_history",
  "session_activity_history",
  "daily_archives",
  "mechanic_repair_records",
] as const;

export type HistoryCategory = (typeof HISTORY_CATEGORIES)[number];

export function isHistoryCategory(value: unknown): value is HistoryCategory {
  return (
    typeof value === "string" &&
    (HISTORY_CATEGORIES as readonly string[]).includes(value)
  );
}
