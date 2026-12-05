"""Builds the static sector pages (public/for/*.html), the policy placeholders and sitemap.xml.

Run from the repo root:  python3 tools/build_site_pages.py
Edit the SECTORS data below, then run again. The pages are plain HTML; site.css and site.js do the rest.
"""
import html, json, pathlib, urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
PUB = ROOT / "public"
# TODO(domain): switch to the final domain when it is bought. Used only in sitemap.xml and robots.txt.
HOST = "https://onenode.onenode-technologies-admin.workers.dev"
E = html.escape


def nav():
    return """<a class="vh" href="#main">Skip to content</a>
<nav class="nav" aria-label="Main"><div class="wrap">
  <a class="logo" href="/"><img src="/icon-192.png" alt="" width="32" height="32">One Node</a>
  <span class="sp"></span>
  <a class="nl hide-sm" href="/#sectors">All businesses</a>
  <a class="nl hide-sm" href="/#plan">Pricing</a>
  <a class="btn pri" href="#demo" style="padding:9px 14px;min-height:40px">Book a demo</a>
</div></nav>"""

def footer():
    return """<footer class="sitef"><div class="wrap">
  <div><b>OneNode Technologies</b> · Built to keep you moving.<br>Nanganallur, Chennai · <a href="tel:+919500036871">+91 95000 36871</a> · <a href="mailto:onenode.technologies.admin@gmail.com">onenode.technologies.admin@gmail.com</a></div>
  <nav aria-label="Footer"><a href="/">Home</a><a href="/#sectors">Businesses</a><a href="/#plan">Pricing</a><a href="/app">Open your POS</a></nav>
  <div class="lg"><span>© 2026 OneNode Technologies</span><nav aria-label="Policies"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/refund">Refunds</a></nav></div>
</div></footer>"""

HEAD = """<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta name="theme-color" content="#0B1430">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:type" content="website">
<meta property="og:image" content="/icon-512.png">
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/site.css">
{extra}</head>
<body class="sub">
"""

# ------------------------------------------------------------------ sample screens (made-up sample data)
def tabs(names, on):
    return '<div class="tabs">' + "".join(f'<span class="{"on" if n == on else ""}">{E(n)}</span>' for n in names) + "</div>"

def pos(title, tab_names, on, left, right):
    return (f'<div class="pos" role="img" aria-label="Sample One Node screen for {E(title)}">'
            f'<div class="bar"><b>{E(title)}</b><span class="dot">● Online</span></div>{tabs(tab_names, on)}'
            f'<div class="body"><div class="card">{left}</div><div class="card">{right}</div></div></div>')

def table(head, rows, right_cols=()):
    th = "".join(f'<th class="{"r" if i in right_cols else ""}">{E(h)}</th>' for i, h in enumerate(head))
    tr = "".join("<tr>" + "".join(f'<td class="{"r" if i in right_cols else ""}">{c}</td>' for i, c in enumerate(r)) + "</tr>" for r in rows)
    return f"<table><thead><tr>{th}</tr></thead><tbody>{tr}</tbody></table>"

B = lambda kind, t: f'<span class="b {kind}">{E(t)}</span>'

MOCK = {}
MOCK["cafe"] = pos("Your Café", ["Tables", "New bill", "Kitchen", "QR orders", "Reports"], "Tables",
    "<h4>Tables</h4><div class=\"grid\">"
    "<div class=\"busy\">Table 1<small>₹260 · 4 items</small></div><div>Table 2<small>Free</small></div>"
    "<div class=\"qr\">Table 3<small>QR order waiting</small></div><div class=\"busy\">Table 4<small>₹140 · 3 items</small></div>"
    "<div>Table 5<small>Free</small></div><div>Table 6<small>Free</small></div></div>"
    "<p class=\"muted\" style=\"margin:8px 0 0\">Amber is eating, blue has a QR order to accept.</p>",
    "<h4>Kitchen · KOT #23</h4>" + table(["Table 3", "Qty"], [["Masala Dosa", "2"], ["Filter Coffee <span class=\"muted\">(less sugar)</span>", "2"], ["Veg Puff", "1"]], (1,)) +
    f"<p style=\"margin:8px 0 0\">{B('info','Accepted · 4 min')} {B('ok','Sent to WhatsApp')}</p>")
MOCK["salon"] = pos("Your Salon", ["Appointments", "New bill", "Customers", "Staff", "Reports"], "Appointments",
    "<h4>Today's appointments</h4><div class=\"slot\">"
    "<div class=\"t\"></div><div class=\"h\">Priya</div><div class=\"h\">Arun</div><div class=\"h\">Meena</div>"
    "<div class=\"t\">10:00</div><div class=\"bk\">Haircut · Divya</div><div class=\"fr\">Free</div><div class=\"bk2\">Facial · Kavya</div>"
    "<div class=\"t\">10:30</div><div class=\"bk\">Hair spa · Anu</div><div class=\"bk\">Beard trim · Ravi</div><div class=\"bk2\">Facial · Kavya</div>"
    "<div class=\"t\">11:00</div><div class=\"bk\">Hair spa · Anu</div><div class=\"fr\">Free</div><div class=\"fr\">Free</div>"
    "<div class=\"t\">11:30</div><div class=\"fr\">Free</div><div class=\"bk\">Haircut · Sanjay</div><div class=\"bk2\">Threading · Nisha</div>"
    "</div>",
    "<h4>Staff today</h4>" + table(["Staff", "Bills", "Sales"], [["Priya", "6", "₹3,450"], ["Arun", "8", "₹2,180"], ["Meena", "5", "₹2,900"]], (1, 2)) +
    "<div class=\"tot\"><small>TODAY</small><span>₹8,530</span></div>")
MOCK["gym"] = pos("Your Gym", ["Members", "Fees due", "New bill", "Reports"], "Members",
    "<h4>Members</h4>" + table(["Name", "Plan", "Ends", ""], [
        ["Karthik S", "Monthly", "28 Dec", B("ok", "Active")], ["Deepa R", "Quarterly", "08 Dec", B("warn", "Ends in 3 days")],
        ["Vignesh M", "Monthly", "01 Dec", B("bad", "Fee overdue")], ["Harini P", "Yearly", "14 Aug", B("ok", "Active")]]),
    "<h4>Fees due this week</h4><div class=\"kpis\"><div><b>₹4,800</b>due</div><div><b>4</b>members</div><div><b>₹31,200</b>this month</div></div>"
    + table(["Member", "Amount"], [["Deepa R", "₹3,300"], ["Vignesh M", "₹1,200"], ["Arjun K", "₹300"]], (1,)) +
    "<div class=\"act wa\">Send WhatsApp reminders</div>")
MOCK["bakery"] = pos("Your Bakery", ["New bill", "Tokens", "Stock", "Reports"], "New bill",
    "<h4>New bill · Token 27</h4><div class=\"grid\">"
    "<div>Veg Puff<small>₹25</small></div><div>Egg Puff<small>₹30</small></div><div>Plum Cake 500 g<small>₹320</small></div>"
    "<div>Milk Bread<small>₹45</small></div><div>Badam Milk<small>₹40</small></div><div>Mysore Pak 250 g<small>₹180</small></div></div>"
    + table(["Item", "Amount"], [["4 × Veg Puff", "₹100"], ["1 × Plum Cake 500 g", "₹320"]], (1,)) +
    "<div class=\"tot\"><small>TOTAL · parcel ₹10</small><span>₹430</span></div>",
    "<h4>Stock left today</h4>" + table(["Item", "Left", ""], [
        ["Veg Puff", "12", B("ok", "OK")], ["Plum Cake 500 g", "3", B("warn", "Low")], ["Milk Bread", "0", B("bad", "Sold out")], ["Mysore Pak 250 g", "9", B("ok", "OK")]], (1,)))
MOCK["retail"] = pos("Your Store", ["New bill", "Stock", "Udhaar book", "Reports"], "New bill",
    "<h4>New bill</h4><div style=\"border:1px dashed #B9C6E2;border-radius:8px;padding:6px 8px;margin-bottom:6px\" class=\"muted\">▮▮▯▮ Scan barcode or type item…</div>"
    + table(["Item", "Qty", "Amount"], [["Ponni Rice 5 kg", "1", "₹340"], ["Toor Dal 1 kg", "1", "₹165"], ["Sunflower Oil 1 L", "2", "₹310"], ["Bath soap", "3", "₹114"]], (1, 2)) +
    "<div class=\"tot\"><small>TOTAL</small><span>₹929</span></div><div class=\"act\">Cash · UPI · Add to udhaar</div>",
    "<h4>Udhaar book</h4>" + table(["Customer", "Due"], [["Lakshmi (No. 12)", "₹640"], ["Murugan", "₹1,180"], ["Selvi", "₹260"]], (1,)) +
    "<h4 style=\"margin-top:10px\">Low stock</h4>" + table(["Item", "Left"], [["Toor Dal 1 kg", B("warn", "4 left")], ["Milk 500 ml", B("bad", "Out")]], (1,)))
MOCK["print"] = pos("Your Print Shop", ["New bill", "Today's jobs", "Credit book", "Reports"], "Today's jobs",
    "<h4>Today's jobs</h4>" + table(["Job", "Pages", "Amount", ""], [
        ["Project report · B/W", "120", "₹240", B("ok", "UPI")], ["Resume · colour", "4", "₹40", B("ok", "Cash")],
        ["Spiral binding", "2", "₹80", B("ok", "UPI")], ["Office copies · B/W", "300", "₹450", B("info", "Credit")]], (1, 2)),
    "<h4>Price list</h4>" + table(["Item", "Rate"], [["A4 B/W print / xerox", "₹2 / page"], ["A4 colour print", "₹10 / page"], ["A3 B/W", "₹5 / page"], ["Spiral binding", "₹40"], ["Lamination (A4)", "₹30"]], (1,)) +
    "<p class=\"muted\" style=\"margin:8px 0 0\">Rates are yours to set.</p>")
MOCK["tuition"] = pos("Your Tuition Centre", ["Students", "Fees due", "New bill", "Reports"], "Students",
    "<h4>Students · December</h4>" + table(["Student", "Batch", "Fee", ""], [
        ["Aditya", "XII Maths", "₹2,500", B("ok", "Paid")], ["Sneha", "XII Physics", "₹2,500", B("warn", "Due 10 Dec")],
        ["Rahul", "X Science", "₹1,800", B("bad", "Overdue")], ["Pooja", "XII Maths", "₹2,500", B("ok", "Paid")]], (2,)),
    "<h4>This month</h4><div class=\"kpis\"><div><b>₹42,600</b>collected</div><div><b>₹9,100</b>due</div><div><b>6</b>students due</div></div>"
    "<div class=\"act wa\">Remind parents on WhatsApp</div><div class=\"act\" style=\"background:#fff;color:var(--blue);border:1px solid var(--line)\">Print fee receipt</div>")
MOCK["clinic"] = pos("Your Clinic", ["Appointments", "New bill", "Patients", "Reports"], "Appointments",
    "<h4>Today · Dr. OPD</h4>" + table(["Token", "Patient", "Time", ""], [
        ["7", "S. Meena", "10:15", B("ok", "Done")], ["8", "R. Kumar", "10:30", B("ok", "Done")],
        ["9", "A. Fathima", "10:45", B("info", "With doctor")], ["10", "J. Prakash", "11:00", B("warn", "Waiting")]]),
    "<h4>Bill · Token 9</h4>" + table(["Item", "Amount"], [["Consultation", "₹400"], ["BP check", "₹50"], ["Dressing", "₹150"]], (1,)) +
    "<div class=\"tot\"><small>TOTAL</small><span>₹600</span></div><div class=\"act\">UPI · Cash · Card</div>")

# ------------------------------------------------------------------ sector content
# feats: (name, description, included?, price key for add-ons or a fixed price text)
SVC = [("Appointments and slots", "Book slots by staff, avoid double booking, bill when done.", False, "feature:appointments"),
       ("Members / regular customers", "Keep your regulars with phone, plan and notes.", False, "feature:members"),
       ("Monthly fees and due reminders", "Collect fees, see who is overdue, remind on WhatsApp.", False, "feature:fees"),
       ("Credit (udhaar) book", "Bills on credit, payments back, WhatsApp reminders.", False, "feature:credit"),
       ("Online booking / order link", "Your own page to share on WhatsApp and Instagram.", False, "feature:order_link"),
       ("Expenses and profit", "Note rent, salaries and supplies; see what's left.", False, "feature:expenses"),
       ("Staff logins with controls", "Separate logins; staff can't cancel bills or give big discounts.", False, "feature:staff")]
CORE = [("Fast billing", "Cash, UPI or card. Print on 58/80 mm printers or share on WhatsApp.", True, None),
        ("Daily reports and day close", "Today, 7 and 30 day sales, cash vs UPI, top items.", True, None)]
def pick(lst, *names):
    return [x for x in lst if any(x[0].startswith(n) for n in names)]

COMMON_FAQ = [
    ("Which devices does it work on?", "Any Android phone or tablet, iPhone, iPad, Windows laptop or Mac with Chrome, Edge or Safari. You can install it from the browser to get an app icon. No new computer is needed."),
    ("Does it need internet?", "Yes. Bills are saved on the One Node server, so a normal mobile data connection is needed to bill. If the connection drops, the app tells you clearly instead of pretending the bill went through. A lost or broken phone loses nothing."),
    ("How do I pay for it?", "You pay once for a yearly licence. There are no monthly bills and no commission on your sales. Nothing is paid on this website: One Node calls you, confirms your plan and then sends your licence key on WhatsApp."),
]

SECTORS = [
  dict(slug="cafe", key="cafe", ic="☕", bg="#FFF1E0", short="Café / restaurant",
       card="Tables, KOT, kitchen screen and QR table ordering.",
       title="Billing software for cafés and restaurants in Chennai | One Node",
       desc="Café and restaurant billing in Chennai: tables, KOT and kitchen screen, QR table ordering, orders to WhatsApp and day-close reports. ₹2,250 a year with the launch offer.",
       h1="Billing software for cafés and restaurants in Chennai",
       lead="Take orders at the table or by QR, send KOTs to the kitchen screen and close the day with clean reports. Runs on the phone or tablet you already have. Already in use at a café in Adambakkam.",
       plan="/#cafe-plan", plan_label="See the café plan",
       price_static="₹2,250 a year (launch offer, list price ₹2,500)",
       feats=[("Fast billing", "Tap items, take cash or UPI, print or share the bill.", True, None),
              ("KOT and kitchen screen", "Orders appear on the kitchen tablet with notes and timers.", True, None),
              ("QR table ordering", "Customers scan the table QR, order and see when it's accepted.", True, None),
              ("Table QR codes", "Ready-to-print QR codes for every table.", True, None),
              ("Live order tracking", "See which orders are new, cooking and ready.", True, None),
              ("Orders to WhatsApp", "Get each new order as a WhatsApp message.", True, None),
              ("Reports and day close", "Sales by day, busy hours, top items, cash vs UPI.", True, None),
              ("GST-included prices", "Bills show your prices exactly as you set them.", True, None),
              ("Table management", "Running bills per table, move tables, settle with discount.", False, "₹150"),
              ("Token numbers", "Every bill gets a pickup token that restarts each day.", False, "₹100"),
              ("Online order link", "Your own order page for WhatsApp and Instagram, no commission.", False, "₹200"),
              ("Stock and low-stock alerts", "Stock goes down with every sale; get warned early.", False, "₹200"),
              ("Cashier and staff logins", "Cashiers can't cancel bills or give big discounts.", False, "₹150"),
              ("Credit (udhaar) book", "Bills on credit for regulars and offices nearby.", False, "₹150")],
       more_addons="Also: parcel charge ₹100, regular customers list ₹100, expenses and profit ₹100, Telegram order alerts ₹150, loyalty and members ₹150, extra device ₹200 (all per year).",
       faq=[("What does the café plan cost?", "The café plan is ₹2,500 a year. With the launch offer (10% off the base plan) it is ₹2,250 a year. Add-ons such as table management (₹150) or token numbers (₹100) are extra per year. Popular combinations: takeaway counter ₹2,650, dine-in café ₹2,700, everything ₹4,000 a year."),
            ("How does QR table ordering work?", "Each table gets its own QR code. The customer scans it, picks items from your menu and places the order. It shows up on your screen to accept, then goes to the kitchen. The customer sees when it's accepted."),
            ("Can kitchen slips (KOT) print?", "Yes. KOTs show on a kitchen screen (any tablet or phone) and can also print on a normal 58 mm or 80 mm thermal printer."),
            ("Are GST amounts added on top of my prices?", "No. Bills show your prices exactly as you set them. If your menu prices already include GST, nothing extra is added.")] + COMMON_FAQ),
  dict(slug="salon", key="salon", ic="💇", bg="#EEEAFE", short="Salon / parlour",
       card="Appointments by stylist, staff-wise sales, regulars.",
       title="Salon billing and appointment software in Chennai | One Node",
       desc="Billing software for salons and beauty parlours in Chennai: appointments by stylist, fast billing with UPI, staff-wise sales, regular customers and WhatsApp reminders.",
       h1="Billing software for salons in Chennai",
       lead="Book appointments by stylist, bill services and products in seconds, and see what each staff member brought in today. Built for salons, parlours and barber shops.",
       plan="/?type=service#plan", ptype="service", plan_label="Build a salon plan",
       feats=CORE + pick(SVC, "Appointments", "Members", "Credit", "Online", "Expenses", "Staff"),
       faq=[("Can I see sales for each stylist?", "Each staff member can have their own login, so you can see who billed what. If you pay stylists a commission, tell us in the demo how you calculate it and we'll show you what is ready today before you pay anything."),
            ("Can customers book online?", "With the online booking / order link add-on you get your own page to share on WhatsApp and Instagram. Bookings show up in your appointments."),
            ("Can I bill products like shampoo along with services?", "Yes. Services and products go on the same bill, paid by cash, UPI or card.")] + COMMON_FAQ),
  dict(slug="gym", key="gym", ic="🏋️", bg="#E8F6EE", short="Gym / fitness",
       card="Members, plan end dates, fee due reminders.",
       title="Gym membership and billing software in Chennai | One Node",
       desc="Gym software for Chennai fitness centres: member list with plan end dates, fees due, WhatsApp reminders, fast UPI billing and monthly collection reports.",
       h1="Gym membership and billing software in Chennai",
       lead="Know who is active, whose plan ends this week and whose fee is overdue. Collect by UPI or cash and send reminders on WhatsApp in one tap.",
       plan="/?type=service#plan", ptype="service", plan_label="Build a gym plan",
       feats=CORE + pick(SVC, "Members", "Monthly", "Credit", "Expenses", "Staff", "Online"),
       faq=[("Does it remind members when their plan ends?", "The fees module shows who is due and who is overdue, and lets you send each member a WhatsApp reminder with the amount."),
            ("Can I have monthly, quarterly and yearly plans?", "Yes. Each member has their plan, amount and dates. Renewals are billed like any other bill, so they show in your reports."),
            ("Can trainers log in separately?", "Yes, with the staff logins add-on. Staff can bill but can't cancel bills or give big discounts.")] + COMMON_FAQ),
  dict(slug="bakery", key="bakery", ic="🧁", bg="#FFEDEA", short="Bakery / sweets",
       card="Quick counter billing, tokens, stock left today.",
       title="Bakery and sweet shop billing software in Chennai | One Node",
       desc="Bakery and sweet shop billing in Chennai: quick counter bills, token numbers, parcel charge, stock left today and low-stock alerts, cash and UPI.",
       h1="Billing software for bakeries in Chennai",
       lead="Fast counter billing for puffs, cakes and sweets. Token numbers for pickup, parcel charge added automatically, and a clear view of what's left on the shelf.",
       plan="/?type=takeaway#plan", ptype="takeaway", plan_label="Build a bakery plan",
       feats=CORE + [("Token numbers", "Every bill gets a pickup token that restarts each day.", False, "feature:tokens"),
                     ("Parcel / packing charge", "Adds your packing charge to takeaway bills.", False, "feature:parcel"),
                     ("Stock and low-stock alerts", "Stock goes down with every sale; get warned early.", False, "feature:stock"),
                     ("Online order link", "Cake orders from WhatsApp and Instagram, no commission.", False, "feature:order_link"),
                     ("Credit (udhaar) book", "For offices and regulars who pay monthly.", False, "feature:credit"),
                     ("Expenses and profit", "Note flour, gas and salaries; see what's left.", False, "feature:expenses")],
       faq=[("Can I sell cakes by weight?", "Yes. Add items like \"Plum Cake 500 g\" or \"Mysore Pak 250 g\" with their own prices, so billing stays one tap."),
            ("Can I take cake orders on WhatsApp?", "With the online order link add-on you get your own order page to share on WhatsApp and Instagram, for pickup or delivery, with no commission."),
            ("Will it tell me when items run out?", "With the stock add-on, stock goes down with every sale and items show as low or sold out.")] + COMMON_FAQ),
  dict(slug="retail", key="retail", ic="🛒", bg="#E8F6EE", short="Retail / kirana",
       card="Barcode billing, stock alerts, udhaar book.",
       title="Kirana and retail shop billing software in Chennai | One Node",
       desc="Billing software for kirana and retail shops in Chennai: barcode scanning, stock and low-stock alerts, customer credit (udhaar) book with WhatsApp reminders, UPI and cash.",
       h1="Billing software for kirana and retail shops in Chennai",
       lead="Scan or tap items, take UPI or cash, and keep the udhaar book on the same screen. Stock goes down with every sale, so you reorder before you run out.",
       plan="/?type=retail#plan", ptype="retail", plan_label="Build a shop plan",
       feats=CORE + [("Stock and low-stock alerts", "Stock goes down with every sale; get warned early.", False, "feature:stock"),
                     ("Barcode scanning", "Use a barcode gun or the phone camera.", False, "feature:barcode"),
                     ("Credit (udhaar) book", "Bills on credit, payments back, WhatsApp reminders.", False, "feature:credit"),
                     ("Online order link", "Your own order page for WhatsApp, no commission.", False, "feature:order_link"),
                     ("Regular customers list", "Keep regulars with phone and notes.", False, "feature:members"),
                     ("Expenses and profit", "Note rent and salaries; see what's left.", False, "feature:expenses"),
                     ("Cashier logins with controls", "Cashiers can't cancel bills or give big discounts.", False, "feature:staff")],
       faq=[("Do I need a barcode scanner?", "No. You can tap items on screen or use the phone camera. A USB or Bluetooth barcode gun also works if you have one."),
            ("How does the udhaar book work?", "Put a bill on a customer's credit, record payments when they come back, and send a WhatsApp reminder with the balance."),
            ("Can I add hundreds of products?", "Yes. Add products with price, stock and barcode. One Node can help load your list during setup.")] + COMMON_FAQ),
  dict(slug="print-shop", key="print", ic="🖨️", bg="#EAF0FF", short="Print / xerox shop",
       card="Per-page rates, today's jobs, office credit.",
       title="Print and xerox shop billing software in Chennai | One Node",
       desc="Billing software for print and xerox shops in Chennai: per-page rates for B/W and colour, binding and lamination, today's jobs, credit book for offices, UPI and cash.",
       h1="Billing software for print and xerox shops in Chennai",
       lead="Set your per-page rates once and bill a 120-page project report in seconds. See every job of the day and keep a credit book for offices that pay monthly.",
       plan="/?type=retail#plan", ptype="retail", plan_label="Build a print shop plan",
       feats=CORE + [("Credit book for offices", "Bills on credit, payments back, WhatsApp reminders.", False, "feature:credit"),
                     ("Regular customers list", "Colleges, offices and regulars with phone and notes.", False, "feature:members"),
                     ("Online order link", "Share a link on WhatsApp for orders, no commission.", False, "feature:order_link"),
                     ("Stock and low-stock alerts", "Track paper, spiral and lamination stock.", False, "feature:stock"),
                     ("Expenses and profit", "Note rent, toner and paper; see what's left.", False, "feature:expenses"),
                     ("Staff logins with controls", "Staff can't cancel bills or give big discounts.", False, "feature:staff")],
       faq=[("Can I bill per page?", "Yes. Add items like \"A4 B/W print\" at ₹2 and change the quantity to the number of pages. Colour, A3, binding and lamination are just more items with your rates."),
            ("Can I see what each job earned?", "Yes. Every bill is listed for the day with its items, amount and payment mode (cash, UPI or credit), and the day-close report totals it all up."),
            ("Can I give offices monthly credit?", "Yes, with the credit book add-on. Each office's bills add up, and you record payments when they settle.")] + COMMON_FAQ),
  dict(slug="tuition", key="tuition", ic="📚", bg="#FFF6DC", short="Tuition centre",
       card="Students, monthly fees, parent reminders.",
       title="Tuition centre fee management software in Chennai | One Node",
       desc="Fee software for tuition centres in Chennai: students by batch, monthly fees, overdue list, WhatsApp reminders to parents and printed fee receipts.",
       h1="Fee management software for tuition centres in Chennai",
       lead="Every student's monthly fee in one list: who has paid, who is due, who is overdue. Remind parents on WhatsApp and give a proper receipt.",
       plan="/?type=service#plan", ptype="service", plan_label="Build a tuition plan",
       feats=CORE + pick(SVC, "Members", "Monthly", "Appointments", "Credit", "Expenses", "Staff"),
       faq=[("Can I group students by batch?", "Yes. Each student has their batch, monthly fee and parent's phone number, and you can see dues batch-wise."),
            ("Does it send fee reminders?", "Yes. The fees module lists who is due and overdue and sends a WhatsApp reminder with the amount to the parent."),
            ("Can I give a printed receipt?", "Yes. Every fee payment is a bill you can print on a thermal printer or share on WhatsApp.")] + COMMON_FAQ),
  dict(slug="clinic", key="clinic", ic="🩺", bg="#E6F4F7", short="Clinic",
       card="Appointment tokens, consultation billing.",
       title="Clinic billing and appointment software in Chennai | One Node",
       desc="Billing software for small clinics in Chennai: appointment tokens, consultation and procedure billing, UPI and cash, regular patients list and daily collection reports.",
       h1="Billing software for clinics in Chennai",
       lead="Give patients a token, keep the day's appointments in order and bill consultation and procedures in seconds. Daily collection reports without a notebook.",
       plan="/?type=service#plan", ptype="service", plan_label="Build a clinic plan",
       feats=CORE + pick(SVC, "Appointments", "Members", "Credit", "Expenses", "Staff"),
       faq=[("Is this a medical records system?", "No. One Node handles appointments, billing and collections. It does not store prescriptions or medical records."),
            ("Can patients get a token number?", "Yes. Appointments are kept in order by time and token, and you can see who is waiting and who is done."),
            ("Can the receptionist bill without seeing reports?", "Yes, with staff logins. The receptionist can bill; the doctor or owner sees the reports.")] + COMMON_FAQ),
]

def jsonld(s):
    app = {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "One Node " + s["short"] + " billing",
           "applicationCategory": "BusinessApplication", "operatingSystem": "Android, iOS, Windows, macOS (web browser)",
           "description": s["desc"], "url": f"{HOST}/for/{s["slug"]}",
           "publisher": {"@type": "Organization", "name": "OneNode Technologies", "telephone": "+91-95000-36871", "email": "onenode.technologies.admin@gmail.com",
                         "address": {"@type": "PostalAddress", "addressLocality": "Chennai", "addressRegion": "Tamil Nadu", "addressCountry": "IN"}},
           "areaServed": {"@type": "City", "name": "Chennai"}}
    if s["key"] == "cafe":
        app["offers"] = {"@type": "Offer", "price": "2250", "priceCurrency": "INR", "description": "Café plan, per year (launch offer, list price ₹2,500)"}
    faq = {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in s["faq"]]}
    dump = lambda o: json.dumps(o, ensure_ascii=False).replace("</", "<\\/")
    return f'<script type="application/ld+json">{dump(app)}</script>\n<script type="application/ld+json">{dump(faq)}</script>\n'

def feat_li(f):
    name, d, inc, price = f
    if inc:
        tag = '<span class="tag in">Included</span>'
    elif price and price.startswith("₹"):
        tag = f'<span class="tag ad">Add-on · {E(price)} a year</span>'
    else:
        tag = f'<span class="tag ad" data-price="{E(price)}">Add-on</span>'
    return f'<li class="{"" if inc else "add"}"><b>{E(name)}</b><span>{E(d)}</span>{tag}</li>'

def sector_page(s):
    others = "".join(f'<a href="/for/{o["slug"]}"><span class="ic" style="background:{o["bg"]}" aria-hidden="true">{o["ic"]}</span><b>{E(o["short"])}</b><span>{E(o["card"])}</span><em>See sample →</em></a>'
                     for o in SECTORS if o is not s)
    price = (f'<p>Café plan: <b>{E(s["price_static"])}</b>. Add-ons are priced per year.</p>' if s.get("price_static")
             else f'<p>Plans for this business start at <b data-base="{s["ptype"]}">a yearly price you see in the plan builder</b>. Add only the extras you want.</p>')
    more = f'<p style="color:var(--ink2);margin:14px 0 0">{E(s["more_addons"])}</p>' if s.get("more_addons") else ""
    faq = "".join(f"<details><summary>{E(q)}</summary><p>{E(a)}</p></details>" for q, a in s["faq"])
    priced = "" if s.get("price_static") else """<script>
fetch("/api/public/catalog").then(r=>r.ok?r.json():null).then(d=>{if(!d||!d.prices)return;const P=d.prices,inr=n=>"₹"+Math.round(n).toLocaleString("en-IN");
document.querySelectorAll("[data-base]").forEach(e=>{const v=P["base:"+e.dataset.base];if(v)e.textContent=inr(v)+" a year";});
document.querySelectorAll("[data-price]").forEach(e=>{const v=P[e.dataset.price];if(v)e.textContent="Add-on · "+inr(v)+" a year";});}).catch(()=>{});
</script>
"""
    return HEAD.format(title=E(s["title"]), desc=E(s["desc"]), extra=jsonld(s)) + nav() + f"""
<main id="main">
<header class="phero"><div class="wrap">
  <div>
    <div class="crumb"><a href="/">One Node</a> › {E(s["short"])}</div>
    <h1>{E(s["h1"])}</h1>
    <p class="lead">{E(s["lead"])}</p>
    <div class="ctas"><a class="btn pri" href="#demo">Book a personalised demo</a><a class="btn ghost" href="{s["plan"]}">{E(s["plan_label"])}</a></div>
  </div>
  <div>{MOCK[s["key"]]}<p class="cap">Sample screen with made-up data. Yours is set up with your own items, staff and prices.</p></div>
</div></header>

<section class="blk"><div class="wrap">
  <div class="sec-h"><div class="eyebrow">What's included</div><h2>Modules for your {E(s["short"].split(" /")[0].lower())}</h2><p>Start with the basics and switch on extras when you need them. One Node sets everything up for you.</p></div>
  <ul class="mods">{"".join(feat_li(f) for f in s["feats"])}</ul>
  {more}
  <div class="pricebox">{price}<a class="btn line" href="{s["plan"]}">{E(s["plan_label"])} →</a></div>
</div></section>

<section class="blk" id="demo" style="background:#fff;border-top:1px solid var(--line);border-bottom:1px solid var(--line)"><div class="wrap">
  <div class="sec-h"><div class="eyebrow">Book a demo</div><h2>See it with your shop's name on it</h2><p>Fill in a few details and get an instant preview. Then send it to us on WhatsApp and we'll set up a demo for your shop.</p></div>
  <div id="demo-form" data-demo data-sector="{s["key"]}"><noscript><p><a class="btn wa" href="https://wa.me/919500036871?text=Hi%20One%20Node%2C%20I%27d%20like%20a%20demo">Book a demo on WhatsApp</a></p></noscript></div>
</div></section>

<section class="blk"><div class="wrap">
  <div class="sec-h"><div class="eyebrow">Questions</div><h2>Good to know</h2></div>
  <div class="faq">{faq}</div>
</div></section>

<section class="blk" style="padding-top:0"><div class="wrap">
  <div class="sec-h"><div class="eyebrow">Other businesses</div><h2>See it for another business</h2></div>
  <div class="secs">{others}</div>
</div></section>
</main>
{footer()}
<script src="/site.js" defer></script>
{priced}</body>
</html>
"""

def policy_page(slug, name):
    title = f"{name} | OneNode Technologies"
    desc = f"{name} for One Node billing software by OneNode Technologies, Chennai."
    return HEAD.format(title=E(title), desc=E(desc), extra='<meta name="robots" content="noindex">\n') + nav().replace('href="#demo"', 'href="/#demo"') + f"""
<main id="main" class="policy">
  <h1>{E(name)}</h1>
  <div class="note"><p style="margin:0"><b>Policy coming soon — contact us.</b> We're writing this page now. Until it's up, ask us anything about it and we'll answer directly.</p></div>
  <p><b>OneNode Technologies</b><br>Nanganallur, Chennai, Tamil Nadu<br>
  Phone / WhatsApp: <a href="tel:+919500036871">+91 95000 36871</a><br>
  Email: <a href="mailto:onenode.technologies.admin@gmail.com">onenode.technologies.admin@gmail.com</a></p>
  <p><a class="btn wa" href="https://wa.me/919500036871?text={urllib.parse.quote("Hi One Node, I have a question about your " + name.lower() + ".")}" target="_blank" rel="noopener">Ask on WhatsApp</a></p>
</main>
{footer()}
<script src="/site.js" defer></script>
</body>
</html>
"""

def main():
    (PUB / "for").mkdir(exist_ok=True)
    for s in SECTORS:
        (PUB / "for" / f"{s['slug']}.html").write_text(sector_page(s), encoding="utf-8")
    for slug, name in [("privacy", "Privacy policy"), ("terms", "Terms of service"), ("refund", "Refund and cancellation policy")]:
        (PUB / f"{slug}.html").write_text(policy_page(slug, name), encoding="utf-8")
    urls = ["/"] + [f"/for/{s['slug']}" for s in SECTORS] + ["/privacy", "/terms", "/refund"]
    sm = ('<?xml version="1.0" encoding="UTF-8"?>\n'
          f"<!-- TODO(domain): {HOST} is the current workers.dev host. Change it to the final domain and re-run tools/build_site_pages.py. -->\n"
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
          "".join(f"  <url><loc>{HOST}{u}</loc><lastmod>2026-12-05</lastmod></url>\n" for u in urls) + "</urlset>\n")
    (PUB / "sitemap.xml").write_text(sm, encoding="utf-8")
    (PUB / "robots.txt").write_text(
        f"# TODO(domain): change the Sitemap host when the final domain is live (tools/build_site_pages.py).\n"
        "User-agent: *\nDisallow: /api/\nDisallow: /app$\nDisallow: /app.html\nDisallow: /admin\nDisallow: /order\nDisallow: /qr\n\n"
        f"Sitemap: {HOST}/sitemap.xml\n", encoding="utf-8")
    print("built", len(SECTORS), "sector pages, 3 policy pages, sitemap.xml, robots.txt")

if __name__ == "__main__":
    main()
