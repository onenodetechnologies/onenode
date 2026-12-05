-- One Node team logins: a super admin (all controls) and admins (fewer controls),
-- an activity log of everything they change, and an encrypted copy of each licence key
-- so the super admin can look it up again.
CREATE TABLE admins (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'admin',   -- super | admin
  pass_hash  TEXT NOT NULL,
  salt       TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login TEXT
);
CREATE TABLE admin_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  admin   TEXT NOT NULL,
  role    TEXT NOT NULL,
  action  TEXT NOT NULL,
  target  TEXT,
  detail  TEXT
);
CREATE INDEX admin_log_at ON admin_log (id DESC);
ALTER TABLE tenants ADD COLUMN key_enc TEXT;
ALTER TABLE tenants ADD COLUMN notes TEXT;
ALTER TABLE users ADD COLUMN last_login TEXT;
