-- History Server schema
-- Apply this file to a separate MySQL database. Do not point it at ATV's DATABASE_URL.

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS history_ingest_batches (
  batch_id VARCHAR(191) NOT NULL,
  source_system VARCHAR(128) NOT NULL,
  received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  record_count INT NOT NULL,
  PRIMARY KEY (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS history_read_checkpoints (
  consumer_name VARCHAR(128) NOT NULL,
  category VARCHAR(64) NOT NULL,
  last_record_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (consumer_name, category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
