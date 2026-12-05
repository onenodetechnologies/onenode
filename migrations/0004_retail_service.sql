-- Stage 3: stock, barcodes, customer credit, order link, tokens, online-order channels,
-- members, fees and appointments.

-- Stock is NULL when the shop doesn't track it for that item.
ALTER TABLE items ADD COLUMN stock REAL;
ALTER TABLE items ADD COLUMN low_stock REAL;
ALTER TABLE items ADD COLUMN barcode TEXT;
ALTER TABLE items ADD COLUMN unit TEXT NOT NULL DEFAULT '';
CREATE INDEX items_barcode ON items (tenant_id, barcode);

CREATE TABLE stock_moves (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  item_id   INTEGER NOT NULL,
  at        TEXT NOT NULL,
  change    REAL NOT NULL,           -- + came in, - went out
  reason    TEXT NOT NULL,           -- sale | cancel | edit | restock | adjust
  bill_id   INTEGER,
  user_id   INTEGER,
  note      TEXT
);
CREATE INDEX stock_moves_item ON stock_moves (tenant_id, item_id, at);

CREATE TABLE customers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL,
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL DEFAULT '',
  note       TEXT,
  created_at TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX customers_tenant ON customers (tenant_id, name);

-- Udhaar book: + the customer owes more (a bill on credit), - they paid back.
CREATE TABLE credit_entries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   TEXT NOT NULL,
  customer_id INTEGER NOT NULL,
  at          TEXT NOT NULL,
  day         TEXT NOT NULL,
  amount      REAL NOT NULL,
  bill_id     INTEGER,
  mode        TEXT,
  note        TEXT,
  user_id     INTEGER
);
CREATE INDEX credit_customer ON credit_entries (tenant_id, customer_id);
CREATE INDEX credit_day ON credit_entries (tenant_id, day);

ALTER TABLE bills ADD COLUMN customer_id INTEGER;
ALTER TABLE bills ADD COLUMN token_no INTEGER;
ALTER TABLE bills ADD COLUMN channel TEXT NOT NULL DEFAULT 'shop';   -- shop | swiggy | zomato | link | qr
ALTER TABLE bills ADD COLUMN member_id INTEGER;

-- Orders from the shop's order link (retail) or counter QR (takeaway), waiting for staff.
CREATE TABLE web_orders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  source     TEXT NOT NULL,          -- link | qr
  name       TEXT NOT NULL DEFAULT '',
  phone      TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL DEFAULT 'pickup',   -- pickup | delivery
  address    TEXT,
  lines      TEXT NOT NULL,
  note       TEXT,
  total      REAL NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | ready | done | rejected
  token      TEXT NOT NULL,
  bill_id    INTEGER
);
CREATE INDEX web_orders_tenant ON web_orders (tenant_id, status);

CREATE TABLE members (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL,
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL DEFAULT '',
  plan       TEXT NOT NULL DEFAULT '',
  fee        REAL NOT NULL DEFAULT 0,
  months     INTEGER NOT NULL DEFAULT 1,   -- fee covers this many months
  joined     TEXT NOT NULL,
  next_due   TEXT,
  note       TEXT,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX members_tenant ON members (tenant_id, active, next_due);

CREATE TABLE appointments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL,
  day        TEXT NOT NULL,
  time       TEXT NOT NULL,          -- HH:MM
  minutes    INTEGER NOT NULL DEFAULT 30,
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL DEFAULT '',
  member_id  INTEGER,
  service    TEXT NOT NULL DEFAULT '',
  staff      TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'booked',  -- booked | done | cancelled | no_show
  note       TEXT,
  bill_id    INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX appointments_day ON appointments (tenant_id, day, time);
