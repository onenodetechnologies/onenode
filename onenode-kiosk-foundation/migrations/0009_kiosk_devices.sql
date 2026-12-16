-- OneNode Kiosk device registry. Additive migration; existing POS tables are untouched.
CREATE TABLE IF NOT EXISTS kiosk_devices (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  device_uid        TEXT NOT NULL,
  device_name       TEXT NOT NULL,
  platform          TEXT NOT NULL DEFAULT 'android',
  app_version       TEXT NOT NULL DEFAULT '0.1.0',
  operating_mode    TEXT NOT NULL DEFAULT 'normal'
                    CHECK (operating_mode IN ('normal', 'kiosk')),
  status            TEXT NOT NULL DEFAULT 'offline'
                    CHECK (status IN ('online', 'offline', 'revoked')),
  device_token_hash TEXT NOT NULL,
  last_seen_at      TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  revoked_at        TEXT,
  UNIQUE (tenant_id, device_uid)
);

CREATE INDEX IF NOT EXISTS kiosk_devices_tenant_status
  ON kiosk_devices (tenant_id, status, last_seen_at);

CREATE INDEX IF NOT EXISTS kiosk_devices_token
  ON kiosk_devices (device_token_hash);
