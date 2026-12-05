# One Node platform

One app for every One Node customer: a public website where shops choose their
business type and features, an admin where One Node approves requests and issues
licence keys, and a POS app that opens the right shop from the key.

Runs on Cloudflare (Worker + D1). Everything is in three places:

| Path | What it is |
|---|---|
| `src/worker.js` | The whole server: website API, admin API, POS API |
| `migrations/` | Database tables (every shop row carries `tenant_id`) |
| `public/` | `index.html` website, `admin.html` One Node admin, `app.html` POS |

## How a customer gets started

1. Customer opens the website, picks a business type and features, sends a request.
2. One Node admin approves it: picks a shop code and licence dates, gets a key like `ONE-7KQ2-MX9D-P4TW`.
3. Customer opens `/app`, enters the key, creates the owner login, and starts billing.
4. The shop profile (name, type, features, licence dates) is locked to the key.
   After the licence ends the shop can still view bills but can't bill.

## What a shop gets (stage 2)

Each part shows only if it's in the shop's licence.

- **Tables** — running bills per table, add rounds, remove items (owner password once the kitchen has them), move to another table, settle with discount. Owner adds tables (quick "Table 1–10") and names areas.
- **Kitchen** — `/kitchen` on the kitchen tablet shows tickets with notes and minutes waiting; tap Ready. Optional KOT slip printing.
- **QR menu** — each table gets its own QR (random code; "New code" retires a lost card). Customers order from their phone; staff accept or reject in **QR orders** (with a beep); accepted orders go on the table's bill and to the kitchen; the customer's phone shows the status.
- **Bills** — any past day, print again, edit or cancel today's bills with the owner password (the difference is shown as collect or give back), download the day as a spreadsheet (CSV), close the day with cash/UPI/card totals.
- **Printing** — browser print on 58 mm or 80 mm thermal paper; bill header/footer and UPI ID from My shop.
- Screens refresh every 5 s while in use and every 30 s when idle (One Node Saver policy).

Tests: `python3 tests/journey.py`, `tests/pricing.py`, `tests/stage2.py`, `tests/stage3.py`, `tests/reports.py`, `tests/admins.py`, `tests/shops.py` (each against a fresh local database). Set `ONENODE_BASE` (default `http://127.0.0.1:8787`) to test another port.

## Retail, takeaway and service businesses (stage 3)

- **Stock** — track stock per product, opening stock, "warn at" level, Stock in (with note) and Count (owner) to fix the shelf count. Sales take stock out; cancels and edits put it back. Low-stock warning after each bill.
- **Barcode** — save a barcode on each product; a USB/Bluetooth scanner typing into Billing adds the product. Phones with Chrome can scan with the camera.
- **Credit book (udhaar)** — put a bill on a customer's credit, record money paid back (cash/UPI/card), WhatsApp reminder, full history. Day report shows credit given and paid back; cash in drawer includes credit paid back in cash.
- **Order link** — each shop gets a private link + QR; customers order for pickup (or delivery, if turned on); staff Accept → Mark ready → Bill it; the customer's phone shows the status. Takeaway shops with the QR menu get the same as a counter QR. "New link" retires the old one.
- **Tokens** — takeaway bills get a token number that starts again at 1 each day; printed large on the bill.
- **Swiggy / Zomato** — mark an order as Swiggy or Zomato; it's counted as paid online (no cash, no parcel charge) and shown separately in reports.
- **Members and fees** — members with plan, fee and how many months it covers; due / overdue lists, Collect fee (moves the next due date), WhatsApp reminders, payment history.
- **Appointments** — day and week view, staff names, double-booking warning, Done & bill (opens Billing with the service), no-show, cancel, WhatsApp reminder.

## Installable app

The POS (`/app`) installs like an app on Android, Windows, Mac and iPhone: its own One Node icon, full screen, opens fast,
and still opens with no internet (it then says so instead of pretending a bill was saved). Chrome shows **Install app** in the
header; on iPhone use Share → Add to Home Screen. Long-press the icon for the Kitchen screen and Bills shortcuts.
Shop data is never stored on the device — bills always live on the server.

The Android APK (Play Store / WhatsApp install) is built in stage 4, once the live address exists.

## Run it on your computer

```bash
npm install
echo "ADMIN_PASSWORD=choose-a-strong-one" > .dev.vars
npx wrangler d1 migrations apply onenode --local
npx wrangler dev --local
# website http://localhost:8787  ·  admin /admin  ·  POS /app
python3 tests/journey.py   # full test: request -> key -> billing, shop separation
```

## Put it live (later)

```bash
npx wrangler login
npx wrangler d1 create onenode          # copy the database_id into wrangler.toml
npx wrangler d1 migrations apply onenode --remote
npx wrangler secret put ADMIN_PASSWORD
npx wrangler deploy
```
