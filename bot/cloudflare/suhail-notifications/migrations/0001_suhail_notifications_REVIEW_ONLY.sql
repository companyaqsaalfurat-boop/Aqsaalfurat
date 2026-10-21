-- REVIEW ONLY. Agent 5 must reconcile existing D1 schema, backup and approve migration.
-- No production schema is changed by this deliverable.
CREATE TABLE IF NOT EXISTS suhn_events(
 event_id TEXT PRIMARY KEY,dedup_key TEXT NOT NULL UNIQUE,
 type TEXT NOT NULL,subject_id TEXT NOT NULL,company_id TEXT NOT NULL,
 created_at INTEGER NOT NULL,classification TEXT NOT NULL,severity TEXT NOT NULL,
 source_json TEXT NOT NULL,text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS suhn_inbox(
 inbox_id TEXT PRIMARY KEY,event_id TEXT NOT NULL REFERENCES suhn_events(event_id),
 user_id TEXT NOT NULL,company_id TEXT NOT NULL,role TEXT NOT NULL,
 classification TEXT NOT NULL,created_at INTEGER NOT NULL,read_at INTEGER
);
CREATE INDEX IF NOT EXISTS suhn_inbox_user ON suhn_inbox(company_id,user_id,role,created_at DESC);
CREATE INDEX IF NOT EXISTS suhn_inbox_unread ON suhn_inbox(company_id,user_id,read_at);
CREATE TABLE IF NOT EXISTS suhn_deliveries(
 delivery_id TEXT PRIMARY KEY,event_id TEXT NOT NULL REFERENCES suhn_events(event_id),
 user_id TEXT NOT NULL,channel TEXT NOT NULL,target TEXT NOT NULL,
 status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL DEFAULT 0,lease_until INTEGER NOT NULL DEFAULT 0,
 finished_at INTEGER,receipt TEXT
);
CREATE INDEX IF NOT EXISTS suhn_delivery_queue ON suhn_deliveries(status,next_attempt_at);
CREATE TABLE IF NOT EXISTS suhn_push_subscriptions(
 subscription_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,company_id TEXT NOT NULL,
 role TEXT NOT NULL,endpoint TEXT NOT NULL,p256dh TEXT NOT NULL,auth TEXT NOT NULL,
 UNIQUE(company_id,user_id,endpoint)
);
CREATE INDEX IF NOT EXISTS suhn_subscriptions_user ON suhn_push_subscriptions(company_id,user_id);
CREATE TABLE IF NOT EXISTS suhn_preferences(
 company_id TEXT NOT NULL,user_id TEXT NOT NULL,data_json TEXT NOT NULL,
 PRIMARY KEY(company_id,user_id)
);
