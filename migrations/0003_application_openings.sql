-- Additive schema; existing subscriptions and calendar exports are untouched.
CREATE TABLE IF NOT EXISTS application_status (
 program_id TEXT NOT NULL, phase_id TEXT NOT NULL, cycle_year INTEGER NOT NULL,
 phase_label TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','open','extended','closed')),
 opened_on TEXT NOT NULL DEFAULT '', deadline_on TEXT NOT NULL DEFAULT '',
 details_url TEXT NOT NULL DEFAULT '', apply_url TEXT NOT NULL DEFAULT '',
 updated_at INTEGER NOT NULL, revision INTEGER NOT NULL, write_token TEXT NOT NULL,
 PRIMARY KEY(program_id,phase_id,cycle_year)
);
CREATE TABLE IF NOT EXISTS application_notifications (
 id INTEGER PRIMARY KEY AUTOINCREMENT, dedup_key TEXT NOT NULL UNIQUE,
 program_id TEXT NOT NULL, phase_id TEXT NOT NULL, cycle_year INTEGER NOT NULL,
 phase_label TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','extended','closed')),
 opened_on TEXT NOT NULL, deadline_on TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS application_notifications_recent ON application_notifications(created_at,id);
CREATE TABLE IF NOT EXISTS application_notification_reads (
 sub_id TEXT PRIMARY KEY REFERENCES subscriptions(id), last_read_id INTEGER NOT NULL DEFAULT 0
);
