-- Explicit, officially confirmed application-opening schedules.
CREATE TABLE IF NOT EXISTS application_schedules (
 id TEXT PRIMARY KEY, program_id TEXT NOT NULL, program_name TEXT NOT NULL,
 phase_id TEXT NOT NULL, phase_label TEXT NOT NULL, cycle_year INTEGER NOT NULL,
 opened_on TEXT NOT NULL, deadline_on TEXT NOT NULL DEFAULT '', details_url TEXT NOT NULL DEFAULT '',
 notify INTEGER NOT NULL CHECK(notify IN (0,1)),
 state TEXT NOT NULL CHECK(state IN ('planned','published','cancelled','missed','review')) DEFAULT 'planned',
 revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS application_schedules_due ON application_schedules(state,opened_on);
CREATE INDEX IF NOT EXISTS application_schedules_program ON application_schedules(program_id,phase_id,cycle_year,state);
