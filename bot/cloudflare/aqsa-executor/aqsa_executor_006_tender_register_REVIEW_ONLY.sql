-- REVIEW ONLY · Card F. Do not apply to production without owner approval.
CREATE TABLE IF NOT EXISTS aqsa_tender_register (
 company_id TEXT NOT NULL,
 tender_id TEXT NOT NULL,
 entity TEXT NOT NULL DEFAULT '',
 tender_number TEXT NOT NULL DEFAULT '',
 title TEXT NOT NULL DEFAULT '',
 governorate TEXT NOT NULL DEFAULT '',
 estimated_cost_iqd INTEGER,
 closing_date TEXT,
 stage TEXT NOT NULL DEFAULT 'seen' CHECK(stage IN ('seen','rated','studied','decided','built','submitted','opened','won','lost','cancelled')),
 offer_iqd INTEGER,
 winning_offer_iqd INTEGER,
 winner TEXT NOT NULL DEFAULT '',
 notes TEXT NOT NULL DEFAULT '',
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,tender_id)
);
CREATE INDEX IF NOT EXISTS aqsa_tender_register_stage ON aqsa_tender_register(company_id,stage,closing_date);
CREATE TABLE IF NOT EXISTS aqsa_tender_events (
 id TEXT PRIMARY KEY,
 company_id TEXT NOT NULL,
 tender_id TEXT NOT NULL,
 stage TEXT NOT NULL,
 actor TEXT NOT NULL,
 at INTEGER NOT NULL,
 notes TEXT NOT NULL DEFAULT '',
 FOREIGN KEY(company_id,tender_id) REFERENCES aqsa_tender_register(company_id,tender_id)
);
CREATE INDEX IF NOT EXISTS aqsa_tender_events_tender ON aqsa_tender_events(company_id,tender_id,at);
CREATE TABLE IF NOT EXISTS aqsa_expiries (
 company_id TEXT NOT NULL,
 ref TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('guarantee','document')),
 amount_iqd INTEGER,
 expiry_date TEXT NOT NULL,
 notes TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,ref)
);
CREATE INDEX IF NOT EXISTS aqsa_expiries_due ON aqsa_expiries(company_id,expiry_date);
CREATE TABLE IF NOT EXISTS aqsa_tender_notices (
 company_id TEXT NOT NULL,
 notice_key TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,notice_key)
);
