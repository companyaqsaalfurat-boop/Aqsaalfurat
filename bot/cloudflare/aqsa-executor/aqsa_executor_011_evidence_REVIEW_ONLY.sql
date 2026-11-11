-- REVIEW ONLY. Applies on top of aqsa_executor_001..009 (isolated names; no existing table is altered).
-- Evidence memory (card EVIDENCE-MEMORY): a tender document is extracted ONCE on Harith's laptop (condense.py,
-- signed factory job), indexed by page, and questions like «شروط الدفع؟» are answered from the page quote by rules,
-- with no AI call. Used only when SUHAIL_EVIDENCE_ENABLED=1; without these tables the feature answers as disabled.
-- Never applied with `wrangler d1 execute --remote` without the owner's approval.
-- Rollback: DROP TABLE suhail_doc_facts; DROP TABLE suhail_doc_pages; DROP TABLE suhail_doc_sources; (nothing else depends on them).
--
-- Rules:
--  * A fact is bound to source_sha256 + page + verbatim quote. Changing one byte of the source = a new sha256 = new
--    rows; rows of the old sha are never returned for the new one.
--  * origin: 'rules' (laptop extraction), 'ai' (model suggestion, NEVER verified at insert), 'human'.
--  * company_id is in every key and every query: no company reads another company's evidence.
--  * Page text is NOT stored here (only its sha256 and size); the document stays on the laptop/Drive.
CREATE TABLE IF NOT EXISTS suhail_doc_sources (
 company_id TEXT NOT NULL,
 source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
 name TEXT NOT NULL CHECK(length(name)<=160),
 tender_id TEXT CHECK(tender_id IS NULL OR length(tender_id)<=120),
 pages INTEGER NOT NULL CHECK(pages>=0 AND pages<=5000),
 complete INTEGER NOT NULL CHECK(complete IN (0,1)),       -- 0 = some pages unreadable (OCR needed)
 reader TEXT NOT NULL CHECK(length(reader)<=80),
 job_id TEXT,                                              -- the signed factory job that produced it
 created_by TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,source_sha256)
);
CREATE INDEX IF NOT EXISTS suhail_doc_sources_tender ON suhail_doc_sources(company_id,tender_id,created_at);
CREATE TABLE IF NOT EXISTS suhail_doc_pages (
 company_id TEXT NOT NULL,
 source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
 page INTEGER NOT NULL CHECK(page>=1 AND page<=5000),
 text_sha256 TEXT NOT NULL CHECK(length(text_sha256)=64),
 chars INTEGER NOT NULL CHECK(chars>=0),
 ocr INTEGER NOT NULL DEFAULT 0 CHECK(ocr IN (0,1)),
 readable INTEGER NOT NULL DEFAULT 1 CHECK(readable IN (0,1)),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,source_sha256,page)
);
CREATE TABLE IF NOT EXISTS suhail_doc_facts (
 fact_id TEXT PRIMARY KEY CHECK(length(fact_id)=64),       -- sha256(company, source, key, page, quote, origin): re-ingest is idempotent
 company_id TEXT NOT NULL,
 source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
 key TEXT NOT NULL CHECK(length(key)<=40),
 value TEXT NOT NULL CHECK(length(value)<=600),
 page INTEGER NOT NULL CHECK(page>=1 AND page<=5000),
 quote TEXT NOT NULL CHECK(length(quote)>=1 AND length(quote)<=600),
 origin TEXT NOT NULL CHECK(origin IN ('rules','ai','human')),
 verified_by TEXT,                                         -- NULL until a person approves it
 verified_at INTEGER,
 created_at INTEGER NOT NULL,
 CHECK(origin<>'human' OR verified_by IS NOT NULL),
 CHECK((verified_by IS NULL)=(verified_at IS NULL))
);
CREATE INDEX IF NOT EXISTS suhail_doc_facts_lookup ON suhail_doc_facts(company_id,source_sha256,key,page);
