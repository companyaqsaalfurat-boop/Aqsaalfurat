-- Additive R20 source-integrity attestations. Apply after r20_001; existing
-- declarations remain unverified. No source bytes or model output are stored.
CREATE TABLE IF NOT EXISTS suhail_r20_source_verifications (
 company_id TEXT NOT NULL,
 procedure_id TEXT NOT NULL,
 declared_content_sha256 TEXT NOT NULL,
 verified_content_sha256 TEXT NOT NULL,
 source_sha256 TEXT NOT NULL,
 source_bytes INTEGER NOT NULL CHECK(source_bytes > 0 AND source_bytes <= 1048576),
 verified_by TEXT NOT NULL,
 verified_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,procedure_id),
 FOREIGN KEY(company_id,procedure_id) REFERENCES suhail_r20_procedures(company_id,procedure_id)
);
