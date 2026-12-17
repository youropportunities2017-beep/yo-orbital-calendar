-- Archive actual application calls without duplicating program records.
CREATE TABLE IF NOT EXISTS application_call_history (
 call_id INTEGER PRIMARY KEY AUTOINCREMENT, call_key TEXT NOT NULL UNIQUE,
 program_id TEXT NOT NULL, program_name TEXT NOT NULL, phase_id TEXT NOT NULL, cycle_year INTEGER NOT NULL,
 phase_label TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','extended','closed')),
 opened_on TEXT NOT NULL DEFAULT '', deadline_on TEXT NOT NULL DEFAULT '', details_url TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER, archive_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS application_calls_current ON application_call_history(program_id,phase_id,cycle_year) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS application_calls_archive_lookup ON application_call_history(program_id,phase_id,cycle_year,call_id);
INSERT OR IGNORE INTO application_call_history(call_key,program_id,program_name,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,details_url,created_at,updated_at,archived_at,archive_reason)
 SELECT 'legacy-'||s.write_token,s.program_id,'',s.phase_id,s.cycle_year,s.phase_label,s.status,s.opened_on,s.deadline_on,coalesce(nullif(s.details_url,''),s.apply_url,''),s.updated_at,s.updated_at,CASE WHEN s.status='closed' THEN s.updated_at END,CASE WHEN s.status='closed' THEN 'closed' END
 FROM application_status s WHERE s.status<>'pending' AND NOT EXISTS(SELECT 1 FROM application_call_history h WHERE h.program_id=s.program_id AND h.phase_id=s.phase_id AND h.cycle_year=s.cycle_year);
