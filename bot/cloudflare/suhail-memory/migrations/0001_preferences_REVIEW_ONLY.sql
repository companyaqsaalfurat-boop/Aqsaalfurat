-- REVIEW ONLY. Apply on isolated D1 staging after approval; NEVER on production automatically.
CREATE TABLE IF NOT EXISTS suhail_v2_memory_preferences (
 company_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 preference_key TEXT NOT NULL CHECK(preference_key = 'default_governorate'),
 preference_value TEXT NOT NULL CHECK(preference_value IN ('Kirkuk','Baghdad','Basra','Nineveh','Salah al-Din')),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY (company_id,user_id,preference_key)
);
CREATE INDEX IF NOT EXISTS suhail_v2_memory_updated ON suhail_v2_memory_preferences(updated_at);
