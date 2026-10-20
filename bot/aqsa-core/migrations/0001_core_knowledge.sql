-- AQSA CORE: isolated local D1/SQLite schema. DO NOT apply to remote without approval.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS aqsa_core_schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS aqsa_core_tenders (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  issuer TEXT NOT NULL,
  governorate TEXT NOT NULL,
  sector TEXT NOT NULL,
  deadline TEXT NOT NULL,
  validation_status TEXT NOT NULL CHECK(validation_status IN ('verified','unverified','needs_review','synthetic')),
  source_ref TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
);
CREATE INDEX IF NOT EXISTS aqsa_core_tenders_lookup ON aqsa_core_tenders(governorate,sector,deadline);
CREATE TABLE IF NOT EXISTS aqsa_core_companies (
  id TEXT PRIMARY KEY,
  legal_name TEXT NOT NULL,
  validation_status TEXT NOT NULL CHECK(validation_status IN ('verified','unverified','needs_review','synthetic')),
  source_ref TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
);
CREATE TABLE IF NOT EXISTS aqsa_core_prices (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  spec TEXT NOT NULL,
  unit TEXT NOT NULL,
  currency TEXT NOT NULL,
  observation_date TEXT NOT NULL,
  price_type TEXT NOT NULL,
  validation_status TEXT NOT NULL CHECK(validation_status IN ('verified','unverified','needs_review','synthetic')),
  source_ref TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
);
CREATE INDEX IF NOT EXISTS aqsa_core_prices_lookup ON aqsa_core_prices(item_id,spec,observation_date);
CREATE TABLE IF NOT EXISTS aqsa_core_suppliers (
  id TEXT PRIMARY KEY,
  country TEXT,
  validation_status TEXT NOT NULL CHECK(validation_status IN ('verified','unverified','needs_review','synthetic')),
  source_ref TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
);
CREATE TABLE IF NOT EXISTS aqsa_core_quotes (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  validation_status TEXT NOT NULL CHECK(validation_status IN ('verified','unverified','needs_review','synthetic')),
  source_ref TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
);
CREATE INDEX IF NOT EXISTS aqsa_core_quotes_lookup ON aqsa_core_quotes(item_id,supplier_id);
CREATE TABLE IF NOT EXISTS aqsa_core_templates (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  document_type TEXT NOT NULL,
  validation_status TEXT NOT NULL CHECK(validation_status IN ('verified','unverified','needs_review','synthetic')),
  source_ref TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  UNIQUE(company_id, document_type)
);
CREATE TABLE IF NOT EXISTS aqsa_core_cost_inputs (
  id TEXT PRIMARY KEY,
  validation_status TEXT NOT NULL CHECK(validation_status IN ('verified','unverified','needs_review','synthetic')),
  source_ref TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
);
CREATE TABLE IF NOT EXISTS aqsa_core_knowledge_entries (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('iraqi_phrase','procedure','correction','tender_outcome','document_rule','company_qualification')),
  validation_status TEXT NOT NULL CHECK(validation_status IN ('verified','unverified','needs_review','synthetic')),
  source_ref TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  reviewed_by TEXT,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
);
CREATE INDEX IF NOT EXISTS aqsa_core_knowledge_kind ON aqsa_core_knowledge_entries(kind,validation_status);
INSERT OR IGNORE INTO aqsa_core_schema_migrations(version, applied_at)
  VALUES ('0001_core_knowledge', '2026-10-20T00:00:00Z');
