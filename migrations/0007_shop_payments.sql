-- Shop accounts for One Node: licence payments received from each shop, plus what the admin
-- needs to run renewals. The renewal date is the existing tenants.licence_end.
-- owner_name, phone, business_type (sector), notes and fee already exist on tenants.

-- One row per payment a shop made to One Node (licence fee, renewal, add-on features).
CREATE TABLE tenant_payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   TEXT NOT NULL,
  amount      REAL NOT NULL,              -- rupees (INR), always > 0
  mode        TEXT NOT NULL,              -- cash | upi | bank | card
  reference   TEXT,                       -- UPI ref / UTR / cheque no.
  paid_on     TEXT NOT NULL,              -- YYYY-MM-DD, India date
  period_from TEXT,                       -- licence period this payment covers (optional)
  period_to   TEXT,
  note        TEXT,
  created_by  TEXT NOT NULL,              -- admin name, as in admin_log
  created_at  TEXT NOT NULL
);
CREATE INDEX tenant_payments_tenant ON tenant_payments (tenant_id, paid_on);

-- Plan label shown in the admin ("1 yr", "2 yr", "trial", or anything agreed). 'trial' marks a trial shop.
ALTER TABLE tenants ADD COLUMN plan TEXT;
-- Soft delete: set when the super admin archives a shop. The shop stops working until restored.
ALTER TABLE tenants ADD COLUMN archived_at TEXT;
