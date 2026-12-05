-- One Node multi-tenant schema (Cloudflare D1 / SQLite).
-- Rule: every shop-owned table has tenant_id, and every query filters by it.

-- Requests sent from the One Node website (before a shop exists).
CREATE TABLE requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    TEXT NOT NULL,
  business_type TEXT NOT NULL,             -- cafe | takeaway | retail | service
  features      TEXT NOT NULL,             -- JSON array of feature ids
  plan_years    INTEGER NOT NULL,
  owner_name    TEXT NOT NULL,
  shop_name     TEXT NOT NULL,
  phone         TEXT NOT NULL,
  email         TEXT,
  address       TEXT,
  notes         TEXT,
  status        TEXT NOT NULL DEFAULT 'new',  -- new | approved | rejected
  tenant_id     TEXT
);

-- One row per shop (tenant). Profile fields are set by One Node and locked.
CREATE TABLE tenants (
  id             TEXT PRIMARY KEY,         -- short shop code, e.g. starlounge
  shop_name      TEXT NOT NULL,
  owner_name     TEXT NOT NULL,
  phone          TEXT,
  email          TEXT,
  address        TEXT,
  business_type  TEXT NOT NULL,
  features       TEXT NOT NULL,            -- JSON array, locked to the licence
  key_hash       TEXT NOT NULL UNIQUE,     -- SHA-256 of the licence key
  key_last4      TEXT NOT NULL,
  licence_start  TEXT NOT NULL,            -- YYYY-MM-DD
  licence_end    TEXT NOT NULL,            -- YYYY-MM-DD (last day included)
  status         TEXT NOT NULL DEFAULT 'active',  -- active | paused
  activated_at   TEXT,
  created_at     TEXT NOT NULL,
  request_id     INTEGER
);

CREATE TABLE users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL,
  username   TEXT NOT NULL,
  name       TEXT NOT NULL,
  role       TEXT NOT NULL,                -- owner | cashier
  pass_hash  TEXT NOT NULL,
  salt       TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, username)
);

-- Sessions for shop users and for the One Node admin (tenant_id = '__admin').
CREATE TABLE sessions (
  token      TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  user_id    INTEGER,
  role       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE items (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  name      TEXT NOT NULL,
  category  TEXT NOT NULL DEFAULT 'General',
  price     REAL NOT NULL,
  active    INTEGER NOT NULL DEFAULT 1,
  sort      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX items_tenant ON items (tenant_id, active);

CREATE TABLE bills (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   TEXT NOT NULL,
  number      INTEGER NOT NULL,            -- per-shop running number
  day         TEXT NOT NULL,               -- YYYY-MM-DD, India time
  created_at  TEXT NOT NULL,
  order_type  TEXT NOT NULL,               -- dine_in | takeaway | counter
  table_label TEXT,
  subtotal    REAL NOT NULL,
  extra       REAL NOT NULL DEFAULT 0,     -- parcel charge
  discount    REAL NOT NULL DEFAULT 0,
  total       REAL NOT NULL,
  pay_mode    TEXT NOT NULL,               -- cash | upi | card
  status      TEXT NOT NULL DEFAULT 'paid',-- paid | cancelled
  cancel_reason TEXT,
  user_id     INTEGER,
  UNIQUE (tenant_id, number)
);
CREATE INDEX bills_tenant_day ON bills (tenant_id, day);

CREATE TABLE bill_lines (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  bill_id   INTEGER NOT NULL,
  item_id   INTEGER,
  name      TEXT NOT NULL,
  qty       INTEGER NOT NULL,
  price     REAL NOT NULL
);
CREATE INDEX lines_bill ON bill_lines (tenant_id, bill_id);

-- Small per-shop settings the owner may change (not the locked profile).
CREATE TABLE settings (
  tenant_id TEXT NOT NULL,
  key       TEXT NOT NULL,
  value     TEXT NOT NULL,
  PRIMARY KEY (tenant_id, key)
);

-- Failed key / login attempts, to slow down guessing.
CREATE TABLE attempts (
  ip         TEXT NOT NULL,
  kind       TEXT NOT NULL,
  at         TEXT NOT NULL
);
CREATE INDEX attempts_ip ON attempts (ip, kind, at);
