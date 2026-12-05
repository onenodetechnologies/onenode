-- Prices for each business type's base package and each optional feature.
-- Rows here override the defaults in src/worker.js, so One Node can change
-- prices from the admin page without a code change.
CREATE TABLE prices (
  key    TEXT PRIMARY KEY,   -- "base:cafe", "feature:qr_menu", "discount:2" (percent off for 2 years)
  amount REAL NOT NULL
);

-- The quote the customer saw when they sent the request.
ALTER TABLE requests ADD COLUMN quote_total REAL;
ALTER TABLE requests ADD COLUMN quote_detail TEXT;   -- JSON: lines, per year, discount

-- The final licence fee agreed when One Node approved the shop.
ALTER TABLE tenants ADD COLUMN fee REAL;
ALTER TABLE tenants ADD COLUMN fee_detail TEXT;      -- JSON quote at approval
