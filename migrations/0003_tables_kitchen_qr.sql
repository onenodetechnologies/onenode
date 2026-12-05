-- Stage 2: tables, open (running) bills, kitchen tickets, QR orders, day closing, bill edits.

CREATE TABLE tables (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  label     TEXT NOT NULL,
  area      TEXT NOT NULL DEFAULT '',
  sort      INTEGER NOT NULL DEFAULT 0,
  active    INTEGER NOT NULL DEFAULT 1,
  qr_token  TEXT NOT NULL            -- random, so table QR links can't be guessed
);
CREATE INDEX tables_tenant ON tables (tenant_id, active);

-- Bills can now be 'open' (table still eating) before they are 'paid'.
ALTER TABLE bills ADD COLUMN table_id INTEGER;
ALTER TABLE bills ADD COLUMN paid_at TEXT;
ALTER TABLE bills ADD COLUMN edits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bills ADD COLUMN refunded REAL NOT NULL DEFAULT 0;
CREATE INDEX bills_open ON bills (tenant_id, status);

-- Kitchen state for each line: 'none' (no kitchen), 'new', 'sent', 'ready'.
ALTER TABLE bill_lines ADD COLUMN kot TEXT NOT NULL DEFAULT 'none';
ALTER TABLE bill_lines ADD COLUMN sent_at TEXT;
ALTER TABLE bill_lines ADD COLUMN note TEXT;

-- Extra payments on a bill (for example the difference collected after an edit).
CREATE TABLE payments (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  bill_id   INTEGER NOT NULL,
  day       TEXT NOT NULL,
  mode      TEXT NOT NULL,
  amount    REAL NOT NULL,          -- negative = money given back
  at        TEXT NOT NULL,
  note      TEXT
);
CREATE INDEX payments_tenant_day ON payments (tenant_id, day);

CREATE TABLE bill_edits (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL,
  bill_id    INTEGER NOT NULL,
  at         TEXT NOT NULL,
  user_id    INTEGER,
  reason     TEXT,
  old_total  REAL NOT NULL,
  new_total  REAL NOT NULL,
  old_lines  TEXT NOT NULL          -- JSON
);

-- Orders placed by customers from the table QR menu, waiting for staff.
CREATE TABLE qr_orders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL,
  table_id   INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  lines      TEXT NOT NULL,         -- JSON [{item_id, name, price, qty}]
  note       TEXT,
  total      REAL NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',   -- pending | accepted | rejected
  token      TEXT NOT NULL,         -- lets the customer's phone check status
  bill_id    INTEGER
);
CREATE INDEX qr_orders_tenant ON qr_orders (tenant_id, status);

CREATE TABLE day_closes (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  day       TEXT NOT NULL,
  closed_at TEXT NOT NULL,
  user_id   INTEGER,
  summary   TEXT NOT NULL,          -- JSON totals at closing time
  UNIQUE (tenant_id, day)
);
