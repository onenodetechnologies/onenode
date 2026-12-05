/*
 * One Node platform - multi-tenant server (Cloudflare Worker + D1).
 *
 *   /api/public/*  website: service catalogue and "send a request"
 *   /api/admin/*   One Node admin: approve requests, issue licence keys, manage shops
 *   /api/app/*     the POS app: activate with a key, log in, bill
 *
 * Every shop's data lives in the same database, tagged with tenant_id.
 * A shop session can only ever read or write rows with its own tenant_id:
 * the id comes from the session on the server, never from the browser.
 */

// ---------------------------------------------------------------- catalogue
// Business types and the features a customer can pick on the website.
// "core" features are always included and cannot be unticked.
// Every feature: [id, name, part of the base package?, one-line description for the website].
// The same feature works the same way in every business type; each type just offers the ones that make sense.
const F = {
  billing: ["billing", "Fast billing (cash, UPI, card)", true, "Tap items, take payment, print or share the bill in seconds."],
  reports: ["reports", "Daily sales reports and day closing", true, "Today, 7 and 30 day sales, top items, cash vs UPI, close the day."],
  tables: ["tables", "Table management", false, "Running bills per table, move tables, settle with discount."],
  parcel: ["parcel", "Parcel / packing charge", false, "Adds your packing charge to takeaway bills automatically."],
  kitchen: ["kitchen", "Kitchen order screen and KOT", false, "Orders appear on the kitchen tablet with notes and timers."],
  qr_menu: ["qr_menu", "QR menu: customers order from their phone", false, "Customers scan, order, and see when it's accepted."],
  tokens: ["tokens", "Token numbers for pickup", false, "Every bill gets a token that starts at 1 each day."],
  online_orders: ["online_orders", "Swiggy / Zomato order entry", false, "Keep Swiggy and Zomato sales in the same reports."],
  order_link: ["order_link", "Online order link (WhatsApp / Instagram)", false, "Your own order page: pickup or delivery, no commission."],
  stock: ["stock", "Stock tracking and low-stock alerts", false, "Stock goes down with every sale; get warned before you run out."],
  barcode: ["barcode", "Barcode scanning", false, "Scan with a barcode gun or the phone camera to add items."],
  credit: ["credit", "Customer credit (udhaar) book", false, "Bills on credit, payments back, WhatsApp reminders."],
  members: ["members", "Members / regular customers list", false, "Keep your regulars with phone, plan and notes."],
  fees: ["fees", "Monthly fees and due reminders", false, "Collect fees, see who is overdue, remind on WhatsApp."],
  appointments: ["appointments", "Appointments and slots", false, "Book slots by staff, avoid double booking, bill when done."],
  expenses: ["expenses", "Expenses and profit", false, "Note rent, milk, gas and salaries; see what's left each day."],
  staff: ["staff", "Cashier logins with controls", false, "Separate logins; cashiers can't cancel bills or give big discounts."],
};
const CATALOG = {
  cafe: {
    name: "Cafe / restaurant",
    blurb: "Tables, kitchen orders and a QR menu for dine-in places.",
    // Café plan (Dec 2026 brochure): KOT/kitchen screen and QR ordering are part of the base package.
    features: ["billing", "reports", "kitchen", "qr_menu", "tables", "parcel", "tokens", "order_link", "stock", "credit", "members", "expenses", "staff"]
      .map((k) => (k === "kitchen" || k === "qr_menu" ? [F[k][0], F[k][1], true, F[k][3]] : F[k])),
  },
  takeaway: {
    name: "Takeaway counter",
    blurb: "Quick counter billing for juice shops, shawarma, snacks.",
    features: ["billing", "reports", "parcel", "tokens", "kitchen", "qr_menu", "online_orders", "order_link", "stock", "credit", "expenses", "staff"].map((k) => F[k]),
  },
  retail: {
    name: "Retail shop",
    blurb: "Products, stock and customer credit for shops.",
    features: ["billing", "reports", "stock", "barcode", "credit", "order_link", "members", "expenses", "staff"].map((k) => F[k]),
  },
  service: {
    name: "Service business",
    blurb: "Gyms, salons, tuition centres and similar.",
    features: [["billing", "Fast billing (cash, UPI, card)", true, "Bill services and products, take UPI or cash."], ["reports", "Daily collection reports", true, "Today, 7 and 30 day collections and top services."],
      ...["members", "fees", "appointments", "credit", "order_link", "expenses", "staff"].map((k) => F[k])],
  },
};
const PLAN_YEARS = [1, 2, 3];

// ---------------------------------------------------------------- prices
// Rupees per year. The base covers the "included" features of each business type.
// One Node can change any of these from the admin Pricing tab (stored in the prices table).
const DEFAULT_PRICES = {
  // Café: ₹2,500 list, ₹2,250 with the launch offer (10% off); includes KOT + QR ordering.
  "base:cafe": 2250, "base:takeaway": 700, "base:retail": 800, "base:service": 800,
  "feature:tables": 150, "feature:parcel": 100, "feature:kitchen": 200, "feature:qr_menu": 300,
  "feature:staff": 150, "feature:online_orders": 100, "feature:tokens": 100,
  "feature:stock": 200, "feature:barcode": 150, "feature:credit": 150, "feature:order_link": 200,
  "feature:members": 100, "feature:fees": 200, "feature:appointments": 250, "feature:expenses": 100,
  "discount:2": 5, "discount:3": 10, // percent off the yearly total for longer licences
};
async function loadPrices(env) {
  const { results } = await env.DB.prepare("SELECT key, amount FROM prices").all();
  const p = { ...DEFAULT_PRICES };
  for (const r of results) p[r.key] = r.amount;
  return p;
}
// The price for a business type, a set of features and a number of years.
// Always worked out on the server, so the browser can't change what gets billed.
function quote(type, features, years, prices) {
  const cat = CATALOG[type];
  const lines = [{ id: "base", label: `${cat.name} base package (` + cat.features.filter((f) => f[2]).map((f) => f[1].split(" (")[0]).join(", ") + ")", per_year: prices["base:" + type] || 0 }];
  for (const [id, label, core] of cat.features) {
    if (!core && features.includes(id)) lines.push({ id, label, per_year: prices["feature:" + id] || 0 });
  }
  const perYear = lines.reduce((a, l) => a + l.per_year, 0);
  const pct = years > 1 ? prices["discount:" + years] || 0 : 0;
  const gross = perYear * years;
  const discount = Math.round(gross * pct / 100);
  return { lines, per_year: perYear, years, gross, discount_pct: pct, discount, total: gross - discount };
}

// ---------------------------------------------------------------- helpers
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
const ok = (body) => json(200, body);
const err = (status, message, extra = {}) => json(status, { error: message, ...extra });

const nowIso = () => new Date().toISOString();
// "Today" for a shop in India (UTC+5:30), as YYYY-MM-DD.
const indiaDay = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const addDays = (ymd, n) => { const t = new Date(ymd + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const addYears = (ymd, n) => { const t = new Date(ymd + "T00:00:00Z"); t.setUTCFullYear(t.getUTCFullYear() + n); return addDays(t.toISOString().slice(0, 10), -1); };
const isYmd = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const str = (v, max = 120) => (v == null ? "" : String(v)).trim().slice(0, max);
const money = (v) => Math.round(Number(v || 0) * 100) / 100;

function bytesToHex(buf) { return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
async function sha256(text) { return bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))); }
function randomToken(bytes = 24) { const a = new Uint8Array(bytes); crypto.getRandomValues(a); return bytesToHex(a); }

// Licence keys look like ONE-7KQ2-MX9D-P4TW. No 0/O/1/I to avoid misreading.
const KEY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function newLicenceKey() {
  const a = new Uint8Array(12); crypto.getRandomValues(a);
  const c = [...a].map((b) => KEY_ALPHABET[b % KEY_ALPHABET.length]).join("");
  return `ONE-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`;
}
const normaliseKey = (k) => str(k, 40).toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^ONE/, "");
const keyHash = (k) => sha256("onenode-key:" + normaliseKey(k));

async function hashPassword(password, saltHex) {
  const salt = saltHex || randomToken(16);
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 100000 }, base, 256);
  return { hash: bytesToHex(bits), salt };
}
function safeEqual(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

async function body(request) { try { return await request.json(); } catch { return {}; } }
const clientIp = (request) => request.headers.get("cf-connecting-ip") || "local";

// Slow down guessing of licence keys and passwords: max 10 failures per 15 minutes per IP.
async function tooManyAttempts(env, ip, kind) {
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM attempts WHERE ip=? AND kind=? AND at>?").bind(ip, kind, since).first();
  return (r?.n || 0) >= 10;
}
const recordFailure = (env, ip, kind) => env.DB.prepare("INSERT INTO attempts (ip, kind, at) VALUES (?,?,?)").bind(ip, kind, nowIso()).run();

// ---------------------------------------------------------------- sessions
async function newSession(env, tenantId, userId, role, days = 30) {
  const token = randomToken();
  const exp = new Date(Date.now() + days * 86400000).toISOString();
  await env.DB.prepare("INSERT INTO sessions (token, tenant_id, user_id, role, created_at, expires_at) VALUES (?,?,?,?,?,?)")
    .bind(token, tenantId, userId, role, nowIso(), exp).run();
  return token;
}
async function readSession(env, request) {
  const h = request.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token) return null;
  const s = await env.DB.prepare("SELECT * FROM sessions WHERE token=?").bind(token).first();
  if (!s || s.expires_at < nowIso()) return null;
  return s;
}

// ---------------------------------------------------------------- licences
function licenceState(t, today = indiaDay()) {
  const daysLeft = Math.round((new Date(t.licence_end + "T00:00:00Z") - new Date(today + "T00:00:00Z")) / 86400000);
  let state = "active";
  if (t.archived_at) state = "archived";
  else if (t.status === "paused") state = "paused";
  else if (today < t.licence_start) state = "not_started";
  else if (today > t.licence_end) state = "expired";
  return { state, days_left: Math.max(0, daysLeft + 1), start: t.licence_start, end: t.licence_end };
}
// The locked profile the app shows. Nothing here can be changed by the shop.
function publicProfile(t) {
  const cat = CATALOG[t.business_type] || {};
  return {
    shop_code: t.id, shop_name: t.shop_name, owner_name: t.owner_name, phone: t.phone, address: t.address,
    business_type: t.business_type, business_name: cat.name || t.business_type,
    features: JSON.parse(t.features || "[]"), key_last4: t.key_last4, licence: licenceState(t),
    feature_names: Object.fromEntries((cat.features || []).map((f) => [f[0], f[1]])),
    fee: t.fee, fee_detail: t.fee_detail ? JSON.parse(t.fee_detail) : null,
  };
}

// ---------------------------------------------------------------- public API
async function publicApi(path, request, env) {
  if (path === "/api/public/catalog" && request.method === "GET") {
    return ok({ types: CATALOG, plan_years: PLAN_YEARS, prices: await loadPrices(env) });
  }
  if (path === "/api/public/request" && request.method === "POST") {
    const b = await body(request);
    const type = str(b.business_type, 20);
    if (!CATALOG[type]) return err(400, "Pick the type of business");
    const allowed = CATALOG[type].features.map((f) => f[0]);
    const core = CATALOG[type].features.filter((f) => f[2]).map((f) => f[0]);
    const picked = Array.isArray(b.features) ? b.features.filter((f) => allowed.includes(f)) : [];
    const features = [...new Set([...core, ...picked])];
    const years = PLAN_YEARS.includes(Number(b.plan_years)) ? Number(b.plan_years) : 1;
    const owner = str(b.owner_name, 80), shop = str(b.shop_name, 80), phone = str(b.phone, 20).replace(/[^\d+ ]/g, "");
    if (!owner) return err(400, "Enter your name");
    if (!shop) return err(400, "Enter your shop name");
    if (phone.replace(/\D/g, "").length < 10) return err(400, "Enter a 10-digit phone number");
    const ip = clientIp(request);
    if (await tooManyAttempts(env, ip, "request")) return err(429, "Too many requests from this network. Try again in 15 minutes.");
    await recordFailure(env, ip, "request"); // counts requests too, so the form can't be spammed
    const q = quote(type, features, years, await loadPrices(env));
    const r = await env.DB.prepare(
      "INSERT INTO requests (created_at, business_type, features, plan_years, owner_name, shop_name, phone, email, address, notes, quote_total, quote_detail) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(nowIso(), type, JSON.stringify(features), years, owner, shop, phone, str(b.email, 120), str(b.address, 200), str(b.notes, 400), q.total, JSON.stringify(q)).run();
    return ok({ request_id: r.meta.last_row_id, features, plan_years: years, quote: q });
  }
  return err(404, "Not found");
}


// ---------------------------------------------------------------- stage 2 helpers
// Shared by counter bills, table orders and QR orders.
const has = (t, f) => JSON.parse(t.features || "[]").includes(f);
const getSetting = async (env, T, k) => (await env.DB.prepare("SELECT value FROM settings WHERE tenant_id=? AND key=?").bind(T, k).first())?.value;

// Turn what the screen sent into lines priced from THIS shop's menu (never trust prices from the client).
async function priceLines(env, T, lines) {
  lines = Array.isArray(lines) ? lines.slice(0, 100) : [];
  if (!lines.length) return { error: "Add at least one item" };
  const ids = [...new Set(lines.map((l) => Number(l.item_id)).filter(Boolean))];
  if (!ids.length) return { error: "Add at least one item" };
  const { results: rows } = await env.DB.prepare(`SELECT id, name, price FROM items WHERE tenant_id=? AND active=1 AND id IN (${ids.map(() => "?").join(",")})`).bind(T, ...ids).all();
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  const clean = [];
  for (const l of lines) {
    const it = byId[Number(l.item_id)];
    if (!it) return { error: "An item in this order is no longer on the menu. Refresh and try again." };
    clean.push({ item_id: it.id, name: it.name, price: it.price, qty: Math.min(99, Math.max(1, parseInt(l.qty) || 1)), note: str(l.note, 60) || null });
  }
  return { lines: clean };
}

// Give the next per-shop bill number. Two devices may bill at once; the number is UNIQUE,
// so if another bill took it we try the next one.
async function insertBill(env, T, fields) {
  const cols = ["tenant_id", "number", ...Object.keys(fields)];
  for (let attempt = 0; attempt < 5; attempt++) {
    const n = (await env.DB.prepare("SELECT COALESCE(MAX(number),0)+1 AS n FROM bills WHERE tenant_id=?").bind(T).first()).n;
    try {
      const r = await env.DB.prepare(`INSERT INTO bills (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).bind(T, n, ...Object.values(fields)).run();
      return { id: r.meta.last_row_id, number: n };
    } catch (e) {
      if (attempt === 4 || !String(e).includes("UNIQUE")) throw e;
    }
  }
}
const lineStmt = (env, T, billId, l, kot) => env.DB.prepare("INSERT INTO bill_lines (tenant_id, bill_id, item_id, name, qty, price, kot, sent_at, note) VALUES (?,?,?,?,?,?,?,?,?)")
  .bind(T, billId, l.item_id, l.name, l.qty, l.price, kot, kot === "none" ? null : nowIso(), l.note || null);

// Work out the money on a bill from its lines.
async function totals(env, T, t, billId, orderType, discount) {
  const { results: lines } = await env.DB.prepare("SELECT id, item_id, name, qty, price, kot, note FROM bill_lines WHERE tenant_id=? AND bill_id=? ORDER BY id").bind(T, billId).all();
  const subtotal = money(lines.reduce((a, l) => a + l.price * l.qty, 0));
  const extra = has(t, "parcel") && orderType === "takeaway" ? money(Number(await getSetting(env, T, "parcel_charge") || 0)) : 0;
  discount = Math.min(Math.max(0, money(discount)), subtotal);
  return { lines, subtotal, extra, discount, total: Math.round(subtotal + extra - discount) };
}

async function ownerOk(env, T, password) {
  const owner = await env.DB.prepare("SELECT * FROM users WHERE tenant_id=? AND role='owner' AND active=1").bind(T).first();
  return !!owner && safeEqual((await hashPassword(String(password || ""), owner.salt)).hash, owner.pass_hash);
}

async function billWithLines(env, T, id) {
  const b = await env.DB.prepare("SELECT b.*, tb.label AS table_name FROM bills b LEFT JOIN tables tb ON tb.id=b.table_id AND tb.tenant_id=b.tenant_id WHERE b.tenant_id=? AND b.id=?").bind(T, id).first();
  if (!b) return null;
  const { results } = await env.DB.prepare("SELECT id, item_id, name, qty, price, kot, note FROM bill_lines WHERE tenant_id=? AND bill_id=? ORDER BY id").bind(T, id).all();
  const { results: pays } = await env.DB.prepare("SELECT mode, amount, at, note FROM payments WHERE tenant_id=? AND bill_id=? ORDER BY id").bind(T, id).all();
  return { ...b, lines: results, payments: pays };
}

// Add items to a table's running bill, opening one if the table is free.
async function addToTable(env, T, t, s, tableId, lines) {
  const table = await env.DB.prepare("SELECT * FROM tables WHERE tenant_id=? AND id=? AND active=1").bind(T, tableId).first();
  if (!table) return { error: "That table doesn't exist" };
  let bill = await env.DB.prepare("SELECT id, number FROM bills WHERE tenant_id=? AND table_id=? AND status='open'").bind(T, tableId).first();
  if (!bill) {
    bill = await insertBill(env, T, { day: indiaDay(), created_at: nowIso(), order_type: "dine_in", table_label: table.label, table_id: tableId,
      subtotal: 0, extra: 0, discount: 0, total: 0, pay_mode: "cash", status: "open", user_id: s.user_id });
  }
  const kot = has(t, "kitchen") ? "sent" : "none";
  await env.DB.batch(lines.map((l) => lineStmt(env, T, bill.id, l, kot)));
  const tt = await totals(env, T, t, bill.id, "dine_in", 0);
  await env.DB.prepare("UPDATE bills SET subtotal=?, total=? WHERE id=? AND tenant_id=?").bind(tt.subtotal, tt.subtotal, bill.id, T).run();
  return { bill: await billWithLines(env, T, bill.id), kot_lines: lines, table };
}

// Money for one day, counting edits: each bill's first payment goes to its pay mode,
// any later difference (collected or refunded) goes to the mode it was paid in.
async function daySummary(env, T, day) {
  const [bills, adj, items, types, open, closed, coll, exp] = await Promise.all([
    env.DB.prepare("SELECT status, pay_mode, total, refunded, id, channel FROM bills WHERE tenant_id=? AND day=? AND status IN ('paid','cancelled')").bind(T, day).all(),
    env.DB.prepare("SELECT p.bill_id, p.mode, p.amount FROM payments p JOIN bills b ON b.id=p.bill_id AND b.tenant_id=p.tenant_id WHERE p.tenant_id=? AND b.day=? AND b.status='paid'").bind(T, day).all(),
    env.DB.prepare("SELECT l.name, SUM(l.qty) AS qty, SUM(l.qty*l.price) AS amount FROM bill_lines l JOIN bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id WHERE l.tenant_id=? AND b.day=? AND b.status='paid' GROUP BY l.name ORDER BY amount DESC").bind(T, day).all(),
    env.DB.prepare("SELECT order_type, COUNT(*) AS bills, SUM(total) AS amount FROM bills WHERE tenant_id=? AND day=? AND status='paid' GROUP BY order_type").bind(T, day).all(),
    env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS amount FROM bills WHERE tenant_id=? AND status='open'").bind(T).first(),
    env.DB.prepare("SELECT closed_at, summary, u.name AS closed_by FROM day_closes d LEFT JOIN users u ON u.id=d.user_id AND u.tenant_id=d.tenant_id WHERE d.tenant_id=? AND d.day=?").bind(T, day).first(),
    env.DB.prepare("SELECT COALESCE(mode,'cash') AS mode, -SUM(amount) AS amount FROM credit_entries WHERE tenant_id=? AND day=? AND amount<0 AND bill_id IS NULL GROUP BY mode").bind(T, day).all(),
    env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS total, COALESCE(SUM(CASE WHEN mode='cash' THEN amount END),0) AS cash FROM expenses WHERE tenant_id=? AND day=? AND deleted=0").bind(T, day).first(),
  ]);
  const modes = { cash: 0, upi: 0, card: 0, credit: 0, online: 0 };
  const channels = {};
  const adjBy = {};
  for (const a of adj.results) { adjBy[a.bill_id] = (adjBy[a.bill_id] || 0) + a.amount; modes[a.mode] = money((modes[a.mode] || 0) + a.amount); }
  let paid = 0, sales = 0, cancelled = 0, cancelledAmt = 0;
  for (const b of bills.results) {
    if (b.status === "cancelled") { cancelled++; cancelledAmt += b.total; continue; }
    paid++; sales += b.total;
    const ch = (channels[b.channel || "shop"] ||= { bills: 0, amount: 0 }); ch.bills++; ch.amount = money(ch.amount + b.total);
    modes[b.pay_mode] = money((modes[b.pay_mode] || 0) + b.total - (adjBy[b.id] || 0));
  }
  const collected = { cash: 0, upi: 0, card: 0 };
  for (const c of coll.results) collected[c.mode] = money((collected[c.mode] || 0) + c.amount);
  return { day, bills: paid, sales: money(sales), cash: modes.cash, upi: modes.upi, card: modes.card,
    credit_given: modes.credit, online: modes.online, channels, credit_collected: collected,
    expenses: money(exp.total), expenses_cash: money(exp.cash),
    cash_in_hand: money(modes.cash + collected.cash - exp.cash),
    cancelled, cancelled_amount: money(cancelledAmt), items: items.results, order_types: types.results,
    open_bills: open.n, open_amount: open.amount,
    closed: closed ? { at: closed.closed_at, by: closed.closed_by } : null };
}

// ---------------------------------------------------------------- stage 2 app routes
async function stage2Api(path, request, env, { T, t, s, isOwner }) {
  const M = request.method;
  let m;

  // ---- tables
  if (path === "/api/app/tables" && M === "GET") {
    const { results: tables } = await env.DB.prepare("SELECT id, label, area, sort, qr_token FROM tables WHERE tenant_id=? AND active=1 ORDER BY area, sort, id").bind(T).all();
    const { results: open } = await env.DB.prepare("SELECT b.id, b.number, b.table_id, b.created_at, b.total, (SELECT SUM(qty) FROM bill_lines l WHERE l.bill_id=b.id AND l.tenant_id=b.tenant_id) AS qty FROM bills b WHERE b.tenant_id=? AND b.status='open'").bind(T).all();
    const { results: pend } = await env.DB.prepare("SELECT table_id, COUNT(*) AS n FROM qr_orders WHERE tenant_id=? AND status='pending' GROUP BY table_id").bind(T).all();
    const ob = Object.fromEntries(open.map((b) => [b.table_id, b]));
    const pq = Object.fromEntries(pend.map((p) => [p.table_id, p.n]));
    return ok({ tables: tables.map((x) => ({ ...x, qr_token: isOwner ? x.qr_token : undefined, open: ob[x.id] || null, qr_pending: pq[x.id] || 0 })) });
  }
  if (path === "/api/app/tables" && M === "POST") {
    if (!isOwner) return err(403, "Only the owner can change tables");
    if (!has(t, "tables")) return err(403, "Tables aren't part of your licence");
    const b = await body(request);
    // Quick setup: {count: 10} makes Table 1..10 (skips names that exist).
    if (b.count) {
      const n = Math.min(60, Math.max(1, parseInt(b.count) || 0));
      const { results } = await env.DB.prepare("SELECT label FROM tables WHERE tenant_id=? AND active=1").bind(T).all();
      const have = new Set(results.map((r) => r.label.toLowerCase()));
      const stmts = [];
      for (let i = 1; i <= n; i++) if (!have.has(("Table " + i).toLowerCase()))
        stmts.push(env.DB.prepare("INSERT INTO tables (tenant_id, label, area, sort, qr_token) VALUES (?,?,?,?,?)").bind(T, "Table " + i, str(b.area, 30), i, randomToken(9)));
      if (stmts.length) await env.DB.batch(stmts);
      return ok({ added: stmts.length });
    }
    const label = str(b.label, 20);
    if (!label) return err(400, "Enter the table name");
    if (b.id) {
      const r = await env.DB.prepare("UPDATE tables SET label=?, area=?, sort=? WHERE id=? AND tenant_id=? AND active=1").bind(label, str(b.area, 30), parseInt(b.sort) || 0, Number(b.id), T).run();
      if (!r.meta.changes) return err(404, "Table not found");
      await env.DB.prepare("UPDATE bills SET table_label=? WHERE tenant_id=? AND table_id=? AND status='open'").bind(label, T, Number(b.id)).run();
      return ok({ id: Number(b.id) });
    }
    const r = await env.DB.prepare("INSERT INTO tables (tenant_id, label, area, sort, qr_token) VALUES (?,?,?,?,?)").bind(T, label, str(b.area, 30), parseInt(b.sort) || 0, randomToken(9)).run();
    return ok({ id: r.meta.last_row_id });
  }
  if ((m = path.match(/^\/api\/app\/tables\/(\d+)\/delete$/)) && M === "POST") {
    if (!isOwner) return err(403, "Only the owner can change tables");
    const busy = await env.DB.prepare("SELECT id FROM bills WHERE tenant_id=? AND table_id=? AND status='open'").bind(T, Number(m[1])).first();
    if (busy) return err(400, "This table has a running bill. Settle or move it first.");
    await env.DB.prepare("UPDATE tables SET active=0 WHERE id=? AND tenant_id=?").bind(Number(m[1]), T).run();
    return ok({ ok: true });
  }
  if ((m = path.match(/^\/api\/app\/tables\/(\d+)\/new-qr$/)) && M === "POST") {
    if (!isOwner) return err(403, "Only the owner can do this");
    await env.DB.prepare("UPDATE tables SET qr_token=? WHERE id=? AND tenant_id=?").bind(randomToken(9), Number(m[1]), T).run();
    return ok({ ok: true });
  }
  // Add items to a table (opens its bill if needed). With the kitchen feature these go straight to the kitchen.
  if ((m = path.match(/^\/api\/app\/tables\/(\d+)\/add$/)) && M === "POST") {
    if (!has(t, "tables")) return err(403, "Tables aren't part of your licence");
    const b = await body(request);
    const p = await priceLines(env, T, b.lines);
    if (p.error) return err(400, p.error);
    const r = await addToTable(env, T, t, s, Number(m[1]), p.lines);
    if (r.error) return err(400, r.error);
    return ok(r);
  }

  // ---- one bill
  if ((m = path.match(/^\/api\/app\/bills\/(\d+)$/)) && M === "GET") {
    const b = await billWithLines(env, T, Number(m[1]));
    return b ? ok({ bill: b }) : err(404, "Bill not found");
  }
  // Take a line off a running bill. Once the kitchen has it, a cashier needs the owner password.
  if ((m = path.match(/^\/api\/app\/bills\/(\d+)\/lines\/(\d+)\/remove$/)) && M === "POST") {
    const b = await body(request);
    const bill = await env.DB.prepare("SELECT * FROM bills WHERE tenant_id=? AND id=? AND status='open'").bind(T, Number(m[1])).first();
    if (!bill) return err(400, "Only running bills can be changed this way");
    const line = await env.DB.prepare("SELECT * FROM bill_lines WHERE tenant_id=? AND bill_id=? AND id=?").bind(T, bill.id, Number(m[2])).first();
    if (!line) return err(404, "Item not found on this bill");
    if (!isOwner && line.kot !== "none" && !(await ownerOk(env, T, b.owner_password))) return err(403, "The kitchen already has this. Owner password needed.");
    const q = Math.max(0, Math.min(line.qty, parseInt(b.qty) || line.qty));
    if (q >= line.qty) await env.DB.prepare("DELETE FROM bill_lines WHERE id=? AND tenant_id=?").bind(line.id, T).run();
    else await env.DB.prepare("UPDATE bill_lines SET qty=qty-? WHERE id=? AND tenant_id=?").bind(q, line.id, T).run();
    const tt = await totals(env, T, t, bill.id, bill.order_type, 0);
    await env.DB.prepare("UPDATE bills SET subtotal=?, total=? WHERE id=? AND tenant_id=?").bind(tt.subtotal, tt.subtotal, bill.id, T).run();
    return ok({ bill: await billWithLines(env, T, bill.id) });
  }
  if ((m = path.match(/^\/api\/app\/bills\/(\d+)\/move$/)) && M === "POST") {
    const b = await body(request);
    const to = await env.DB.prepare("SELECT * FROM tables WHERE tenant_id=? AND id=? AND active=1").bind(T, Number(b.table_id)).first();
    if (!to) return err(400, "Pick a table");
    if (await env.DB.prepare("SELECT id FROM bills WHERE tenant_id=? AND table_id=? AND status='open'").bind(T, to.id).first()) return err(400, to.label + " already has a running bill");
    const r = await env.DB.prepare("UPDATE bills SET table_id=?, table_label=? WHERE id=? AND tenant_id=? AND status='open'").bind(to.id, to.label, Number(m[1]), T).run();
    if (!r.meta.changes) return err(400, "Only running bills can be moved");
    return ok({ ok: true });
  }
  // Settle a running bill.
  if ((m = path.match(/^\/api\/app\/bills\/(\d+)\/pay$/)) && M === "POST") {
    const b = await body(request);
    const bill = await env.DB.prepare("SELECT * FROM bills WHERE tenant_id=? AND id=? AND status='open'").bind(T, Number(m[1])).first();
    if (!bill) return err(400, "This bill is already settled or cancelled");
    const tt = await totals(env, T, t, bill.id, bill.order_type, b.discount);
    if (!tt.lines.length) return err(400, "This bill has no items. Cancel it instead.");
    if (!isOwner && tt.discount > tt.subtotal * 0.1) return err(403, "Discounts over 10% need the owner");
    const pay = ["cash", "upi", "card"].includes(b.pay_mode) ? b.pay_mode : "cash";
    // A bill opened before midnight counts on the day it is paid.
    const r = await env.DB.prepare("UPDATE bills SET status='paid', paid_at=?, day=?, subtotal=?, extra=?, discount=?, total=?, pay_mode=? WHERE id=? AND tenant_id=? AND status='open'")
      .bind(nowIso(), indiaDay(), tt.subtotal, tt.extra, tt.discount, tt.total, pay, bill.id, T).run();
    if (!r.meta.changes) return err(409, "Someone else just settled this bill");
    return ok({ bill: await billWithLines(env, T, bill.id) });
  }
  // Change a paid bill (owner password). The difference is recorded as collected or refunded.
  if ((m = path.match(/^\/api\/app\/bills\/(\d+)\/edit$/)) && M === "POST") {
    const b = await body(request);
    if (!(await ownerOk(env, T, b.owner_password))) return err(403, "Wrong owner password");
    const bill = await billWithLines(env, T, Number(m[1]));
    if (!bill || bill.status !== "paid") return err(400, "Only paid bills can be edited");
    if (bill.day !== indiaDay()) return err(400, "Only today's bills can be edited. Past days are closed.");
    if (bill.lines.some((l) => !l.item_id)) return err(400, "Fee bills can't be edited. Cancel it and collect again.");
    const p = await priceLines(env, T, b.lines);
    if (p.error) return err(400, p.error);
    // Keep the price the customer was charged for items already on the bill.
    const oldPrice = Object.fromEntries(bill.lines.map((l) => [l.item_id, l.price]));
    for (const l of p.lines) if (oldPrice[l.item_id] != null) l.price = oldPrice[l.item_id];
    const subtotal = money(p.lines.reduce((a, l) => a + l.price * l.qty, 0));
    const discount = Math.min(Math.max(0, money(b.discount ?? bill.discount)), subtotal);
    const total = Math.round(subtotal + bill.extra - discount);
    const diff = total - bill.total;
    const mode = bill.pay_mode === "credit" || bill.pay_mode === "online" ? bill.pay_mode : ["cash", "upi", "card"].includes(b.diff_mode) ? b.diff_mode : bill.pay_mode;
    const kot = bill.lines.some((l) => l.kot !== "none") ? "ready" : "none";
    const stmts = [
      env.DB.prepare("INSERT INTO bill_edits (tenant_id, bill_id, at, user_id, reason, old_total, new_total, old_lines) VALUES (?,?,?,?,?,?,?,?)")
        .bind(T, bill.id, nowIso(), s.user_id, str(b.reason, 80) || null, bill.total, total, JSON.stringify(bill.lines)),
      env.DB.prepare("DELETE FROM bill_lines WHERE tenant_id=? AND bill_id=?").bind(T, bill.id),
      ...p.lines.map((l) => lineStmt(env, T, bill.id, l, kot)),
      env.DB.prepare("UPDATE bills SET subtotal=?, discount=?, total=?, edits=edits+1, refunded=refunded+? WHERE id=? AND tenant_id=?").bind(subtotal, discount, total, diff < 0 ? -diff : 0, bill.id, T),
    ];
    const was = {}; for (const l of bill.lines) was[l.item_id] = (was[l.item_id] || 0) + l.qty;
    const now = {}; for (const l of p.lines) now[l.item_id] = (now[l.item_id] || 0) + l.qty;
    const delta = [...new Set([...Object.keys(was), ...Object.keys(now)])].map((id) => ({ item_id: Number(id), qty: (now[id] || 0) - (was[id] || 0) })).filter((x) => x.qty);
    stmts.push(...await stockStmts(env, T, t, delta, "edit", bill.id, s.user_id));
    if (diff !== 0 && bill.pay_mode === "credit" && bill.customer_id) {
      stmts.push(env.DB.prepare("INSERT INTO credit_entries (tenant_id, customer_id, at, day, amount, bill_id, note, user_id) VALUES (?,?,?,?,?,?,?,?)")
        .bind(T, bill.customer_id, nowIso(), indiaDay(), diff, bill.id, "Bill #" + bill.number + " edited", s.user_id));
    }
    if (diff !== 0) stmts.push(env.DB.prepare("INSERT INTO payments (tenant_id, bill_id, day, mode, amount, at, note) VALUES (?,?,?,?,?,?,?)")
      .bind(T, bill.id, indiaDay(), mode, diff, nowIso(), diff > 0 ? "Collected after edit" : "Refunded after edit"));
    await env.DB.batch(stmts);
    return ok({ bill: await billWithLines(env, T, bill.id), difference: diff, mode });
  }

  // ---- kitchen
  if (path === "/api/app/kitchen" && M === "GET") {
    if (!has(t, "kitchen")) return err(403, "The kitchen screen isn't part of your licence");
    const since = new Date(Date.now() - 12 * 3600000).toISOString();
    const { results } = await env.DB.prepare(
      "SELECT l.id, l.bill_id, l.name, l.qty, l.note, l.kot, l.sent_at, b.number, b.order_type, b.table_label FROM bill_lines l JOIN bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id " +
      "WHERE l.tenant_id=? AND l.kot='sent' AND l.sent_at>? AND b.status!='cancelled' ORDER BY l.sent_at, l.id").bind(T, since).all();
    // One ticket per bill per minute sent, like a paper KOT.
    const tickets = {};
    for (const l of results) {
      const k = l.bill_id + "|" + l.sent_at.slice(0, 16);
      (tickets[k] ||= { key: k, bill_id: l.bill_id, number: l.number, order_type: l.order_type, table_label: l.table_label, sent_at: l.sent_at, lines: [] }).lines.push({ id: l.id, name: l.name, qty: l.qty, note: l.note });
    }
    return ok({ tickets: Object.values(tickets) });
  }
  if (path === "/api/app/kitchen/ready" && M === "POST") {
    const b = await body(request);
    const ids = (Array.isArray(b.line_ids) ? b.line_ids : []).map(Number).filter(Boolean).slice(0, 100);
    if (!ids.length) return err(400, "Nothing to mark");
    await env.DB.prepare(`UPDATE bill_lines SET kot='ready' WHERE tenant_id=? AND kot='sent' AND id IN (${ids.map(() => "?").join(",")})`).bind(T, ...ids).run();
    return ok({ ok: true });
  }

  // ---- QR orders waiting for staff
  if (path === "/api/app/qr-orders" && M === "GET") {
    const { results } = await env.DB.prepare("SELECT q.id, q.table_id, tb.label AS table_label, q.created_at, q.lines, q.note, q.total, q.status FROM qr_orders q LEFT JOIN tables tb ON tb.id=q.table_id AND tb.tenant_id=q.tenant_id WHERE q.tenant_id=? AND (q.status='pending' OR q.created_at>?) ORDER BY q.status='pending' DESC, q.id DESC LIMIT 60")
      .bind(T, new Date(Date.now() - 3 * 3600000).toISOString()).all();
    return ok({ orders: results.map((o) => ({ ...o, lines: JSON.parse(o.lines) })) });
  }
  if ((m = path.match(/^\/api\/app\/qr-orders\/(\d+)\/(accept|reject)$/)) && M === "POST") {
    const o = await env.DB.prepare("SELECT * FROM qr_orders WHERE tenant_id=? AND id=? AND status='pending'").bind(T, Number(m[1])).first();
    if (!o) return err(400, "This order was already handled");
    if (m[2] === "reject") {
      await env.DB.prepare("UPDATE qr_orders SET status='rejected' WHERE id=? AND tenant_id=? AND status='pending'").bind(o.id, T).run();
      return ok({ ok: true });
    }
    // Claim it first so two phones can't both accept it.
    const claim = await env.DB.prepare("UPDATE qr_orders SET status='accepted' WHERE id=? AND tenant_id=? AND status='pending'").bind(o.id, T).run();
    if (!claim.meta.changes) return err(409, "Someone else just handled this order");
    const p = await priceLines(env, T, JSON.parse(o.lines));
    if (p.error) { await env.DB.prepare("UPDATE qr_orders SET status='pending' WHERE id=?").bind(o.id).run(); return err(400, p.error); }
    if (o.note) p.lines[0].note = str(o.note, 60);
    const r = await addToTable(env, T, t, s, o.table_id, p.lines);
    if (r.error) { await env.DB.prepare("UPDATE qr_orders SET status='pending' WHERE id=?").bind(o.id).run(); return err(400, r.error); }
    await env.DB.prepare("UPDATE qr_orders SET bill_id=? WHERE id=?").bind(r.bill.id, o.id).run();
    return ok(r);
  }

  // ---- closing the day
  m = path.match(/^\/api\/app\/day-report(\.csv)?$/);
  if (m && M === "GET") {
    const url = new URL(request.url);
    const day = isYmd(url.searchParams.get("day")) ? url.searchParams.get("day") : indiaDay();
    const sum = await daySummary(env, T, day);
    if (!m[1]) return ok({ report: sum });
    const { results: bills } = await env.DB.prepare("SELECT number, created_at, paid_at, order_type, table_label, subtotal, extra, discount, total, pay_mode, status, cancel_reason, edits FROM bills WHERE tenant_id=? AND day=? AND status!='open' ORDER BY number").bind(T, day).all();
    const esc = (v) => { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const rows = [["Bill", "Time", "Type", "Table", "Subtotal", "Parcel", "Discount", "Total", "Paid by", "Status", "Note", "Edits"]];
    for (const b of bills) rows.push([b.number, new Date(new Date(b.paid_at || b.created_at).getTime() + 330 * 60000).toISOString().slice(11, 16), b.order_type, b.table_label, b.subtotal, b.extra, b.discount, b.total, b.pay_mode, b.status, b.cancel_reason, b.edits]);
    rows.push([], ["Total sales", sum.sales], ["Cash", sum.cash], ["UPI", sum.upi], ["Card", sum.card], ["Paid bills", sum.bills], ["Cancelled", sum.cancelled, sum.cancelled_amount], ["Expenses", sum.expenses], ["Cash in drawer", sum.cash_in_hand], [], ["Item", "Qty", "Amount"]);
    for (const i of sum.items) rows.push([i.name, i.qty, i.amount]);
    return new Response("﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n"), { headers: {
      "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
      "content-disposition": `attachment; filename="${t.id}-${day}.csv"` } });
  }
  if (path === "/api/app/day-close" && M === "POST") {
    if (!isOwner) return err(403, "Only the owner can close the day");
    const b = await body(request);
    const day = indiaDay();
    const sum = await daySummary(env, T, day);
    if (sum.open_bills && !b.force) return err(409, `${sum.open_bills} table bill(s) are still running. Settle them first, or close anyway.`, { open_bills: sum.open_bills });
    await env.DB.prepare("INSERT INTO day_closes (tenant_id, day, closed_at, user_id, summary) VALUES (?,?,?,?,?) ON CONFLICT(tenant_id, day) DO UPDATE SET closed_at=excluded.closed_at, user_id=excluded.user_id, summary=excluded.summary")
      .bind(T, day, nowIso(), s.user_id, JSON.stringify(sum)).run();
    return ok({ report: await daySummary(env, T, day) });
  }
  return null;
}

// ---------------------------------------------------------------- public QR menu
// /api/qr/<shop>/<table token>  — no login; the random token stands in for the table.
async function qrApi(path, request, env) {
  const ip = clientIp(request);
  let m = path.match(/^\/api\/qr\/status\/([a-f0-9]{16,64})$/);
  if (m && request.method === "GET") {
    const o = await env.DB.prepare("SELECT q.status, q.total, q.created_at, q.lines, tb.label AS table_label FROM qr_orders q LEFT JOIN tables tb ON tb.id=q.table_id AND tb.tenant_id=q.tenant_id WHERE q.token=?").bind(m[1]).first();
    if (!o) return err(404, "Order not found");
    return ok({ order: { ...o, lines: JSON.parse(o.lines) } });
  }
  m = path.match(/^\/api\/qr\/([a-z0-9-]{2,30})\/([a-f0-9]{8,40})(\/order)?$/);
  if (!m) return err(404, "Not found");
  const t = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(m[1]).first();
  const table = t && await env.DB.prepare("SELECT * FROM tables WHERE tenant_id=? AND qr_token=? AND active=1").bind(t.id, m[2]).first();
  if (!t || t.archived_at || !table || !has(t, "qr_menu")) return err(404, "This QR code isn't active. Please ask the staff.");
  const open = licenceState(t).state === "active";
  if (!m[3] && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT id, name, category, price FROM items WHERE tenant_id=? AND active=1 ORDER BY category, sort, name").bind(t.id).all();
    return ok({ shop_name: t.shop_name, table: table.label, ordering: open, items: results });
  }
  if (m[3] && request.method === "POST") {
    if (!open) return err(403, "Ordering is closed right now. Please ask the staff.");
    if (await tooManyAttempts(env, ip, "qr")) return err(429, "Too many orders from this phone. Please ask the staff.");
    const b = await body(request);
    const p = await priceLines(env, t.id, b.lines);
    if (p.error) return err(400, p.error);
    if (p.lines.reduce((a, l) => a + l.qty, 0) > 50) return err(400, "That's a big order — please ask the staff.");
    await recordFailure(env, ip, "qr");
    const token = randomToken(12);
    const total = Math.round(p.lines.reduce((a, l) => a + l.price * l.qty, 0));
    await env.DB.prepare("INSERT INTO qr_orders (tenant_id, table_id, created_at, lines, note, total, token) VALUES (?,?,?,?,?,?,?)")
      .bind(t.id, table.id, nowIso(), JSON.stringify(p.lines.map(({ note, ...l }) => l)), str(b.note, 120) || null, total, token).run();
    return ok({ token, total });
  }
  return err(404, "Not found");
}


// ---------------------------------------------------------------- stage 3 helpers
// Stock goes down when items are sold. qty > 0 = out of the shop, qty < 0 = back in.
// Only items the shop tracks (stock not NULL) are touched.
async function stockStmts(env, T, t, lines, reason, billId, userId) {
  if (!has(t, "stock")) return [];
  const ids = [...new Set(lines.map((l) => Number(l.item_id)).filter(Boolean))];
  if (!ids.length) return [];
  const { results } = await env.DB.prepare(`SELECT id FROM items WHERE tenant_id=? AND stock IS NOT NULL AND id IN (${ids.map(() => "?").join(",")})`).bind(T, ...ids).all();
  const tracked = new Set(results.map((r) => r.id));
  const out = [];
  for (const l of lines) {
    if (!tracked.has(Number(l.item_id)) || !l.qty) continue;
    out.push(env.DB.prepare("UPDATE items SET stock=stock-? WHERE id=? AND tenant_id=?").bind(l.qty, l.item_id, T));
    out.push(env.DB.prepare("INSERT INTO stock_moves (tenant_id, item_id, at, change, reason, bill_id, user_id) VALUES (?,?,?,?,?,?,?)").bind(T, l.item_id, nowIso(), -l.qty, reason, billId, userId));
  }
  return out;
}
async function lowStock(env, T, t, ids) {
  if (!has(t, "stock") || !ids.length) return [];
  const { results } = await env.DB.prepare(`SELECT id, name, stock, unit FROM items WHERE tenant_id=? AND stock IS NOT NULL AND stock <= COALESCE(low_stock, 0) AND id IN (${ids.map(() => "?").join(",")})`).bind(T, ...ids).all();
  return results;
}

// One place that makes a paid bill: counter, takeaway, credit (udhaar), Swiggy/Zomato, order link, fees.
async function createPaidBill(env, T, t, s, isOwner, lines, b, opts = {}) {
  const orderType = ["dine_in", "takeaway", "counter"].includes(b.order_type) ? b.order_type : "counter";
  const subtotal = money(lines.reduce((a, l) => a + l.price * l.qty, 0));
  const channel = has(t, "online_orders") && ["swiggy", "zomato"].includes(b.channel) ? b.channel : opts.channel || "shop";
  const parcel = has(t, "parcel") && orderType === "takeaway" && channel === "shop" ? money(Number(await getSetting(env, T, "parcel_charge") || 0)) : 0;
  const discount = Math.min(Math.max(0, money(b.discount)), subtotal);
  if (!isOwner && discount > subtotal * 0.1) return { status: 403, error: "Discounts over 10% need the owner" };
  const total = Math.round(subtotal + parcel - discount);
  let pay = ["cash", "upi", "card"].includes(b.pay_mode) ? b.pay_mode : "cash";
  if (channel === "swiggy" || channel === "zomato") pay = "online"; // the platform pays the shop
  let customer = null;
  if (b.customer_id) {
    customer = await env.DB.prepare("SELECT * FROM customers WHERE tenant_id=? AND id=? AND active=1").bind(T, Number(b.customer_id)).first();
    if (!customer) return { error: "That customer isn't in your list" };
  }
  if (b.pay_mode === "credit") {
    if (!has(t, "credit")) return { status: 403, error: "Credit (udhaar) isn't part of your licence" };
    if (!customer) return { error: "Pick the customer to put this on credit" };
    pay = "credit";
  }
  const day = indiaDay();
  let token = null;
  if (has(t, "tokens")) token = (await env.DB.prepare("SELECT COALESCE(MAX(token_no),0)+1 AS n FROM bills WHERE tenant_id=? AND day=?").bind(T, day).first()).n;
  const table = has(t, "tables") && orderType === "dine_in" ? str(b.table_label, 20) || null : null;
  const ins = await insertBill(env, T, { day, created_at: nowIso(), paid_at: nowIso(), order_type: orderType, table_label: table,
    subtotal, extra: parcel, discount, total, pay_mode: pay, status: "paid", user_id: s.user_id,
    customer_id: customer ? customer.id : null, token_no: token, channel, member_id: opts.member_id || null });
  const kot = has(t, "kitchen") && !opts.no_kitchen ? "sent" : "none";
  const stmts = lines.map((l) => lineStmt(env, T, ins.id, l, kot));
  stmts.push(...await stockStmts(env, T, t, lines, "sale", ins.id, s.user_id));
  if (pay === "credit") stmts.push(env.DB.prepare("INSERT INTO credit_entries (tenant_id, customer_id, at, day, amount, bill_id, note, user_id) VALUES (?,?,?,?,?,?,?,?)")
    .bind(T, customer.id, nowIso(), day, total, ins.id, "Bill #" + ins.number, s.user_id));
  await env.DB.batch(stmts);
  const bill = await billWithLines(env, T, ins.id);
  if (customer) bill.customer_name = customer.name;
  return { bill, low_stock: await lowStock(env, T, t, lines.map((l) => l.item_id).filter(Boolean)) };
}

const addMonths = (ymd, n) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
};
const webOrdersOn = (t) => has(t, "order_link") || (has(t, "qr_menu") && !has(t, "tables"));
async function customerBalance(env, T, id) {
  return money((await env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS b FROM credit_entries WHERE tenant_id=? AND customer_id=?").bind(T, id).first()).b);
}

// ---------------------------------------------------------------- stage 3 app routes
async function stage3Api(path, request, env, { T, t, s, isOwner }) {
  const M = request.method;
  const url = new URL(request.url);
  let m;

  // ---- stock
  if (path === "/api/app/stock" && M === "GET") {
    if (!has(t, "stock")) return err(403, "Stock tracking isn't part of your licence");
    const [items, moves] = await Promise.all([
      env.DB.prepare("SELECT id, name, category, price, stock, low_stock, unit, barcode FROM items WHERE tenant_id=? AND active=1 ORDER BY (stock IS NULL), (stock <= COALESCE(low_stock,0)) DESC, category, name").bind(T).all(),
      env.DB.prepare("SELECT m.at, m.change, m.reason, m.note, i.name, u.name AS by_name FROM stock_moves m JOIN items i ON i.id=m.item_id AND i.tenant_id=m.tenant_id LEFT JOIN users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id WHERE m.tenant_id=? AND m.reason IN ('restock','adjust') ORDER BY m.id DESC LIMIT 40").bind(T).all(),
    ]);
    const tracked = items.results.filter((i) => i.stock != null);
    return ok({ items: items.results, recent: moves.results,
      low: tracked.filter((i) => i.stock <= (i.low_stock ?? 0)).length,
      value: money(tracked.reduce((a, i) => a + Math.max(0, i.stock) * i.price, 0)) });
  }
  if ((m = path.match(/^\/api\/app\/items\/(\d+)\/stock$/)) && M === "POST") {
    if (!has(t, "stock")) return err(403, "Stock tracking isn't part of your licence");
    const b = await body(request);
    const it = await env.DB.prepare("SELECT * FROM items WHERE tenant_id=? AND id=? AND active=1").bind(T, Number(m[1])).first();
    if (!it) return err(404, "Item not found");
    // restock: add what came in. count: set to what is on the shelf now (owner only).
    let change;
    if (b.mode === "count") {
      if (!isOwner) return err(403, "Only the owner can correct the stock count");
      const n = Number(b.count);
      if (!(n >= 0)) return err(400, "Enter how many are on the shelf");
      change = n - (it.stock ?? 0);
    } else {
      change = Number(b.qty);
      if (!(change > 0)) return err(400, "Enter how many came in");
    }
    await env.DB.batch([
      env.DB.prepare("UPDATE items SET stock=COALESCE(stock,0)+? WHERE id=? AND tenant_id=?").bind(change, it.id, T),
      env.DB.prepare("INSERT INTO stock_moves (tenant_id, item_id, at, change, reason, user_id, note) VALUES (?,?,?,?,?,?,?)").bind(T, it.id, nowIso(), change, b.mode === "count" ? "adjust" : "restock", s.user_id, str(b.note, 80) || null),
    ]);
    return ok({ stock: money((it.stock ?? 0) + change) });
  }

  // ---- customers and the credit (udhaar) book
  if (path === "/api/app/customers" && M === "GET") {
    if (!has(t, "credit")) return err(403, "The credit book isn't part of your licence");
    const q = str(url.searchParams.get("q"), 40).toLowerCase();
    const { results } = await env.DB.prepare(
      "SELECT c.id, c.name, c.phone, c.note, COALESCE(SUM(e.amount),0) AS balance, MAX(e.at) AS last_at FROM customers c LEFT JOIN credit_entries e ON e.customer_id=c.id AND e.tenant_id=c.tenant_id " +
      "WHERE c.tenant_id=? AND c.active=1 AND (?='' OR lower(c.name) LIKE ? OR c.phone LIKE ?) GROUP BY c.id ORDER BY balance DESC, c.name LIMIT 300").bind(T, q, "%" + q + "%", "%" + q + "%").all();
    return ok({ customers: results.map((c) => ({ ...c, balance: money(c.balance) })), total_due: money(results.reduce((a, c) => a + Math.max(0, c.balance), 0)) });
  }
  if (path === "/api/app/customers" && M === "POST") {
    if (!has(t, "credit")) return err(403, "The credit book isn't part of your licence");
    const b = await body(request);
    const name = str(b.name, 60), phone = str(b.phone, 15).replace(/[^\d]/g, "");
    if (!name) return err(400, "Enter the customer's name");
    if (phone && phone.length < 10) return err(400, "Enter a 10-digit phone number, or leave it empty");
    if (phone) {
      const dup = await env.DB.prepare("SELECT id, name FROM customers WHERE tenant_id=? AND phone=? AND active=1 AND id!=?").bind(T, phone, Number(b.id) || 0).first();
      if (dup) return err(400, `${dup.name} already has this number`, { customer_id: dup.id });
    }
    if (b.id) {
      const r = await env.DB.prepare("UPDATE customers SET name=?, phone=?, note=? WHERE id=? AND tenant_id=? AND active=1").bind(name, phone, str(b.note, 120) || null, Number(b.id), T).run();
      if (!r.meta.changes) return err(404, "Customer not found");
      return ok({ id: Number(b.id) });
    }
    const r = await env.DB.prepare("INSERT INTO customers (tenant_id, name, phone, note, created_at) VALUES (?,?,?,?,?)").bind(T, name, phone, str(b.note, 120) || null, nowIso()).run();
    return ok({ id: r.meta.last_row_id, name, phone });
  }
  if ((m = path.match(/^\/api\/app\/customers\/(\d+)$/)) && M === "GET") {
    const c = await env.DB.prepare("SELECT id, name, phone, note FROM customers WHERE tenant_id=? AND id=?").bind(T, Number(m[1])).first();
    if (!c) return err(404, "Customer not found");
    const { results } = await env.DB.prepare("SELECT e.id, e.at, e.day, e.amount, e.mode, e.note, e.bill_id, b.number FROM credit_entries e LEFT JOIN bills b ON b.id=e.bill_id AND b.tenant_id=e.tenant_id WHERE e.tenant_id=? AND e.customer_id=? ORDER BY e.id DESC LIMIT 200").bind(T, c.id).all();
    return ok({ customer: { ...c, balance: await customerBalance(env, T, c.id) }, entries: results });
  }
  if ((m = path.match(/^\/api\/app\/customers\/(\d+)\/pay$/)) && M === "POST") {
    if (!has(t, "credit")) return err(403, "The credit book isn't part of your licence");
    const b = await body(request);
    const c = await env.DB.prepare("SELECT * FROM customers WHERE tenant_id=? AND id=? AND active=1").bind(T, Number(m[1])).first();
    if (!c) return err(404, "Customer not found");
    const amt = money(b.amount);
    if (!(amt > 0)) return err(400, "Enter the amount received");
    const mode = ["cash", "upi", "card"].includes(b.mode) ? b.mode : "cash";
    await env.DB.prepare("INSERT INTO credit_entries (tenant_id, customer_id, at, day, amount, mode, note, user_id) VALUES (?,?,?,?,?,?,?,?)")
      .bind(T, c.id, nowIso(), indiaDay(), -amt, mode, str(b.note, 80) || "Paid back", s.user_id).run();
    return ok({ balance: await customerBalance(env, T, c.id) });
  }
  if ((m = path.match(/^\/api\/app\/customers\/(\d+)\/delete$/)) && M === "POST") {
    if (!isOwner) return err(403, "Only the owner can remove customers");
    if (await customerBalance(env, T, Number(m[1])) > 0) return err(400, "This customer still owes money. Settle it first.");
    await env.DB.prepare("UPDATE customers SET active=0 WHERE id=? AND tenant_id=?").bind(Number(m[1]), T).run();
    return ok({ ok: true });
  }

  // ---- orders from the shop's link / counter QR
  if (path === "/api/app/link" && M === "GET") {
    if (!webOrdersOn(t)) return err(403, "The order link isn't part of your licence");
    let tok = await getSetting(env, T, "link_token");
    if (!tok || url.searchParams.get("new") === "1") {
      if (tok && !isOwner) return err(403, "Only the owner can do this");
      tok = randomToken(9);
      await env.DB.prepare("INSERT INTO settings (tenant_id, key, value) VALUES (?,?,?) ON CONFLICT(tenant_id, key) DO UPDATE SET value=excluded.value").bind(T, "link_token", tok).run();
    }
    return ok({ path: `/o/${T}/${tok}` });
  }
  if (path === "/api/app/web-orders" && M === "GET") {
    if (!webOrdersOn(t)) return err(403, "Online orders aren't part of your licence");
    const { results } = await env.DB.prepare("SELECT id, created_at, source, name, phone, kind, address, lines, note, total, status, bill_id FROM web_orders WHERE tenant_id=? AND (status IN ('pending','accepted','ready') OR created_at>?) ORDER BY status='pending' DESC, id DESC LIMIT 80")
      .bind(T, new Date(Date.now() - 12 * 3600000).toISOString()).all();
    return ok({ orders: results.map((o) => ({ ...o, lines: JSON.parse(o.lines) })) });
  }
  if ((m = path.match(/^\/api\/app\/web-orders\/(\d+)\/(accept|reject|ready|bill)$/)) && M === "POST") {
    const o = await env.DB.prepare("SELECT * FROM web_orders WHERE tenant_id=? AND id=?").bind(T, Number(m[1])).first();
    if (!o) return err(404, "Order not found");
    const from = { accept: ["pending"], reject: ["pending", "accepted"], ready: ["accepted"], bill: ["accepted", "ready"] }[m[2]];
    if (!from.includes(o.status)) return err(400, "This order was already handled");
    if (m[2] !== "bill") {
      const to = { accept: "accepted", reject: "rejected", ready: "ready" }[m[2]];
      const r = await env.DB.prepare(`UPDATE web_orders SET status=? WHERE id=? AND tenant_id=? AND status IN (${from.map(() => "?").join(",")})`).bind(to, o.id, T, ...from).run();
      if (!r.meta.changes) return err(409, "Someone else just handled this order");
      return ok({ ok: true });
    }
    // Bill it when the customer pays (pickup) or on delivery.
    const claim = await env.DB.prepare("UPDATE web_orders SET status='done' WHERE id=? AND tenant_id=? AND status IN ('accepted','ready')").bind(o.id, T).run();
    if (!claim.meta.changes) return err(409, "Someone else just billed this order");
    const b = await body(request);
    const p = await priceLines(env, T, JSON.parse(o.lines));
    if (p.error) { await env.DB.prepare("UPDATE web_orders SET status=? WHERE id=?").bind(o.status, o.id).run(); return err(400, p.error); }
    const r = await createPaidBill(env, T, t, s, isOwner, p.lines, { ...b, order_type: o.source === "qr" ? "takeaway" : "counter", channel: undefined }, { channel: o.source, no_kitchen: o.source === "link" });
    if (r.error) { await env.DB.prepare("UPDATE web_orders SET status=? WHERE id=?").bind(o.status, o.id).run(); return err(r.status || 400, r.error); }
    await env.DB.prepare("UPDATE web_orders SET bill_id=? WHERE id=?").bind(r.bill.id, o.id).run();
    return ok(r);
  }

  // ---- members, fees
  if (path === "/api/app/members" && M === "GET") {
    if (!has(t, "members")) return err(403, "Members aren't part of your licence");
    const q = str(url.searchParams.get("q"), 40).toLowerCase();
    const { results } = await env.DB.prepare("SELECT id, name, phone, plan, fee, months, joined, next_due, note FROM members WHERE tenant_id=? AND active=1 AND (?='' OR lower(name) LIKE ? OR phone LIKE ?) ORDER BY (next_due IS NULL), next_due, name LIMIT 500")
      .bind(T, q, "%" + q + "%", "%" + q + "%").all();
    const today = indiaDay(), soon = addDays(today, 5);
    const withState = results.map((x) => ({ ...x, state: !x.next_due ? "none" : x.next_due < today ? "overdue" : x.next_due <= soon ? "due" : "paid" }));
    return ok({ members: withState, today,
      counts: { all: withState.length, overdue: withState.filter((x) => x.state === "overdue").length, due: withState.filter((x) => x.state === "due").length },
      due_amount: money(withState.filter((x) => x.state === "overdue").reduce((a, x) => a + x.fee, 0)) });
  }
  if (path === "/api/app/members" && M === "POST") {
    if (!has(t, "members")) return err(403, "Members aren't part of your licence");
    const b = await body(request);
    const name = str(b.name, 60), phone = str(b.phone, 15).replace(/[^\d]/g, "");
    if (!name) return err(400, "Enter the name");
    if (phone && phone.length < 10) return err(400, "Enter a 10-digit phone number, or leave it empty");
    const fee = Math.max(0, money(b.fee)), months = Math.min(12, Math.max(1, parseInt(b.months) || 1));
    const joined = isYmd(b.joined) ? b.joined : indiaDay();
    const nextDue = isYmd(b.next_due) ? b.next_due : has(t, "fees") && fee ? joined : null;
    if (b.id) {
      const r = await env.DB.prepare("UPDATE members SET name=?, phone=?, plan=?, fee=?, months=?, joined=?, next_due=?, note=? WHERE id=? AND tenant_id=? AND active=1")
        .bind(name, phone, str(b.plan, 40), fee, months, joined, nextDue, str(b.note, 120) || null, Number(b.id), T).run();
      if (!r.meta.changes) return err(404, "Member not found");
      return ok({ id: Number(b.id) });
    }
    const r = await env.DB.prepare("INSERT INTO members (tenant_id, name, phone, plan, fee, months, joined, next_due, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(T, name, phone, str(b.plan, 40), fee, months, joined, nextDue, str(b.note, 120) || null, nowIso()).run();
    return ok({ id: r.meta.last_row_id });
  }
  if ((m = path.match(/^\/api\/app\/members\/(\d+)$/)) && M === "GET") {
    const x = await env.DB.prepare("SELECT * FROM members WHERE tenant_id=? AND id=?").bind(T, Number(m[1])).first();
    if (!x) return err(404, "Member not found");
    const { results } = await env.DB.prepare("SELECT id, number, day, total, pay_mode, status FROM bills WHERE tenant_id=? AND member_id=? ORDER BY id DESC LIMIT 60").bind(T, x.id).all();
    return ok({ member: x, payments: results });
  }
  if ((m = path.match(/^\/api\/app\/members\/(\d+)\/delete$/)) && M === "POST") {
    if (!isOwner) return err(403, "Only the owner can remove members");
    await env.DB.prepare("UPDATE members SET active=0 WHERE id=? AND tenant_id=?").bind(Number(m[1]), T).run();
    return ok({ ok: true });
  }
  if ((m = path.match(/^\/api\/app\/members\/(\d+)\/collect$/)) && M === "POST") {
    if (!has(t, "fees")) return err(403, "Fee collection isn't part of your licence");
    const b = await body(request);
    const x = await env.DB.prepare("SELECT * FROM members WHERE tenant_id=? AND id=? AND active=1").bind(T, Number(m[1])).first();
    if (!x) return err(404, "Member not found");
    const periods = Math.min(12, Math.max(1, parseInt(b.periods) || 1));
    const amount = b.amount != null && b.amount !== "" ? money(b.amount) : money(x.fee * periods);
    if (!(amount >= 1)) return err(400, "Enter the fee amount");
    if (!isOwner && amount < x.fee * periods * 0.9) return err(403, "Fee discounts over 10% need the owner");
    const from = x.next_due || indiaDay();
    const to = addMonths(from, x.months * periods);
    const label = `Fee${x.plan ? " – " + x.plan : ""} (${from} to ${addDays(to, -1)})`.slice(0, 60);
    const r = await createPaidBill(env, T, t, s, true, [{ item_id: null, name: label, price: amount, qty: 1 }], { pay_mode: b.pay_mode, order_type: "counter" }, { member_id: x.id, no_kitchen: true });
    if (r.error) return err(r.status || 400, r.error);
    await env.DB.prepare("UPDATE members SET next_due=? WHERE id=? AND tenant_id=?").bind(to, x.id, T).run();
    return ok({ ...r, next_due: to });
  }

  // ---- appointments
  if (path === "/api/app/appointments" && M === "GET") {
    if (!has(t, "appointments")) return err(403, "Appointments aren't part of your licence");
    const day = isYmd(url.searchParams.get("day")) ? url.searchParams.get("day") : indiaDay();
    const { results } = await env.DB.prepare("SELECT * FROM appointments WHERE tenant_id=? AND day=? ORDER BY time, id").bind(T, day).all();
    const { results: week } = await env.DB.prepare("SELECT day, COUNT(*) AS n FROM appointments WHERE tenant_id=? AND day BETWEEN ? AND ? AND status='booked' GROUP BY day").bind(T, day, addDays(day, 6)).all();
    return ok({ day, today: indiaDay(), appointments: results, week });
  }
  if (path === "/api/app/appointments" && M === "POST") {
    if (!has(t, "appointments")) return err(403, "Appointments aren't part of your licence");
    const b = await body(request);
    const name = str(b.name, 60), time = str(b.time, 5);
    if (!isYmd(b.day)) return err(400, "Pick the date");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return err(400, "Pick the time");
    if (!name) return err(400, "Enter the customer's name");
    if (!b.id && b.day < indiaDay()) return err(400, "That date has passed");
    const minutes = Math.min(480, Math.max(5, parseInt(b.minutes) || 30));
    const staff = str(b.staff, 30);
    // Warn about a double booking for the same staff member (or the shop, if no staff named).
    if (!b.force) {
      const toMin = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
      const { results } = await env.DB.prepare("SELECT id, time, minutes, name FROM appointments WHERE tenant_id=? AND day=? AND status='booked' AND staff=? AND id!=?").bind(T, b.day, staff, Number(b.id) || 0).all();
      const st = toMin(time), en = st + minutes;
      const clash = results.find((a) => toMin(a.time) < en && toMin(a.time) + a.minutes > st);
      if (clash) return err(409, `${staff || "This slot"} already has ${clash.name} at ${clash.time}`, { clash: true });
    }
    const vals = [b.day, time, minutes, name, str(b.phone, 15).replace(/[^\d]/g, ""), Number(b.member_id) || null, str(b.service, 60), staff, str(b.note, 120) || null];
    if (b.id) {
      const r = await env.DB.prepare("UPDATE appointments SET day=?, time=?, minutes=?, name=?, phone=?, member_id=?, service=?, staff=?, note=? WHERE id=? AND tenant_id=?").bind(...vals, Number(b.id), T).run();
      if (!r.meta.changes) return err(404, "Appointment not found");
      return ok({ id: Number(b.id) });
    }
    const r = await env.DB.prepare("INSERT INTO appointments (day, time, minutes, name, phone, member_id, service, staff, note, tenant_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(...vals, T, nowIso()).run();
    return ok({ id: r.meta.last_row_id });
  }
  if ((m = path.match(/^\/api\/app\/appointments\/(\d+)\/status$/)) && M === "POST") {
    const b = await body(request);
    if (!["booked", "done", "cancelled", "no_show"].includes(b.status)) return err(400, "Unknown status");
    const r = await env.DB.prepare("UPDATE appointments SET status=?, bill_id=COALESCE(?, bill_id) WHERE id=? AND tenant_id=?").bind(b.status, Number(b.bill_id) || null, Number(m[1]), T).run();
    if (!r.meta.changes) return err(404, "Appointment not found");
    return ok({ ok: true });
  }

  // ---- expenses
  if (path === "/api/app/expenses" && M === "GET") {
    if (!has(t, "expenses")) return err(403, "Expenses aren't part of your licence");
    const day = isYmd(url.searchParams.get("day")) ? url.searchParams.get("day") : indiaDay();
    const { results } = await env.DB.prepare("SELECT e.id, e.at, e.category, e.amount, e.mode, e.note, u.name AS by_name FROM expenses e LEFT JOIN users u ON u.id=e.user_id AND u.tenant_id=e.tenant_id WHERE e.tenant_id=? AND e.day=? AND e.deleted=0 ORDER BY e.id DESC").bind(T, day).all();
    const { results: cats } = await env.DB.prepare("SELECT category, COUNT(*) AS n FROM expenses WHERE tenant_id=? AND deleted=0 GROUP BY category ORDER BY n DESC LIMIT 12").bind(T).all();
    return ok({ day, today: indiaDay(), expenses: results, total: money(results.reduce((a, e) => a + e.amount, 0)), categories: cats.map((c) => c.category) });
  }
  if (path === "/api/app/expenses" && M === "POST") {
    if (!has(t, "expenses")) return err(403, "Expenses aren't part of your licence");
    const b = await body(request);
    const amount = money(b.amount);
    if (!(amount > 0)) return err(400, "Enter the amount spent");
    if (!isOwner && amount > 5000) return err(403, "Expenses over ₹5,000 need the owner");
    const r = await env.DB.prepare("INSERT INTO expenses (tenant_id, day, at, category, amount, mode, note, user_id) VALUES (?,?,?,?,?,?,?,?)")
      .bind(T, indiaDay(), nowIso(), str(b.category, 30) || "Other", amount, ["cash", "upi", "card"].includes(b.mode) ? b.mode : "cash", str(b.note, 100) || null, s.user_id).run();
    return ok({ id: r.meta.last_row_id });
  }
  if ((m = path.match(/^\/api\/app\/expenses\/(\d+)\/delete$/)) && M === "POST") {
    if (!isOwner) return err(403, "Only the owner can remove an expense");
    const r = await env.DB.prepare("UPDATE expenses SET deleted=1 WHERE id=? AND tenant_id=? AND day=?").bind(Number(m[1]), T, indiaDay()).run();
    if (!r.meta.changes) return err(400, "Only today's expenses can be removed");
    return ok({ ok: true });
  }

  // ---- reports over several days (owner)
  if (path === "/api/app/report" && M === "GET") {
    if (!isOwner) return err(403, "Only the owner can see reports");
    const days = [1, 7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 7;
    const to = indiaDay(), from = addDays(to, -(days - 1));
    const [byDay, top, modes, exp, hours, channels] = await Promise.all([
      env.DB.prepare("SELECT day, COUNT(*) AS bills, SUM(total) AS sales FROM bills WHERE tenant_id=? AND status='paid' AND day BETWEEN ? AND ? GROUP BY day").bind(T, from, to).all(),
      env.DB.prepare("SELECT l.name, SUM(l.qty) AS qty, SUM(l.qty*l.price) AS amount FROM bill_lines l JOIN bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id WHERE l.tenant_id=? AND b.status='paid' AND b.day BETWEEN ? AND ? GROUP BY l.name ORDER BY amount DESC LIMIT 10").bind(T, from, to).all(),
      env.DB.prepare("SELECT pay_mode, SUM(total) AS amount FROM bills WHERE tenant_id=? AND status='paid' AND day BETWEEN ? AND ? GROUP BY pay_mode").bind(T, from, to).all(),
      env.DB.prepare("SELECT day, category, SUM(amount) AS amount FROM expenses WHERE tenant_id=? AND deleted=0 AND day BETWEEN ? AND ? GROUP BY day, category").bind(T, from, to).all(),
      env.DB.prepare("SELECT CAST(strftime('%H', datetime(COALESCE(paid_at, created_at), '+330 minutes')) AS INTEGER) AS hour, COUNT(*) AS bills, SUM(total) AS sales FROM bills WHERE tenant_id=? AND status='paid' AND day BETWEEN ? AND ? GROUP BY hour").bind(T, from, to).all(),
      env.DB.prepare("SELECT channel, COUNT(*) AS bills, SUM(total) AS amount FROM bills WHERE tenant_id=? AND status='paid' AND day BETWEEN ? AND ? GROUP BY channel").bind(T, from, to).all(),
    ]);
    const map = Object.fromEntries(byDay.results.map((d) => [d.day, d]));
    const expDay = {}, expCat = {};
    for (const e of exp.results) { expDay[e.day] = (expDay[e.day] || 0) + e.amount; expCat[e.category] = (expCat[e.category] || 0) + e.amount; }
    const series = [];
    for (let d = from; d <= to; d = addDays(d, 1)) series.push({ day: d, bills: map[d]?.bills || 0, sales: money(map[d]?.sales || 0), expenses: money(expDay[d] || 0) });
    const sales = money(series.reduce((a, d) => a + d.sales, 0)), bills = series.reduce((a, d) => a + d.bills, 0), expenses = money(series.reduce((a, d) => a + d.expenses, 0));
    return ok({ from, to, days, sales, bills, avg_bill: bills ? Math.round(sales / bills) : 0, expenses, left: money(sales - expenses),
      series, top: top.results, modes: Object.fromEntries(modes.results.map((x) => [x.pay_mode, money(x.amount)])),
      hours: hours.results, channels: channels.results, expense_categories: Object.entries(expCat).map(([category, amount]) => ({ category, amount: money(amount) })).sort((a, b) => b.amount - a.amount) });
  }
  return null;
}

// ---------------------------------------------------------------- public order link (retail) / counter QR (takeaway)
async function shopApi(path, request, env) {
  const ip = clientIp(request);
  let m = path.match(/^\/api\/shop\/status\/([a-f0-9]{16,64})$/);
  if (m && request.method === "GET") {
    const o = await env.DB.prepare("SELECT w.status, w.total, w.kind, w.lines, t.shop_name, t.phone FROM web_orders w JOIN tenants t ON t.id=w.tenant_id WHERE w.token=?").bind(m[1]).first();
    if (!o) return err(404, "Order not found");
    return ok({ order: { ...o, lines: JSON.parse(o.lines) } });
  }
  m = path.match(/^\/api\/shop\/([a-z0-9-]{2,30})\/([a-f0-9]{8,40})(\/order)?$/);
  if (!m) return err(404, "Not found");
  const t = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(m[1]).first();
  if (!t || t.archived_at || !webOrdersOn(t) || (await getSetting(env, t.id, "link_token")) !== m[2]) return err(404, "This link isn't active. Please contact the shop.");
  const open = licenceState(t).state === "active";
  const source = has(t, "order_link") ? "link" : "qr";
  if (!m[3] && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT id, name, category, price, unit, stock FROM items WHERE tenant_id=? AND active=1 ORDER BY category, sort, name").bind(t.id).all();
    return ok({ shop_name: t.shop_name, phone: t.phone, address: t.address, ordering: open, source,
      delivery: source === "link" && (await getSetting(env, t.id, "delivery")) === "yes",
      items: results.map(({ stock, ...i }) => ({ ...i, sold_out: has(t, "stock") && stock != null && stock <= 0 })) });
  }
  if (m[3] && request.method === "POST") {
    if (!open) return err(403, "The shop isn't taking orders right now.");
    if (await tooManyAttempts(env, ip, "web")) return err(429, "Too many orders from this phone. Please call the shop.");
    const b = await body(request);
    const name = str(b.name, 60), phone = str(b.phone, 15).replace(/[^\d]/g, "");
    if (source === "link" && !name) return err(400, "Enter your name");
    if (source === "link" && phone.length < 10) return err(400, "Enter your 10-digit phone number");
    const kind = b.kind === "delivery" && (await getSetting(env, t.id, "delivery")) === "yes" ? "delivery" : "pickup";
    if (kind === "delivery" && !str(b.address, 200)) return err(400, "Enter the delivery address");
    const p = await priceLines(env, t.id, b.lines);
    if (p.error) return err(400, p.error);
    if (p.lines.reduce((a, l) => a + l.qty, 0) > 100) return err(400, "That's a big order — please call the shop.");
    await recordFailure(env, ip, "web");
    const token = randomToken(12);
    const total = Math.round(p.lines.reduce((a, l) => a + l.price * l.qty, 0));
    await env.DB.prepare("INSERT INTO web_orders (tenant_id, created_at, source, name, phone, kind, address, lines, note, total, token) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .bind(t.id, nowIso(), source, name, phone, kind, kind === "delivery" ? str(b.address, 200) : null, JSON.stringify(p.lines.map(({ note, ...l }) => l)), str(b.note, 160) || null, total, token).run();
    return ok({ token, total });
  }
  return err(404, "Not found");
}

// ---------------------------------------------------------------- licence key vault
// Keys are checked by hash. A second, encrypted copy (only if KEY_SECRET is set) lets the
// super admin look a key up again. Without KEY_SECRET nothing readable is stored.
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function vaultKey(env) {
  if (!env.KEY_SECRET) return null;
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("onenode-key-vault:" + env.KEY_SECRET));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function sealKey(env, key) {
  const k = await vaultKey(env);
  if (!k) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(key)));
  return b64(iv) + "." + b64(ct);
}
async function openKey(env, sealed) {
  const k = await vaultKey(env);
  if (!k || !sealed) return null;
  try {
    const [iv, ct] = sealed.split(".");
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, k, unb64(ct)));
  } catch { return null; }
}

// ---------------------------------------------------------------- shop accounts
// Payments each shop made to One Node, renewals, archive (soft delete) and permanent delete.
// The renewal date is the licence end date. "fee" on a shop is the total agreed (charged);
// balance = fee - payments received, so a positive balance means the shop still owes money.
const PAY_MODES = ["cash", "upi", "bank", "card"];
const daysBetween = (a, b) => Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000);
const monthEnd = (ymd) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7), 0)).toISOString().slice(0, 10);
const cleanCode = (v) => str(v, 30).toLowerCase().replace(/[^a-z0-9]/g, "");
// One word for the shops list: archived | suspended | expired | trial | not_started | active.
function shopStatus(t, L) {
  if (t.archived_at) return "archived";
  if (t.status === "paused") return "suspended";
  if (L.state === "expired") return "expired";
  if (t.plan === "trial") return "trial";
  return L.state === "not_started" ? "not_started" : "active";
}
// Core features of the business type, plus the picked ones the type offers.
function pickFeatures(type, list) {
  const cat = CATALOG[type].features, allowed = cat.map((f) => f[0]);
  return [...new Set([...cat.filter((f) => f[2]).map((f) => f[0]), ...(Array.isArray(list) ? list : []).filter((f) => allowed.includes(f))])];
}
// The one place a shop (tenant) row and its licence key are created: request approval and "Add shop".
async function tenantInsert(env, key, f) {
  return env.DB.prepare("INSERT INTO tenants (id, shop_name, owner_name, phone, email, address, business_type, features, key_hash, key_last4, key_enc, licence_start, licence_end, created_at, request_id, fee, fee_detail, plan, notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(f.id, f.shop_name, f.owner_name, f.phone ?? null, f.email ?? null, f.address ?? null, f.business_type, JSON.stringify(f.features), await keyHash(key), key.slice(-4),
      await sealKey(env, key), f.licence_start, f.licence_end, nowIso(), f.request_id ?? null, f.fee ?? null, f.fee_detail ?? null, f.plan ?? null, f.notes ?? null);
}
// Every table holding a shop's rows. Found from the schema so new tables are never missed;
// the fixed list is the fallback. requests and admin_log are kept as One Node's own history.
const TENANT_TABLES = ["users", "sessions", "items", "bills", "bill_lines", "settings", "tables", "payments", "bill_edits", "qr_orders", "day_closes",
  "stock_moves", "customers", "credit_entries", "web_orders", "members", "appointments", "expenses", "tenant_payments"];
async function tenantTables(env) {
  let found = [];
  try {
    const { results } = await env.DB.prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type='table' AND p.name='tenant_id'").all();
    found = results.map((r) => r.name);
  } catch { /* fall back to the fixed list */ }
  return [...new Set([...TENANT_TABLES, ...found])].filter((n) => /^[a-z][a-z0-9_]*$/.test(n) && !["requests", "tenants", "admin_log"].includes(n) && !/^(_cf_|d1_|sqlite_)/.test(n));
}
// CSV cell, with a guard so a shop name like "=HYPERLINK(...)" isn't run as a formula in Excel.
const csvCell = (v) => {
  v = v == null ? "" : String(v);
  if (/^[=@\t\r]/.test(v) || /^[+-](?![\d ])/.test(v)) v = "'" + v;
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
};

// Per-shop numbers used by the shop list, the overview and the CSV.
async function shopStats(env, only = null) {
  const today = indiaDay(), d7 = addDays(today, -6), d30 = addDays(today, -29), now = nowIso();
  const [tenants, sums, last, users, devices, paid] = await Promise.all([
    env.DB.prepare("SELECT * FROM tenants WHERE (?1 IS NULL OR id=?1) ORDER BY created_at DESC").bind(only).all(),
    env.DB.prepare(`SELECT tenant_id,
        SUM(CASE WHEN day=?1 THEN 1 ELSE 0 END) AS bills_today, SUM(CASE WHEN day=?1 THEN total ELSE 0 END) AS sales_today,
        SUM(CASE WHEN day>=?2 THEN 1 ELSE 0 END) AS bills_7d, SUM(CASE WHEN day>=?2 THEN total ELSE 0 END) AS sales_7d,
        COUNT(*) AS bills_30d, SUM(total) AS sales_30d
      FROM bills WHERE status='paid' AND day>=?3 GROUP BY tenant_id`).bind(today, d7, d30).all(),
    env.DB.prepare("SELECT tenant_id, MAX(COALESCE(paid_at, created_at)) AS last_bill, COUNT(*) AS bills_all FROM bills WHERE status='paid' GROUP BY tenant_id").all(),
    env.DB.prepare("SELECT tenant_id, COUNT(*) AS users FROM users WHERE active=1 GROUP BY tenant_id").all(),
    env.DB.prepare("SELECT tenant_id, COUNT(*) AS devices FROM sessions WHERE tenant_id!='__admin' AND expires_at>? GROUP BY tenant_id").bind(now).all(),
    env.DB.prepare(`SELECT p.tenant_id, SUM(p.amount) AS total_paid, COUNT(*) AS payments, MAX(p.paid_on) AS last_on,
        (SELECT q.amount FROM tenant_payments q WHERE q.tenant_id=p.tenant_id ORDER BY q.paid_on DESC, q.id DESC LIMIT 1) AS last_amount
      FROM tenant_payments p GROUP BY p.tenant_id`).all(),
  ]);
  const by = (rows) => Object.fromEntries(rows.results.map((r) => [r.tenant_id, r]));
  const M = by(sums), L = by(last), U = by(users), D = by(devices), P = by(paid);
  return tenants.results.map((t) => {
    const m = M[t.id] || {}, l = L[t.id] || {}, p = P[t.id] || {};
    const prof = publicProfile(t), totalPaid = money(p.total_paid || 0);
    return { ...prof, status: t.status, status_key: shopStatus(t, prof.licence), archived_at: t.archived_at || null,
      plan: t.plan || (prof.fee_detail?.years ? prof.fee_detail.years + " yr" : null),
      renewal_date: t.licence_end, renewal_in_days: daysBetween(today, t.licence_end),
      total_paid: totalPaid, payments: p.payments || 0, last_payment: p.last_on ? { on: p.last_on, amount: money(p.last_amount) } : null,
      balance: money((t.fee || 0) - totalPaid), created_at: t.created_at, activated_at: t.activated_at, email: t.email, notes: t.notes,
      request_id: t.request_id, key_saved: !!t.key_enc,
      bills_today: m.bills_today || 0, sales_today: money(m.sales_today || 0), bills_7d: m.bills_7d || 0, sales_7d: money(m.sales_7d || 0),
      bills_30d: m.bills_30d || 0, sales_30d: money(m.sales_30d || 0), bills_all: l.bills_all || 0, last_bill: l.last_bill || null,
      users: U[t.id]?.users || 0, devices: D[t.id]?.devices || 0 };
  });
}

// ---------------------------------------------------------------- admin API
// Two kinds of One Node login:
//   super admin (Rishab): everything, including prices, fees, licence dates, features, keys and team.
//   admin (e.g. Atreya): sees all reports, approves requests at the quoted price, rejects, pauses/resumes, writes notes.
// ADMIN_PASSWORD (a Cloudflare secret) always works as the super admin's master password.
async function adminApi(path, request, env) {
  const M = request.method;
  if (path === "/api/admin/login" && M === "POST") {
    const b = await body(request);
    const ip = clientIp(request);
    if (await tooManyAttempts(env, ip, "admin")) return err(429, "Too many tries. Wait 15 minutes.");
    const username = str(b.username, 30).toLowerCase();
    const pw = str(b.password, 200);
    if (username) {
      const a = await env.DB.prepare("SELECT * FROM admins WHERE username=? AND active=1").bind(username).first();
      if (a && safeEqual((await hashPassword(pw, a.salt)).hash, a.pass_hash)) {
        await env.DB.prepare("UPDATE admins SET last_login=? WHERE id=?").bind(nowIso(), a.id).run();
        return ok({ token: await newSession(env, "__admin", a.id, a.role, 7), name: a.name, role: a.role });
      }
    }
    // Trim both sides: a password pasted into the dashboard often picks up a space or line break.
    const want = String(env.ADMIN_PASSWORD || "").trim();
    if (!want && !username) return err(503, "The admin password isn't set on the server yet. Add ADMIN_PASSWORD as a Secret in Cloudflare → onenode → Settings → Variables and Secrets.");
    if (want && (!username || username === "rishab") && safeEqual(await sha256(pw), await sha256(want))) {
      return ok({ token: await newSession(env, "__admin", null, "super", 7), name: "Rishab", role: "super" });
    }
    await recordFailure(env, ip, "admin");
    return err(401, username ? "Wrong username or password" : "Wrong admin password");
  }
  const s = await readSession(env, request);
  if (!s || s.tenant_id !== "__admin") return err(401, "Sign in as One Node admin");
  let me = { name: "Rishab", role: "super", id: null };
  if (s.user_id) {
    const a = await env.DB.prepare("SELECT id, name, role, active FROM admins WHERE id=?").bind(s.user_id).first();
    if (!a || !a.active) return err(401, "This admin login was turned off");
    me = { name: a.name, role: a.role, id: a.id };
  }
  const isSuper = me.role === "super";
  const superOnly = () => err(403, "Only the super admin can do this");
  const log = (action, target, detail) => env.DB.prepare("INSERT INTO admin_log (at, admin, role, action, target, detail) VALUES (?,?,?,?,?,?)")
    .bind(nowIso(), me.name, me.role, action, target == null ? null : String(target), detail == null ? null : typeof detail === "string" ? detail : JSON.stringify(detail)).run();
  const url = new URL(request.url);
  let m;

  if (path === "/api/admin/me" && M === "GET") return ok({ me: { name: me.name, role: me.role }, vault: !!env.KEY_SECRET });

  // ---- overview: the whole business on one screen
  if (path === "/api/admin/overview" && M === "GET") {
    const today = indiaDay(), soon = addDays(today, 30), stale = addDays(today, -3);
    const all = await shopStats(env), shops = all.filter((t) => !t.archived_at);
    const reqs = await env.DB.prepare("SELECT status, COUNT(*) AS n, MIN(created_at) AS oldest FROM requests GROUP BY status").all();
    const R = Object.fromEntries(reqs.results.map((r) => [r.status, r]));
    const months = {};
    for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 - i, 1)); months[d.toISOString().slice(0, 7)] = { fees: 0, shops: 0 }; }
    for (const t of all) { const k = indiaDay(new Date(t.created_at)).slice(0, 7); if (months[k]) { months[k].fees += t.fee || 0; months[k].shops++; } }
    const byType = {};
    for (const t of all) { const x = (byType[t.business_type] ||= { name: t.business_name, shops: 0, fees: 0 }); x.shops++; x.fees += t.fee || 0; }
    const attention = [];
    for (const t of shops) {
      if (t.licence.state === "active" && t.licence.end <= soon) attention.push({ shop: t.shop_code, name: t.shop_name, kind: "expiring", text: `Licence ends ${t.licence.end} (${t.licence.days_left} days)` });
      if (t.licence.state === "expired") attention.push({ shop: t.shop_code, name: t.shop_name, kind: "expired", text: `Licence ended ${t.licence.end}` });
      if (!t.activated_at) attention.push({ shop: t.shop_code, name: t.shop_name, kind: "not_started", text: "Key not used yet: the shop hasn't set up the app" });
      else if (t.licence.state === "active" && (!t.last_bill || indiaDay(new Date(t.last_bill)) < stale)) attention.push({ shop: t.shop_code, name: t.shop_name, kind: "quiet", text: t.last_bill ? `No bills since ${indiaDay(new Date(t.last_bill))}` : "No bills yet" });
    }
    if (R.new) attention.unshift({ kind: "requests", text: `${R.new.n} new request(s) waiting since ${indiaDay(new Date(R.new.oldest))}` });
    return ok({ me: { name: me.name, role: me.role }, today,
      shops: { total: shops.length, active: shops.filter((t) => t.licence.state === "active").length, paused: shops.filter((t) => t.licence.state === "paused").length,
        expired: shops.filter((t) => t.licence.state === "expired").length, expiring: shops.filter((t) => t.licence.state === "active" && t.licence.end <= soon).length,
        not_activated: shops.filter((t) => !t.activated_at).length },
      requests: { new: R.new?.n || 0, approved: R.approved?.n || 0, rejected: R.rejected?.n || 0 },
      fees: { total: money(all.reduce((a, t) => a + (t.fee || 0), 0)), months, by_type: byType },
      payments: { total: money(all.reduce((a, t) => a + t.total_paid, 0)), due: money(shops.reduce((a, t) => a + Math.max(0, t.balance), 0)),
        overdue: shops.filter((t) => t.renewal_in_days < 0).length, archived: all.length - shops.length },
      today_all: { bills: shops.reduce((a, t) => a + t.bills_today, 0), sales: money(shops.reduce((a, t) => a + t.sales_today, 0)) },
      week_all: { bills: shops.reduce((a, t) => a + t.bills_7d, 0), sales: money(shops.reduce((a, t) => a + t.sales_7d, 0)) },
      top: [...shops].sort((a, b) => b.sales_7d - a.sales_7d).slice(0, 5).map((t) => ({ shop: t.shop_code, name: t.shop_name, sales_7d: t.sales_7d, bills_7d: t.bills_7d })),
      attention });
  }

  // ---- requests
  if (path === "/api/admin/requests" && M === "GET") {
    const { results } = await env.DB.prepare("SELECT * FROM requests ORDER BY id DESC LIMIT 300").all();
    return ok({ requests: results.map((r) => ({ ...r, features: JSON.parse(r.features), quote: r.quote_detail ? JSON.parse(r.quote_detail) : null })),
      catalog: CATALOG, prices: await loadPrices(env), me: { name: me.name, role: me.role } });
  }
  if ((m = path.match(/^\/api\/admin\/requests\/(\d+)\/(approve|reject)$/)) && M === "POST") {
    const req = await env.DB.prepare("SELECT * FROM requests WHERE id=?").bind(Number(m[1])).first();
    if (!req) return err(404, "Request not found");
    if (req.status !== "new") return err(400, "This request was already handled");
    const b = await body(request);
    if (m[2] === "reject") {
      await env.DB.prepare("UPDATE requests SET status='rejected' WHERE id=?").bind(req.id).run();
      await log("reject request", "#" + req.id, `${req.shop_name}${b.reason ? " — " + str(b.reason, 100) : ""}`);
      return ok({ rejected: true });
    }
    const code = str(b.shop_code, 30).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (code.length < 3) return err(400, "Shop code needs at least 3 letters or numbers");
    if (await env.DB.prepare("SELECT 1 FROM tenants WHERE id=?").bind(code).first()) return err(400, "That shop code is taken");
    const start = isYmd(b.licence_start) ? b.licence_start : indiaDay();
    const years = PLAN_YEARS.includes(Number(b.plan_years)) ? Number(b.plan_years) : req.plan_years;
    const allowed = CATALOG[req.business_type].features.map((f) => f[0]);
    const core = CATALOG[req.business_type].features.filter((f) => f[2]).map((f) => f[0]);
    const features = [...new Set([...core, ...(Array.isArray(b.features) ? b.features : JSON.parse(req.features)).filter((f) => allowed.includes(f))])];
    const q = quote(req.business_type, features, years, await loadPrices(env));
    let end = addYears(start, years), fee = q.total;
    if (isSuper) {
      if (isYmd(b.licence_end)) end = b.licence_end;
      if (b.fee != null && b.fee !== "" && Number(b.fee) >= 0) fee = Math.round(Number(b.fee));
    } else if ((b.fee != null && b.fee !== "" && Math.round(Number(b.fee)) !== q.total) || isYmd(b.licence_end)) {
      return err(403, "Only the super admin can change the fee or the end date. Approve at the calculated price, or ask Rishab.");
    }
    const key = newLicenceKey();
    await env.DB.batch([
      await tenantInsert(env, key, { id: code, shop_name: str(b.shop_name, 80) || req.shop_name, owner_name: req.owner_name, phone: req.phone, email: req.email, address: req.address,
        business_type: req.business_type, features, licence_start: start, licence_end: end, request_id: req.id, fee, fee_detail: JSON.stringify({ ...q, agreed: fee }), plan: years + " yr" }),
      env.DB.prepare("UPDATE requests SET status='approved', tenant_id=? WHERE id=?").bind(code, req.id),
    ]);
    await log("approve request", code, `#${req.id} ${req.shop_name} · ${years} yr · fee ${fee}${fee !== q.total ? " (calculated " + q.total + ")" : ""}`);
    return ok({ shop_code: code, licence_key: key, licence_start: start, licence_end: end, features, fee, quote: q });
  }

  // ---- prices
  if (path === "/api/admin/prices" && M === "GET") return ok({ prices: await loadPrices(env), defaults: DEFAULT_PRICES, catalog: CATALOG });
  if (path === "/api/admin/prices" && M === "POST") {
    if (!isSuper) return superOnly();
    const b = await body(request);
    const before = await loadPrices(env), stmts = [], changed = [];
    for (const [k, v] of Object.entries(b.prices || {})) {
      if (!(k in DEFAULT_PRICES)) continue;
      const n = Number(v);
      if (!(n >= 0) || (k.startsWith("discount:") && n > 90)) return err(400, `Check the value for ${k}`);
      if (Math.round(n) !== before[k]) changed.push(`${k}: ${before[k]} → ${Math.round(n)}`);
      stmts.push(env.DB.prepare("INSERT INTO prices (key, amount) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET amount=excluded.amount").bind(k, Math.round(n)));
    }
    if (stmts.length) await env.DB.batch(stmts);
    if (changed.length) await log("change prices", null, changed.join(", "));
    return ok({ prices: await loadPrices(env) });
  }
  if (path === "/api/admin/quote" && M === "POST") {
    const b = await body(request);
    if (!CATALOG[b.business_type]) return err(400, "Unknown business type");
    const core = CATALOG[b.business_type].features.filter((f) => f[2]).map((f) => f[0]);
    return ok({ quote: quote(b.business_type, [...new Set([...core, ...(b.features || [])])], PLAN_YEARS.includes(Number(b.years)) ? Number(b.years) : 1, await loadPrices(env)) });
  }

  // ---- shops
  if (path === "/api/admin/tenants" && M === "GET") return ok({ tenants: await shopStats(env), me: { name: me.name, role: me.role } });
  if (path === "/api/admin/export.csv" && M === "GET") {
    const shops = await shopStats(env);
    const esc = (v) => { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const head = ["Shop code", "Shop", "Owner", "Phone", "Email", "Address", "Business", "Features", "Licence start", "Licence end", "State", "Days left", "Fee", "Key ends", "Activated", "Users", "Devices", "Bills today", "Sales today", "Bills 7d", "Sales 7d", "Bills 30d", "Sales 30d", "All bills", "Last bill", "Notes"];
    const rows = shops.map((t) => [t.shop_code, t.shop_name, t.owner_name, t.phone, t.email, t.address, t.business_name, t.features.map((f) => t.feature_names[f] || f).join("; "),
      t.licence.start, t.licence.end, t.licence.state, t.licence.days_left, t.fee, t.key_last4, t.activated_at ? indiaDay(new Date(t.activated_at)) : "", t.users, t.devices,
      t.bills_today, t.sales_today, t.bills_7d, t.sales_7d, t.bills_30d, t.sales_30d, t.bills_all, t.last_bill ? indiaDay(new Date(t.last_bill)) : "", t.notes]);
    await log("download shops CSV", null, `${shops.length} shops`);
    return new Response("﻿" + [head, ...rows].map((r) => r.map(esc).join(",")).join("\r\n"), { headers: {
      "content-type": "text/csv; charset=utf-8", "cache-control": "no-store", "content-disposition": `attachment; filename="onenode-shops-${indiaDay()}.csv"` } });
  }
  // ---- shop accounts: filtered list, add a shop by hand, detail, edit, payments, archive / restore / delete
  // GET /api/admin/shops?status=active|suspended|trial|expired|not_started|archived&expiring_days=N|month
  //     &overdue=1&unpaid=1&sector=cafe&q=name-or-phone&sort=renewal|name&page=1&per_page=50[&format=csv]
  // Archived shops are left out unless status=archived.
  if (path === "/api/admin/shops" && M === "GET") {
    const P = url.searchParams, today = indiaDay(), toMonthEnd = daysBetween(today, monthEnd(today));
    const all = await shopStats(env);
    const status = str(P.get("status"), 20), sector = str(P.get("sector"), 20), q = str(P.get("q"), 60).toLowerCase(), digits = q.replace(/\D/g, "");
    const expRaw = str(P.get("expiring_days"), 6);
    const expDays = expRaw === "month" ? toMonthEnd : expRaw !== "" && Number(expRaw) >= 0 ? Math.min(3650, Math.floor(Number(expRaw))) : null;
    const flag = (k) => ["1", "true", "yes"].includes(String(P.get(k) || "").toLowerCase());
    const live = (t) => !t.archived_at;
    const expiringIn = (n) => (t) => live(t) && t.renewal_in_days >= 0 && t.renewal_in_days <= n;
    const overdue = (t) => live(t) && t.renewal_in_days < 0;
    const unpaid = (t) => live(t) && t.balance > 0;
    let list = all.filter((t) => (status ? t.status_key === status : live(t)));
    if (expDays != null) list = list.filter(expiringIn(expDays));
    if (flag("overdue")) list = list.filter(overdue);
    if (flag("unpaid")) list = list.filter(unpaid);
    if (sector) list = list.filter((t) => t.business_type === sector);
    if (q) list = list.filter((t) => [t.shop_name, t.shop_code, t.owner_name, t.email].join(" ").toLowerCase().includes(q) || (digits.length >= 3 && String(t.phone || "").replace(/\D/g, "").includes(digits)));
    const sort = P.get("sort");
    if (sort === "renewal") list.sort((a, b) => a.renewal_in_days - b.renewal_in_days);
    else if (sort === "name") list.sort((a, b) => a.shop_name.localeCompare(b.shop_name));
    const counts = { all: all.filter(live).length, expiring_month: all.filter(expiringIn(toMonthEnd)).length, overdue: all.filter(overdue).length,
      unpaid: all.filter(unpaid).length, trial: all.filter((t) => t.status_key === "trial").length, suspended: all.filter((t) => t.status_key === "suspended").length,
      archived: all.filter((t) => !live(t)).length };
    if (P.get("format") === "csv") {
      const head = ["Shop code", "Shop", "Owner", "Phone", "Sector", "Plan", "Licence key", "Status", "Renewal date", "Days to renewal", "Last payment date", "Last payment (INR)", "Total paid (INR)", "Fee charged (INR)", "Balance (INR)", "Notes"];
      const rows = list.map((t) => [t.shop_code, t.shop_name, t.owner_name, t.phone, t.business_name, t.plan, "••••" + t.key_last4, t.status_key, t.renewal_date, t.renewal_in_days,
        t.last_payment?.on, t.last_payment?.amount, t.total_paid, t.fee, t.balance, t.notes]);
      await log("download shops CSV", null, `${list.length} shops${P.toString() ? " · " + P.toString().replace(/&?format=csv/, "") : ""}`);
      return new Response("﻿" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n"), { headers: {
        "content-type": "text/csv; charset=utf-8", "cache-control": "no-store", "content-disposition": `attachment; filename="onenode-shops-${today}.csv"` } });
    }
    const per = Math.min(200, Math.max(1, Math.floor(Number(P.get("per_page"))) || 50)), pages = Math.max(1, Math.ceil(list.length / per));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(P.get("page"))) || 1));
    return ok({ shops: list.slice((page - 1) * per, page * per), total: list.length, page, per_page: per, pages, counts, today, me: { name: me.name, role: me.role } });
  }

  // Add a shop by hand (phone or walk-in sale, no website request). Issues a key exactly like approval.
  if (path === "/api/admin/shops" && M === "POST") {
    if (!isSuper) return superOnly();
    const b = await body(request);
    const type = str(b.business_type, 20);
    if (!CATALOG[type]) return err(400, "Pick the type of business");
    const shop = str(b.shop_name, 80), owner = str(b.owner_name, 80), phone = str(b.phone, 20).replace(/[^\d+ ]/g, "");
    if (!shop) return err(400, "Enter the shop name");
    if (!owner) return err(400, "Enter the owner's name");
    if (phone.replace(/\D/g, "").length < 10) return err(400, "Enter a 10-digit phone number");
    const code = cleanCode(b.shop_code || shop);
    if (code.length < 3) return err(400, "Shop code needs at least 3 letters or numbers");
    if (await env.DB.prepare("SELECT 1 FROM tenants WHERE id=?").bind(code).first()) return err(400, "That shop code is taken");
    const trial = b.plan === "trial";
    const start = isYmd(b.licence_start) ? b.licence_start : indiaDay();
    const years = PLAN_YEARS.includes(Number(b.plan_years)) ? Number(b.plan_years) : 1;
    const trialDays = Math.min(90, Math.max(1, Math.floor(Number(b.trial_days)) || 14));
    const features = pickFeatures(type, b.features);
    const q = quote(type, features, years, await loadPrices(env));
    const end = isYmd(b.licence_end) ? b.licence_end : trial ? addDays(start, trialDays - 1) : addYears(start, years);
    if (end < start) return err(400, "The end date is before the start date");
    const fee = trial ? 0 : b.fee != null && b.fee !== "" && Number(b.fee) >= 0 ? Math.round(Number(b.fee)) : q.total;
    const plan = trial ? "trial" : str(b.plan, 40) || years + " yr";
    const key = newLicenceKey();
    try {
      await (await tenantInsert(env, key, { id: code, shop_name: shop, owner_name: owner, phone, email: str(b.email, 120) || null, address: str(b.address, 200) || null,
        business_type: type, features, licence_start: start, licence_end: end, fee, fee_detail: trial ? null : JSON.stringify({ ...q, agreed: fee }), plan, notes: str(b.notes, 1000) || null })).run();
    } catch { return err(400, "That shop code is taken"); }
    await log("add shop", code, `${shop} · ${CATALOG[type].name} · ${plan} · ${start} → ${end} · fee ${fee} · added by hand`);
    return ok({ shop_code: code, licence_key: key, licence_start: start, licence_end: end, features, fee, plan, quote: trial ? null : q });
  }

  // One shop's account: renewal date, key last 4, payments, devices, features.
  if ((m = path.match(/^\/api\/admin\/tenants\/([a-z0-9]+)$/)) && M === "GET") {
    const [shop] = await shopStats(env, m[1]);
    if (!shop) return err(404, "Shop not found");
    const [payments, devices, history] = await Promise.all([
      env.DB.prepare("SELECT * FROM tenant_payments WHERE tenant_id=? ORDER BY paid_on DESC, id DESC").bind(shop.shop_code).all(),
      env.DB.prepare("SELECT s.role, s.created_at, s.expires_at, u.name, u.username FROM sessions s LEFT JOIN users u ON u.id=s.user_id AND u.tenant_id=s.tenant_id WHERE s.tenant_id=? AND s.expires_at>? ORDER BY s.created_at DESC").bind(shop.shop_code, nowIso()).all(),
      env.DB.prepare("SELECT at, admin, action, detail FROM admin_log WHERE target=? ORDER BY id DESC LIMIT 30").bind(shop.shop_code).all(),
    ]);
    return ok({ shop, payments: payments.results, devices: devices.results, history: history.results,
      available_features: (CATALOG[shop.business_type]?.features || []).map(([id, name, core]) => ({ id, name, core, on: shop.features.includes(id) })), me: { name: me.name, role: me.role } });
  }

  // Edit details. Admins: name, owner, phone, email, address, notes. Sector (business type) and plan: super admin.
  if ((m = path.match(/^\/api\/admin\/tenants\/([a-z0-9]+)\/edit$/)) && M === "POST") {
    const t = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(m[1]).first();
    if (!t) return err(404, "Shop not found");
    if (t.archived_at) return err(400, "This shop is archived. Restore it first.");
    const b = await body(request), ch = {};
    if (b.shop_name !== undefined) { const v = str(b.shop_name, 80); if (!v) return err(400, "Enter the shop name"); ch.shop_name = v; }
    if (b.owner_name !== undefined) { const v = str(b.owner_name, 80); if (!v) return err(400, "Enter the owner's name"); ch.owner_name = v; }
    if (b.phone !== undefined) { const v = str(b.phone, 20).replace(/[^\d+ ]/g, ""); if (v.replace(/\D/g, "").length < 10) return err(400, "Enter a 10-digit phone number"); ch.phone = v; }
    if (b.email !== undefined) ch.email = str(b.email, 120) || null;
    if (b.address !== undefined) ch.address = str(b.address, 200) || null;
    if (b.notes !== undefined) ch.notes = str(b.notes, 1000) || null;
    if (b.plan !== undefined) ch.plan = str(b.plan, 40) || null;
    if (b.business_type !== undefined) {
      const v = str(b.business_type, 20);
      if (!CATALOG[v]) return err(400, "Unknown business type");
      ch.business_type = v;
      if (v !== t.business_type) ch.features = JSON.stringify(pickFeatures(v, JSON.parse(t.features || "[]")));
    }
    const same = (x, y) => (x === "" ? null : x ?? null) === (y === "" ? null : y ?? null); // "" and NULL both mean empty
    for (const k of Object.keys(ch)) if (same(ch[k], t[k])) delete ch[k];
    if (!isSuper && ("business_type" in ch || "plan" in ch)) return err(403, "Only the super admin can change the business type or plan");
    const keys = Object.keys(ch);
    if (!keys.length) return ok({ changed: [] });
    await env.DB.prepare(`UPDATE tenants SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`).bind(...keys.map((k) => ch[k]), t.id).run();
    await log("edit shop", t.id, keys.filter((k) => k !== "features").map((k) => k === "notes" ? "notes" : `${k}: ${t[k] ?? "—"} → ${ch[k] ?? "—"}`).join(" · ") + ("features" in ch ? " · features trimmed to the new type" : ""));
    return ok({ changed: keys });
  }

  // Payments from a shop to One Node. Admin and super admin can record one; it can renew the licence too.
  if ((m = path.match(/^\/api\/admin\/tenants\/([a-z0-9]+)\/payments$/))) {
    const t = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(m[1]).first();
    if (!t) return err(404, "Shop not found");
    if (M === "GET") return ok({ payments: (await env.DB.prepare("SELECT * FROM tenant_payments WHERE tenant_id=? ORDER BY paid_on DESC, id DESC").bind(t.id).all()).results });
    if (M !== "POST") return err(404, "Not found");
    if (t.archived_at) return err(400, "This shop is archived. Restore it first.");
    const b = await body(request), today = indiaDay();
    const amount = money(b.amount);
    if (!(amount > 0) || amount > 1000000) return err(400, "Enter the amount received in rupees");
    const mode = str(b.mode, 10).toLowerCase();
    if (!PAY_MODES.includes(mode)) return err(400, "Pick how they paid: cash, UPI, bank or card");
    const paidOn = b.paid_on ? (isYmd(b.paid_on) ? b.paid_on : null) : today;
    if (!paidOn) return err(400, "Check the payment date");
    if (paidOn > today) return err(400, "The payment date is in the future");
    let newEnd = null;
    const years = Number(b.extend_years) || 0;
    if (isYmd(b.licence_end) && b.licence_end !== t.licence_end) {
      if (!isSuper) return err(403, "Only the super admin can set an exact end date. Renew by whole years instead.");
      newEnd = b.licence_end;
    } else if (years) {
      if (!PLAN_YEARS.includes(years)) return err(400, "Renew by 1, 2 or 3 years");
      newEnd = addYears(addDays(t.licence_end > today ? t.licence_end : today, 1), years);
    }
    const from = isYmd(b.period_from) ? b.period_from : newEnd ? addDays(t.licence_end > today ? t.licence_end : today, 1) : null;
    const to = isYmd(b.period_to) ? b.period_to : newEnd;
    if (from && to && to < from) return err(400, "The period ends before it starts");
    // A renewal is a new charge paid at once, so by default it is added to the fee too and the balance stays the same.
    const addToFee = b.add_to_fee != null ? !!b.add_to_fee : !!newEnd;
    const ref = str(b.reference, 60) || null, note = str(b.note, 300) || null;
    const stmts = [env.DB.prepare("INSERT INTO tenant_payments (tenant_id, amount, mode, reference, paid_on, period_from, period_to, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(t.id, amount, mode, ref, paidOn, from, to, note, me.name, nowIso())];
    if (newEnd) stmts.push(env.DB.prepare("UPDATE tenants SET licence_end=? WHERE id=?").bind(newEnd, t.id));
    if (addToFee) stmts.push(env.DB.prepare("UPDATE tenants SET fee=COALESCE(fee,0)+? WHERE id=?").bind(amount, t.id));
    const res = await env.DB.batch(stmts);
    await log("record payment", t.id, `₹${amount} ${mode.toUpperCase()}${ref ? " ref " + ref : ""} on ${paidOn}${from || to ? ` · for ${from || "?"} → ${to || "?"}` : ""}${newEnd ? ` · licence ${t.licence_end} → ${newEnd}` : ""}${addToFee ? " · added to fee" : ""}`);
    const [shop] = await shopStats(env, t.id);
    return ok({ payment_id: res[0].meta.last_row_id, licence_end: shop.renewal_date, fee: shop.fee, total_paid: shop.total_paid, balance: shop.balance });
  }

  // Archive (soft delete) and restore; permanent delete only for archived shops. Super admin only.
  if ((m = path.match(/^\/api\/admin\/tenants\/([a-z0-9]+)\/(archive|restore|delete)$/)) && M === "POST") {
    if (!isSuper) return superOnly();
    const t = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(m[1]).first();
    if (!t) return err(404, "Shop not found");
    const b = await body(request), act = m[2];
    if (act === "archive") {
      if (t.archived_at) return err(400, "This shop is already archived");
      const at = nowIso();
      const r = await env.DB.batch([env.DB.prepare("UPDATE tenants SET archived_at=? WHERE id=?").bind(at, t.id), env.DB.prepare("DELETE FROM sessions WHERE tenant_id=?").bind(t.id)]);
      await log("archive shop", t.id, `${t.shop_name}${b.reason ? " — " + str(b.reason, 100) : ""} · ${r[1].meta.changes} device(s) signed out`);
      return ok({ archived_at: at });
    }
    if (act === "restore") {
      if (!t.archived_at) return err(400, "This shop isn't archived");
      await env.DB.prepare("UPDATE tenants SET archived_at=NULL WHERE id=?").bind(t.id).run();
      await log("restore shop", t.id, t.shop_name);
      return ok({ restored: true });
    }
    if (!t.archived_at) return err(400, "Archive the shop first. Only archived shops can be deleted for ever.");
    if (str(b.confirm_name, 80).toLowerCase() !== String(t.shop_name).trim().toLowerCase()) return err(400, "Type the shop name exactly to confirm");
    const tables = await tenantTables(env);
    const [bills, paid] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS n FROM bills WHERE tenant_id=?").bind(t.id).first(),
      env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS amt FROM tenant_payments WHERE tenant_id=?").bind(t.id).first(),
    ]);
    await env.DB.batch([...tables.map((n) => env.DB.prepare(`DELETE FROM ${n} WHERE tenant_id=?`).bind(t.id)),
      env.DB.prepare("UPDATE requests SET tenant_id=NULL WHERE tenant_id=?").bind(t.id),
      env.DB.prepare("DELETE FROM tenants WHERE id=?").bind(t.id)]);
    await log("delete shop for ever", t.id, `${t.shop_name} (${t.business_type}, key …${t.key_last4}) · ${bills.n} bills and ${paid.n} payment(s) of ₹${money(paid.amt)} removed`);
    return ok({ deleted: t.id });
  }

  if ((m = path.match(/^\/api\/admin\/tenants\/([a-z0-9]+)\/report$/)) && M === "GET") {
    const t = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(m[1]).first();
    if (!t) return err(404, "Shop not found");
    const today = indiaDay(), d30 = addDays(today, -29), T = t.id;
    const q1 = (sql, ...a) => env.DB.prepare(sql).bind(...a).first();
    const qa = (sql, ...a) => env.DB.prepare(sql).bind(...a).all().then((r) => r.results);
    const [series, top, modes, users, counts, firstLast, req, devices, closes, recent] = await Promise.all([
      qa("SELECT day, COUNT(*) AS bills, SUM(total) AS sales FROM bills WHERE tenant_id=? AND status='paid' AND day>=? GROUP BY day", T, d30),
      qa("SELECT l.name, SUM(l.qty) AS qty, SUM(l.qty*l.price) AS amount FROM bill_lines l JOIN bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id WHERE l.tenant_id=? AND b.status='paid' AND b.day>=? GROUP BY l.name ORDER BY amount DESC LIMIT 8", T, d30),
      qa("SELECT pay_mode, COUNT(*) AS bills, SUM(total) AS amount FROM bills WHERE tenant_id=? AND status='paid' AND day>=? GROUP BY pay_mode", T, d30),
      qa("SELECT u.name, u.username, u.role, u.active, u.created_at, u.last_login, (SELECT MAX(created_at) FROM sessions s WHERE s.tenant_id=u.tenant_id AND s.user_id=u.id) AS last_session FROM users u WHERE u.tenant_id=? ORDER BY u.role DESC, u.name", T),
      q1(`SELECT (SELECT COUNT(*) FROM items WHERE tenant_id=?1 AND active=1) AS items, (SELECT COUNT(*) FROM tables WHERE tenant_id=?1 AND active=1) AS tables,
          (SELECT COUNT(*) FROM customers WHERE tenant_id=?1 AND active=1) AS customers, (SELECT COUNT(*) FROM members WHERE tenant_id=?1 AND active=1) AS members,
          (SELECT COUNT(*) FROM bills WHERE tenant_id=?1) AS bill_rows, (SELECT COUNT(*) FROM bill_lines WHERE tenant_id=?1) AS line_rows,
          (SELECT COUNT(*) FROM bills WHERE tenant_id=?1 AND status='cancelled') AS cancelled, (SELECT COUNT(*) FROM bills WHERE tenant_id=?1 AND status='open') AS open_bills,
          (SELECT COUNT(*) FROM qr_orders WHERE tenant_id=?1) AS qr_orders, (SELECT COUNT(*) FROM web_orders WHERE tenant_id=?1) AS web_orders,
          (SELECT COALESCE(SUM(amount),0) FROM credit_entries WHERE tenant_id=?1) AS credit_due, (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE tenant_id=?1 AND deleted=0 AND day>=?2) AS expenses_30d`, T, d30),
      q1("SELECT MIN(COALESCE(paid_at, created_at)) AS first_bill, MAX(COALESCE(paid_at, created_at)) AS last_bill, COUNT(*) AS bills, COALESCE(SUM(total),0) AS sales FROM bills WHERE tenant_id=? AND status='paid'", T),
      t.request_id ? q1("SELECT id, created_at, plan_years, quote_total, notes FROM requests WHERE id=?", t.request_id) : null,
      q1("SELECT COUNT(*) AS n FROM sessions WHERE tenant_id=? AND expires_at>?", T, nowIso()),
      q1("SELECT COUNT(*) AS n, MAX(day) AS last FROM day_closes WHERE tenant_id=?", T),
      qa("SELECT at, admin, action, detail FROM admin_log WHERE target=? ORDER BY id DESC LIMIT 15", T),
    ]);
    const [acct] = await shopStats(env, T);
    const payments = await qa("SELECT * FROM tenant_payments WHERE tenant_id=? ORDER BY paid_on DESC, id DESC", T);
    const map = Object.fromEntries(series.map((d) => [d.day, d]));
    const days = [];
    for (let d = d30; d <= today; d = addDays(d, 1)) days.push({ day: d, bills: map[d]?.bills || 0, sales: money(map[d]?.sales || 0) });
    const s30 = days.reduce((a, d) => a + d.sales, 0), b30 = days.reduce((a, d) => a + d.bills, 0);
    // Rough storage: rows × typical row size. Good enough to see who's growing fast.
    const approxKB = Math.round(((counts.bill_rows || 0) * 0.35 + (counts.line_rows || 0) * 0.2 + (counts.items || 0) * 0.2) * 10) / 10;
    return ok({ shop: { ...publicProfile(t), status: t.status, created_at: t.created_at, activated_at: t.activated_at, email: t.email, notes: t.notes, key_saved: !!t.key_enc },
      request: req, usage: { days, sales_30d: money(s30), bills_30d: b30, avg_bill: b30 ? Math.round(s30 / b30) : 0, today: days[days.length - 1],
        all_time: { bills: firstLast.bills, sales: money(firstLast.sales), first_bill: firstLast.first_bill, last_bill: firstLast.last_bill },
        top, modes, counts: { ...counts, credit_due: money(counts.credit_due), expenses_30d: money(counts.expenses_30d) }, devices: devices.n,
        day_closes: closes.n, last_close: closes.last, storage_kb: approxKB },
      account: { plan: acct.plan, status_key: acct.status_key, archived_at: acct.archived_at, renewal_date: acct.renewal_date, renewal_in_days: acct.renewal_in_days,
        fee: acct.fee, total_paid: acct.total_paid, balance: acct.balance, last_payment: acct.last_payment, payments },
      users, history: recent, me: { name: me.name, role: me.role } });
  }
  if ((m = path.match(/^\/api\/admin\/tenants\/([a-z0-9]+)\/key$/)) && M === "GET") {
    if (!isSuper) return superOnly();
    const t = await env.DB.prepare("SELECT id, key_enc FROM tenants WHERE id=?").bind(m[1]).first();
    if (!t) return err(404, "Shop not found");
    if (!env.KEY_SECRET) return err(400, "Key lookup is off. Add a KEY_SECRET secret in Cloudflare (any long random text), then make a new key for this shop.");
    const key = await openKey(env, t.key_enc);
    if (!key) return err(400, "This key was made before key lookup was turned on. Make a new key to be able to see it later.");
    await log("view licence key", t.id, null);
    return ok({ licence_key: key });
  }
  if ((m = path.match(/^\/api\/admin\/tenants\/([a-z0-9]+)\/(extend|pause|resume|new-key|features|notes|logout-devices)$/)) && M === "POST") {
    const t = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(m[1]).first();
    if (!t) return err(404, "Shop not found");
    const b = await body(request);
    const act = m[2];
    if (!isSuper && !["pause", "resume", "notes"].includes(act)) return superOnly();
    if (t.archived_at && act !== "notes") return err(400, "This shop is archived. Restore it first.");
    if (act === "notes") {
      await env.DB.prepare("UPDATE tenants SET notes=? WHERE id=?").bind(str(b.notes, 1000) || null, t.id).run();
      await log("edit notes", t.id, null);
      return ok({ ok: true });
    }
    if (act === "extend") {
      const years = Number(b.years) || 0;
      const end = isYmd(b.licence_end) ? b.licence_end : years > 0 ? addYears(addDays(t.licence_end > indiaDay() ? t.licence_end : indiaDay(), 1), years) : null;
      if (!end) return err(400, "Give the number of years or a new end date");
      const sets = ["licence_end=?"], vals = [end];
      if (b.add_fee != null && Number(b.add_fee) > 0) { sets.push("fee=COALESCE(fee,0)+?"); vals.push(Math.round(Number(b.add_fee))); }
      await env.DB.prepare(`UPDATE tenants SET ${sets.join(",")} WHERE id=?`).bind(...vals, t.id).run();
      await log("change licence end", t.id, `${t.licence_end} → ${end}${b.add_fee ? " · renewal fee " + Math.round(Number(b.add_fee)) : ""}`);
      return ok({ licence_end: end });
    }
    if (act === "pause" || act === "resume") {
      await env.DB.prepare("UPDATE tenants SET status=? WHERE id=?").bind(act === "pause" ? "paused" : "active", t.id).run();
      await log(act === "pause" ? "pause shop" : "resume shop", t.id, str(b.reason, 100) || null);
      return ok({ status: act === "pause" ? "paused" : "active" });
    }
    if (act === "features") {
      const allowed = CATALOG[t.business_type].features.map((f) => f[0]);
      const core = CATALOG[t.business_type].features.filter((f) => f[2]).map((f) => f[0]);
      const features = [...new Set([...core, ...(b.features || []).filter((f) => allowed.includes(f))])];
      const old = JSON.parse(t.features || "[]");
      const sets = ["features=?"], vals = [JSON.stringify(features)];
      if (b.add_fee != null && Number(b.add_fee) > 0) { sets.push("fee=COALESCE(fee,0)+?"); vals.push(Math.round(Number(b.add_fee))); }
      await env.DB.prepare(`UPDATE tenants SET ${sets.join(",")} WHERE id=?`).bind(...vals, t.id).run();
      const added = features.filter((f) => !old.includes(f)), removed = old.filter((f) => !features.includes(f));
      await log("change features", t.id, [added.length ? "+" + added.join(", +") : "", removed.length ? "−" + removed.join(", −") : "", b.add_fee ? "fee +" + Math.round(Number(b.add_fee)) : ""].filter(Boolean).join(" · ") || "no change");
      return ok({ features });
    }
    if (act === "logout-devices") {
      const r = await env.DB.prepare("DELETE FROM sessions WHERE tenant_id=?").bind(t.id).run();
      await log("sign out all devices", t.id, `${r.meta.changes} device(s)`);
      return ok({ signed_out: r.meta.changes });
    }
    // new-key: the old key stops working; devices already signed in stay signed in.
    const key = newLicenceKey();
    await env.DB.prepare("UPDATE tenants SET key_hash=?, key_last4=?, key_enc=? WHERE id=?").bind(await keyHash(key), key.slice(-4), await sealKey(env, key), t.id).run();
    await log("make new licence key", t.id, `old key …${t.key_last4} stopped working`);
    return ok({ licence_key: key });
  }

  // ---- team (super admin only)
  if (path === "/api/admin/admins" && M === "GET") {
    if (!isSuper) return superOnly();
    const { results } = await env.DB.prepare("SELECT id, username, name, role, active, created_at, last_login FROM admins ORDER BY role DESC, name").all();
    return ok({ admins: results });
  }
  if (path === "/api/admin/admins" && M === "POST") {
    if (!isSuper) return superOnly();
    const b = await body(request);
    const role = b.role === "super" ? "super" : "admin";
    if (b.id) {
      const a = await env.DB.prepare("SELECT * FROM admins WHERE id=?").bind(Number(b.id)).first();
      if (!a) return err(404, "Login not found");
      if (me.id === a.id && (b.active === false || role !== a.role)) return err(400, "You can't turn off or lower your own login");
      const sets = ["name=?", "role=?", "active=?"], vals = [str(b.name, 60) || a.name, role, b.active === false ? 0 : 1];
      if (b.password) {
        if (String(b.password).length < 8) return err(400, "Use at least 8 characters for an admin password");
        const { hash, salt } = await hashPassword(String(b.password)); sets.push("pass_hash=?", "salt=?"); vals.push(hash, salt);
      }
      await env.DB.prepare(`UPDATE admins SET ${sets.join(",")} WHERE id=?`).bind(...vals, a.id).run();
      if (b.active === false || b.password) await env.DB.prepare("DELETE FROM sessions WHERE tenant_id='__admin' AND user_id=?").bind(a.id).run();
      await log("change admin login", a.username, `${role}${b.active === false ? ", turned off" : ""}${b.password ? ", new password" : ""}`);
      return ok({ id: a.id });
    }
    const username = str(b.username, 30).toLowerCase().replace(/[^a-z0-9._]/g, "");
    if (username.length < 3) return err(400, "Username needs at least 3 letters");
    if (String(b.password || "").length < 8) return err(400, "Use at least 8 characters for an admin password");
    const { hash, salt } = await hashPassword(String(b.password));
    try {
      await env.DB.prepare("INSERT INTO admins (username, name, role, pass_hash, salt, created_at) VALUES (?,?,?,?,?,?)").bind(username, str(b.name, 60) || username, role, hash, salt, nowIso()).run();
    } catch { return err(400, "That username is taken"); }
    await log("add admin login", username, role);
    return ok({ ok: true });
  }
  if (path === "/api/admin/log" && M === "GET") {
    if (!isSuper) return superOnly();
    const who = str(url.searchParams.get("admin"), 60);
    const { results } = await env.DB.prepare("SELECT * FROM admin_log WHERE (?='' OR admin=?) ORDER BY id DESC LIMIT 300").bind(who, who).all();
    return ok({ log: results });
  }
  return err(404, "Not found");
}

// ---------------------------------------------------------------- app API
async function appApi(path, request, env) {
  const ip = clientIp(request);

  // Step 1 on a new device: enter the licence key.
  if (path === "/api/app/activate" && request.method === "POST") {
    if (await tooManyAttempts(env, ip, "key")) return err(429, "Too many wrong keys. Try again in 15 minutes.");
    const b = await body(request);
    const t = await env.DB.prepare("SELECT * FROM tenants WHERE key_hash=?").bind(await keyHash(b.key)).first();
    if (!t) { await recordFailure(env, ip, "key"); return err(404, "That licence key isn't valid. Check it and try again."); }
    if (t.archived_at) return err(403, "This shop's licence was closed. Contact One Node.");
    const owner = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE tenant_id=?").bind(t.id).first();
    return ok({ profile: publicProfile(t), needs_owner: (owner?.n || 0) === 0 });
  }
  // Step 2, first time only: the owner chooses a username and password.
  if (path === "/api/app/setup-owner" && request.method === "POST") {
    const b = await body(request);
    const t = await env.DB.prepare("SELECT * FROM tenants WHERE key_hash=?").bind(await keyHash(b.key)).first();
    if (!t) return err(404, "That licence key isn't valid");
    if (t.archived_at) return err(403, "This shop's licence was closed. Contact One Node.");
    const has = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE tenant_id=?").bind(t.id).first();
    if ((has?.n || 0) > 0) return err(400, "This shop is already set up. Sign in instead.");
    const username = str(b.username, 30).toLowerCase().replace(/[^a-z0-9._]/g, "") || "owner";
    const password = String(b.password || "");
    if (password.length < 6) return err(400, "Use at least 6 characters for the password");
    const { hash, salt } = await hashPassword(password);
    const r = await env.DB.prepare("INSERT INTO users (tenant_id, username, name, role, pass_hash, salt, created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(t.id, username, t.owner_name, "owner", hash, salt, nowIso()).run();
    await env.DB.prepare("UPDATE tenants SET activated_at=COALESCE(activated_at, ?) WHERE id=?").bind(nowIso(), t.id).run();
    return ok({ token: await newSession(env, t.id, r.meta.last_row_id, "owner"), profile: publicProfile(t) });
  }
  // Sign in on a device that already knows its shop code.
  if (path === "/api/app/login" && request.method === "POST") {
    if (await tooManyAttempts(env, ip, "login")) return err(429, "Too many tries. Wait 15 minutes.");
    const b = await body(request);
    const u = await env.DB.prepare("SELECT * FROM users WHERE tenant_id=? AND username=? AND active=1")
      .bind(str(b.shop_code, 30).toLowerCase(), str(b.username, 30).toLowerCase()).first();
    const good = u && safeEqual((await hashPassword(String(b.password || ""), u.salt)).hash, u.pass_hash);
    if (!good) { await recordFailure(env, ip, "login"); return err(401, "Wrong username or password"); }
    if ((await env.DB.prepare("SELECT archived_at FROM tenants WHERE id=?").bind(u.tenant_id).first())?.archived_at) return err(403, "This shop's licence was closed. Contact One Node.");
    await env.DB.prepare("UPDATE users SET last_login=? WHERE id=?").bind(nowIso(), u.id).run();
    return ok({ token: await newSession(env, u.tenant_id, u.id, u.role) });
  }

  // Everything below needs a signed-in shop user.
  const s = await readSession(env, request);
  if (!s || s.tenant_id === "__admin") return err(401, "Sign in again");
  const T = s.tenant_id; // the ONLY tenant this request may touch
  const t = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(T).first();
  if (!t || t.archived_at) return err(401, "Sign in again");
  const lic = licenceState(t);
  const isOwner = s.role === "owner";
  // After the licence ends (or while paused) the shop can still see and export its bills,
  // but cannot make new bills or change anything.
  if (request.method !== "GET" && lic.state !== "active" && path !== "/api/app/logout") {
    return err(403, lic.state === "expired" ? "Your licence has ended. Contact One Node to renew." :
      lic.state === "paused" ? "This shop is paused. Contact One Node." : "Your licence hasn't started yet.", { licence: lic });
  }

  if (path === "/api/app/boot" && request.method === "GET") {
    const day = indiaDay();
    const [items, sum, me, settings, cnt] = await Promise.all([
      env.DB.prepare("SELECT id, name, category, price, stock, low_stock, barcode, unit FROM items WHERE tenant_id=? AND active=1 ORDER BY category, sort, name").bind(T).all(),
      daySummary(env, T, day),
      env.DB.prepare("SELECT id, username, name, role FROM users WHERE tenant_id=? AND id=?").bind(T, s.user_id).first(),
      env.DB.prepare("SELECT key, value FROM settings WHERE tenant_id=?").bind(T).all(),
      env.DB.prepare("SELECT (SELECT COUNT(*) FROM tables WHERE tenant_id=?1 AND active=1) AS tables, (SELECT COUNT(*) FROM users WHERE tenant_id=?1 AND role='cashier' AND active=1) AS cashiers").bind(T).first(),
    ]);
    return ok({ profile: publicProfile(t), me, items: items.results, today: sum,
      settings: Object.fromEntries(settings.results.map((r) => [r.key, r.value])), has_tables: cnt.tables > 0, has_staff: cnt.cashiers > 0 });
  }
  if (path === "/api/app/logout" && request.method === "POST") {
    const h = request.headers.get("authorization") || "";
    await env.DB.prepare("DELETE FROM sessions WHERE token=? AND tenant_id=?").bind(h.slice(7), T).run();
    return ok({ ok: true });
  }

  // ---- menu (owner only)
  if (path === "/api/app/items" && request.method === "POST") {
    if (!isOwner) return err(403, "Only the owner can change the menu");
    const b = await body(request);
    const name = str(b.name, 60), category = str(b.category, 40) || "General", price = money(b.price);
    if (!name) return err(400, "Enter the item name");
    if (!(price >= 1)) return err(400, "Selling price must be at least ₹1");
    const barcode = has(t, "barcode") ? str(b.barcode, 40).replace(/\s/g, "") || null : null;
    if (barcode) {
      const dup = await env.DB.prepare("SELECT id, name FROM items WHERE tenant_id=? AND barcode=? AND active=1 AND id!=?").bind(T, barcode, Number(b.id) || 0).first();
      if (dup) return err(400, `That barcode is already on ${dup.name}`);
    }
    const track = has(t, "stock") && b.track_stock;
    const low = track && b.low_stock !== "" && b.low_stock != null ? Math.max(0, Number(b.low_stock) || 0) : null;
    const unit = str(b.unit, 10);
    if (b.id) {
      const cur = await env.DB.prepare("SELECT * FROM items WHERE id=? AND tenant_id=? AND active=1").bind(Number(b.id), T).first();
      if (!cur) return err(404, "Item not found");
      // Turning tracking on starts from the count given; turning it off forgets the count.
      const stock = !has(t, "stock") ? cur.stock : track ? (cur.stock ?? Math.max(0, Number(b.stock) || 0)) : null;
      await env.DB.prepare("UPDATE items SET name=?, category=?, price=?, barcode=?, stock=?, low_stock=?, unit=? WHERE id=? AND tenant_id=?")
        .bind(name, category, price, has(t, "barcode") ? barcode : cur.barcode, stock, has(t, "stock") ? low : cur.low_stock, unit, cur.id, T).run();
      if (track && cur.stock == null && stock) await env.DB.prepare("INSERT INTO stock_moves (tenant_id, item_id, at, change, reason, user_id, note) VALUES (?,?,?,?,?,?,?)").bind(T, cur.id, nowIso(), stock, "adjust", s.user_id, "Opening stock").run();
      return ok({ id: cur.id });
    }
    const stock = track ? Math.max(0, Number(b.stock) || 0) : null;
    const r = await env.DB.prepare("INSERT INTO items (tenant_id, name, category, price, barcode, stock, low_stock, unit) VALUES (?,?,?,?,?,?,?,?)").bind(T, name, category, price, barcode, stock, low, unit).run();
    if (stock) await env.DB.prepare("INSERT INTO stock_moves (tenant_id, item_id, at, change, reason, user_id, note) VALUES (?,?,?,?,?,?,?)").bind(T, r.meta.last_row_id, nowIso(), stock, "adjust", s.user_id, "Opening stock").run();
    return ok({ id: r.meta.last_row_id });
  }
  let m = path.match(/^\/api\/app\/items\/(\d+)\/delete$/);
  if (m && request.method === "POST") {
    if (!isOwner) return err(403, "Only the owner can change the menu");
    await env.DB.prepare("UPDATE items SET active=0 WHERE id=? AND tenant_id=?").bind(Number(m[1]), T).run();
    return ok({ ok: true });
  }

  // ---- bills
  if (path === "/api/app/bills" && request.method === "POST") {
    const b = await body(request);
    const p = await priceLines(env, T, b.lines);
    if (p.error) return err(400, p.error);
    const r = await createPaidBill(env, T, t, s, isOwner, p.lines, b);
    return r.error ? err(r.status || 400, r.error) : ok(r);
  }
  if (path === "/api/app/bills" && request.method === "GET") {
    const url = new URL(request.url);
    const day = isYmd(url.searchParams.get("day")) ? url.searchParams.get("day") : indiaDay();
    const { results: bills } = await env.DB.prepare("SELECT b.*, u.name AS billed_by, c.name AS customer_name, mb.name AS member_name FROM bills b LEFT JOIN users u ON u.id=b.user_id AND u.tenant_id=b.tenant_id LEFT JOIN customers c ON c.id=b.customer_id AND c.tenant_id=b.tenant_id LEFT JOIN members mb ON mb.id=b.member_id AND mb.tenant_id=b.tenant_id WHERE b.tenant_id=? AND b.day=? ORDER BY b.number DESC").bind(T, day).all();
    const { results: lines } = await env.DB.prepare("SELECT l.id, l.bill_id, l.item_id, l.name, l.qty, l.price, l.kot, l.note FROM bill_lines l JOIN bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id WHERE l.tenant_id=? AND b.day=?").bind(T, day).all();
    const byBill = {};
    for (const l of lines) (byBill[l.bill_id] ||= []).push(l);
    return ok({ day, today: indiaDay(), bills: bills.map((b) => ({ ...b, lines: byBill[b.id] || [] })) });
  }
  m = path.match(/^\/api\/app\/bills\/(\d+)\/cancel$/);
  if (m && request.method === "POST") {
    const b = await body(request);
    if (!(await ownerOk(env, T, b.owner_password))) return err(403, "Wrong owner password");
    const bill = await billWithLines(env, T, Number(m[1]));
    const r = await env.DB.prepare("UPDATE bills SET status='cancelled', cancel_reason=? WHERE id=? AND tenant_id=? AND (status='open' OR (status='paid' AND day=?))")
      .bind(str(b.reason, 80) || "Cancelled", Number(m[1]), T, indiaDay()).run();
    if (!r.meta.changes) return err(400, "Only running bills and today's paid bills can be cancelled");
    const after = [];
    if (bill.status === "paid") {
      after.push(...await stockStmts(env, T, t, bill.lines.map((l) => ({ item_id: l.item_id, qty: -l.qty })), "cancel", bill.id, s.user_id));
      if (bill.pay_mode === "credit" && bill.customer_id) after.push(env.DB.prepare("INSERT INTO credit_entries (tenant_id, customer_id, at, day, amount, bill_id, note, user_id) VALUES (?,?,?,?,?,?,?,?)")
        .bind(T, bill.customer_id, nowIso(), indiaDay(), -bill.total, bill.id, "Bill #" + bill.number + " cancelled", s.user_id));
    }
    if (after.length) await env.DB.batch(after);
    return ok({ ok: true });
  }

  const s2 = await stage2Api(path, request, env, { T, t, s, isOwner });
  if (s2) return s2;
  const s3 = await stage3Api(path, request, env, { T, t, s, isOwner });
  if (s3) return s3;

  // ---- staff (owner only, needs the "staff" feature)
  if (path === "/api/app/staff" && request.method === "GET") {
    if (!isOwner) return err(403, "Only the owner can see staff");
    const { results } = await env.DB.prepare("SELECT id, username, name, role, active FROM users WHERE tenant_id=? ORDER BY role DESC, name").bind(T).all();
    return ok({ staff: results });
  }
  if (path === "/api/app/staff" && request.method === "POST") {
    if (!isOwner) return err(403, "Only the owner can add staff");
    if (!JSON.parse(t.features).includes("staff")) return err(403, "Cashier logins aren't part of your licence. Contact One Node to add them.");
    const b = await body(request);
    const username = str(b.username, 30).toLowerCase().replace(/[^a-z0-9._]/g, "");
    if (username.length < 3) return err(400, "Username needs at least 3 letters");
    if (String(b.password || "").length < 6) return err(400, "Use at least 6 characters for the password");
    const { hash, salt } = await hashPassword(String(b.password));
    try {
      await env.DB.prepare("INSERT INTO users (tenant_id, username, name, role, pass_hash, salt, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(T, username, str(b.name, 60) || username, "cashier", hash, salt, nowIso()).run();
    } catch { return err(400, "That username is taken in your shop"); }
    return ok({ ok: true });
  }

  // ---- settings the owner may change (not the locked profile)
  if (path === "/api/app/settings" && request.method === "POST") {
    if (!isOwner) return err(403, "Only the owner can change settings");
    const b = await body(request);
    const allowed = { upi_id: 60, parcel_charge: 6, bill_footer: 120, bill_header: 160, print_width: 2, auto_print: 3, kot_print: 3, delivery: 3, staff_names: 200, services_note: 120 };
    const stmts = [];
    for (const [k, max] of Object.entries(allowed)) if (k in b) stmts.push(env.DB.prepare("INSERT INTO settings (tenant_id, key, value) VALUES (?,?,?) ON CONFLICT(tenant_id, key) DO UPDATE SET value=excluded.value").bind(T, k, str(b[k], max)));
    if (stmts.length) await env.DB.batch(stmts);
    return ok({ ok: true });
  }
  return err(404, "Not found");
}

// ---------------------------------------------------------------- entry
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (path.startsWith("/api/public/")) return await publicApi(path, request, env);
      if (path.startsWith("/api/admin/")) return await adminApi(path, request, env);
      if (path.startsWith("/api/app/")) return await appApi(path, request, env);
      if (path.startsWith("/api/qr/")) return await qrApi(path, request, env);
      if (path.startsWith("/api/shop/")) return await shopApi(path, request, env);
      if (path.startsWith("/api/")) return err(404, "Not found");
      // Friendly page addresses.
      if (path === "/app") return env.ASSETS.fetch(new Request(new URL("/app", url), request));
      if (/^\/q\/[a-z0-9-]+\/[a-f0-9]+$/.test(path)) return env.ASSETS.fetch(new Request(new URL("/qr", url), request));
      if (/^\/o\/[a-z0-9-]+\/[a-f0-9]+$/.test(path)) return env.ASSETS.fetch(new Request(new URL("/order", url), request));
      if (path === "/kitchen") return env.ASSETS.fetch(new Request(new URL("/app", url), request));
      if (path === "/admin") return env.ASSETS.fetch(new Request(new URL("/admin", url), request));
      return env.ASSETS.fetch(request);
    } catch (e) {
      console.error(e);
      return err(500, "Something went wrong. Try again.");
    }
  },
};

export { CATALOG, DEFAULT_PRICES, quote, licenceState, addYears, indiaDay, newLicenceKey, normaliseKey };
