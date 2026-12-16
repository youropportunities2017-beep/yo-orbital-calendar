PRAGMA foreign_keys = ON;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings VALUES ('mode','locked');
CREATE TABLE promos (
 id TEXT PRIMARY KEY, code_hash TEXT UNIQUE NOT NULL, label TEXT NOT NULL,
 duration INTEGER NOT NULL CHECK(duration BETWEEN 1 AND 3650), max_uses INTEGER NOT NULL CHECK(max_uses BETWEEN 1 AND 100000),
 used INTEGER NOT NULL DEFAULT 0, redeem_until INTEGER, revoked INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
);
CREATE TABLE subscriptions (
 id TEXT PRIMARY KEY, code_hash TEXT UNIQUE NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('paid','free','promo')),
 duration INTEGER NOT NULL CHECK(duration BETWEEN 1 AND 3650), max_sessions INTEGER NOT NULL CHECK(max_sessions BETWEEN 1 AND 10),
 created INTEGER NOT NULL, started INTEGER, expires INTEGER, revoked INTEGER NOT NULL DEFAULT 0, promo_id TEXT REFERENCES promos(id)
);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, sub_id TEXT NOT NULL REFERENCES subscriptions(id), label TEXT NOT NULL, created INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX sessions_sub ON sessions(sub_id,revoked);
CREATE TABLE admin_sessions(token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE rate_limits(key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE calendar_files(path TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TRIGGER promo_limit BEFORE INSERT ON subscriptions WHEN NEW.promo_id IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM promos WHERE id=NEW.promo_id AND revoked=0 AND used<max_uses AND (redeem_until IS NULL OR redeem_until>NEW.created)) THEN RAISE(ABORT,'PROMO_LIMIT') END;
 UPDATE promos SET used=used+1 WHERE id=NEW.promo_id;
END;
CREATE TRIGGER session_limit BEFORE INSERT ON sessions BEGIN
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM subscriptions WHERE id=NEW.sub_id AND revoked=0 AND expires>NEW.created AND (SELECT count(*) FROM sessions WHERE sub_id=NEW.sub_id AND revoked=0)<max_sessions) THEN RAISE(ABORT,'SESSION_LIMIT') END;
END;
