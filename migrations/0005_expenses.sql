-- Expenses (rent, milk, gas, salaries...) so the owner sees what's left after costs.
CREATE TABLE expenses (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  day       TEXT NOT NULL,
  at        TEXT NOT NULL,
  category  TEXT NOT NULL DEFAULT 'Other',
  amount    REAL NOT NULL,
  mode      TEXT NOT NULL DEFAULT 'cash',   -- cash | upi | card (cash comes out of the drawer)
  note      TEXT,
  user_id   INTEGER,
  deleted   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX expenses_day ON expenses (tenant_id, day);
CREATE INDEX bills_day ON bills (tenant_id, day, status);
