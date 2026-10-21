-- STAGING ONLY. Apply after backing up D1, NEVER run against production without approval.
-- Only short, owner-entered reference notes; no raw documents/conversations/secrets.
CREATE TABLE IF NOT EXISTS suhail_v2_knowledge (
 company_id TEXT NOT NULL,
 knowledge_id TEXT NOT NULL,
 title TEXT NOT NULL,
 excerpt TEXT NOT NULL,
 source_ref TEXT NOT NULL,
 source_sha256 TEXT NOT NULL,
 content_sha256 TEXT NOT NULL,
 source_status TEXT NOT NULL CHECK(source_status = 'owner_declared_unverified'),
 visibility TEXT NOT NULL CHECK(visibility IN ('company','owner')),
 created_by TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,knowledge_id)
);
CREATE INDEX IF NOT EXISTS suhail_v2_knowledge_company ON suhail_v2_knowledge(company_id,visibility,created_at DESC);
