/* One Node — "Book a demo" form with an instant personalised preview, and the sticky WhatsApp button.
   Client-side only: nothing is sent to the server. The details go to One Node on WhatsApp (click to send). */
(function () {
  "use strict";
  var WA = "919500036871";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var inr = function (n) { return "₹" + Math.round(n || 0).toLocaleString("en-IN"); };
  var waLink = function (text) { return "https://wa.me/" + WA + "?text=" + encodeURIComponent(text); };

  // Sample screens for the preview: tabs on the POS bar, and three lines for a sample bill.
  var SECT = {
    cafe: { name: "Café / restaurant", tabs: ["Tables", "New bill", "Kitchen", "QR orders", "Reports"], bill: "Table 4 · Dine-in", lines: [["Filter Coffee", 2, 25], ["Veg Puff", 2, 30], ["Rose Milk", 1, 50]] },
    salon: { name: "Salon / beauty parlour", tabs: ["Appointments", "New bill", "Customers", "Staff", "Reports"], bill: "Stylist: Priya", lines: [["Haircut (women)", 1, 300], ["Hair spa", 1, 700], ["Threading", 1, 60]] },
    gym: { name: "Gym / fitness centre", tabs: ["Members", "Fees due", "New bill", "Reports"], bill: "Member #112", lines: [["Monthly membership", 1, 1200], ["Personal training (4 sessions)", 1, 1600], ["Locker (1 month)", 1, 200]] },
    bakery: { name: "Bakery / sweets", tabs: ["New bill", "Tokens", "Stock", "Reports"], bill: "Counter · Token 27", lines: [["Veg Puff", 4, 25], ["Plum Cake (500 g)", 1, 320], ["Milk Bread", 1, 45]] },
    retail: { name: "Retail / kirana shop", tabs: ["New bill", "Stock", "Udhaar book", "Reports"], bill: "Counter", lines: [["Ponni Rice (5 kg)", 1, 340], ["Toor Dal (1 kg)", 1, 165], ["Sunflower Oil (1 L)", 2, 155]] },
    print: { name: "Print / xerox shop", tabs: ["New bill", "Today's jobs", "Credit book", "Reports"], bill: "Walk-in", lines: [["A4 B/W print", 40, 2], ["A4 colour print", 6, 10], ["Spiral binding", 1, 40]] },
    tuition: { name: "Tuition centre", tabs: ["Students", "Fees due", "New bill", "Reports"], bill: "Class XII · Maths batch", lines: [["December fee", 1, 2500], ["Study material", 1, 300]] },
    clinic: { name: "Clinic", tabs: ["Appointments", "New bill", "Patients", "Reports"], bill: "Token 9", lines: [["Consultation", 1, 400], ["BP check", 1, 50], ["Dressing", 1, 150]] },
    other: { name: "Other business", tabs: ["New bill", "Bills", "Customers", "Reports"], bill: "Counter", lines: [["Item one", 1, 100], ["Item two", 2, 50]] }
  };
  var TIMES = ["Any time", "Morning (10 am – 12 pm)", "Afternoon (12 – 4 pm)", "Evening (4 – 8 pm)"];

  function formHtml(id, sector) {
    var opts = Object.keys(SECT).map(function (k) { return '<option value="' + k + '"' + (k === sector ? " selected" : "") + ">" + esc(SECT[k].name) + "</option>"; }).join("");
    var t = TIMES.map(function (x) { return "<option>" + esc(x) + "</option>"; }).join("");
    var f = function (n) { return id + "-" + n; };
    return '<form novalidate aria-labelledby="' + f("h") + '">' +
      '<h3 id="' + f("h") + '">Book a personalised demo</h3>' +
      '<p style="margin:0;color:var(--ink2);font-size:15px">Fill this in and see your own shop name on a sample bill right away. No payment, no sign-up.</p>' +
      '<div class="g">' +
      '<div><label for="' + f("shop") + '">Shop name</label><input id="' + f("shop") + '" name="shop" autocomplete="organization" maxlength="60" required></div>' +
      '<div><label for="' + f("owner") + '">Owner name</label><input id="' + f("owner") + '" name="owner" autocomplete="name" maxlength="60" required></div>' +
      '<div><label for="' + f("phone") + '">Phone (WhatsApp)</label><input id="' + f("phone") + '" name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="16" placeholder="98765 43210" required></div>' +
      '<div><label for="' + f("area") + '">Area</label><input id="' + f("area") + '" name="area" autocomplete="address-level2" maxlength="60" placeholder="e.g. Adambakkam, Chennai" required></div>' +
      '<div><label for="' + f("type") + '">Business type</label><select id="' + f("type") + '" name="type">' + opts + "</select></div>" +
      '<div><label for="' + f("time") + '">Preferred time for a call</label><select id="' + f("time") + '" name="time">' + t + "</select></div>" +
      "</div>" +
      '<div class="derr" id="' + f("err") + '" role="alert"></div>' +
      '<button class="btn pri" type="submit">Show my preview</button>' +
      "</form>" +
      '<div class="out" id="' + f("out") + '" aria-live="polite" tabindex="-1">' +
      '<div class="empty"><div class="big" aria-hidden="true">🧾</div><p>Your shop name, sample menu and bill will show up here.</p></div></div>';
  }

  function preview(d) {
    var s = SECT[d.type] || SECT.other;
    var total = s.lines.reduce(function (a, l) { return a + l[1] * l[2]; }, 0);
    var rows = s.lines.map(function (l) { return "<tr><td>" + l[1] + " × " + esc(l[0]) + '</td><td class="r">' + inr(l[1] * l[2]) + "</td></tr>"; }).join("");
    var now = new Date();
    var when = now.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) + " " + now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    var screen = '<div class="pos" aria-label="Sample POS screen for ' + esc(d.shop) + '">' +
      '<div class="bar"><b>' + esc(d.shop) + '</b><span class="dot">● Online</span></div>' +
      '<div class="tabs">' + s.tabs.map(function (x, i) { return '<span class="' + (x === "New bill" ? "on" : "") + '">' + esc(x) + "</span>"; }).join("") + "</div>" +
      '<div style="padding:12px"><div class="card"><h4>New bill · ' + esc(s.bill) + '</h4><table><tbody>' + rows + '</tbody></table>' +
      '<div class="tot"><small>TOTAL · prices include GST</small><span>' + inr(total) + '</span></div><div class="act">Charge ' + inr(total) + " · UPI / cash</div></div></div></div>";
    var rc = '<div class="rcpt" aria-label="Sample receipt"><div class="c"><b class="sn">' + esc(d.shop) + "</b>" + esc(d.area) + '</div><hr>' +
      '<div class="row"><span>Bill #1</span><span>' + esc(when) + "</span></div><hr>" +
      s.lines.map(function (l) { return '<div class="row"><span>' + l[1] + " × " + esc(l[0]) + "</span><span>" + inr(l[1] * l[2]) + "</span></div>"; }).join("") +
      '<hr><div class="row"><b>TOTAL</b><b>' + inr(total) + '</b></div><div class="c" style="margin-top:6px">Prices include GST<br>Thank you, visit again!</div></div>';
    return { screen: screen, receipt: rc };
  }

  function message(d) {
    return "Hi One Node, I'd like a personalised demo.\n" +
      "Shop: " + d.shop + "\nOwner: " + d.owner + "\nPhone: " + d.phone + "\nArea: " + d.area +
      "\nBusiness: " + (SECT[d.type] || SECT.other).name + "\nPreferred time: " + d.time + "\n(sent from the One Node website)";
  }

  function mount(root) {
    var id = root.id || "demo";
    root.classList.add("demo");
    root.innerHTML = formHtml(id, root.getAttribute("data-sector") || "cafe");
    var form = root.querySelector("form"), out = document.getElementById(id + "-out"), errEl = document.getElementById(id + "-err");
    var get = function (n) { return document.getElementById(id + "-" + n); };
    form.addEventListener("input", function (e) { errEl.textContent = ""; if (e.target.removeAttribute) e.target.removeAttribute("aria-invalid"); });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var d = { shop: get("shop").value.trim(), owner: get("owner").value.trim(), phone: get("phone").value.trim(), area: get("area").value.trim(), type: get("type").value, time: get("time").value };
      var bad = function (field, msg) { errEl.textContent = msg; get(field).setAttribute("aria-invalid", "true"); get(field).focus(); };
      if (!d.shop) return bad("shop", "Enter your shop name.");
      if (!d.owner) return bad("owner", "Enter the owner's name.");
      var digits = d.phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
      if (digits.length !== 10) return bad("phone", "Enter a 10-digit mobile number.");
      if (!d.area) return bad("area", "Enter your area, for example Adambakkam.");
      var p = preview(d);
      out.innerHTML = '<h3>Here’s ' + esc(d.shop) + " on One Node</h3>" +
        '<div class="pv">' + p.screen + p.receipt + "</div>" +
        '<div class="msg"><b>Everything you saw can be changed for your shop — tell us on WhatsApp.</b>' +
        '<p style="margin:6px 0 0;font-size:14px">Tap below to send these details to One Node. We’ll call you ' + esc(d.time === TIMES[0] ? "at a time that suits you" : "in the " + d.time.split(" (")[0].toLowerCase()) + " to set up your demo.</p>" +
        '<a class="btn wa" href="' + waLink(message(d)) + '" target="_blank" rel="noopener">Send on WhatsApp</a></div>';
      out.focus({ preventScroll: true });
      out.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    });
  }

  function fab() {
    if (document.querySelector(".wa-fab")) return;
    var a = document.createElement("a");
    a.className = "wa-fab";
    a.href = waLink("Hi One Node, I'd like to know more about your billing software.");
    a.target = "_blank"; a.rel = "noopener";
    a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg><span>WhatsApp us</span>';
    document.body.appendChild(a);
    document.body.classList.add("has-fab");
  }

  function start() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-demo]"), mount);
    fab();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  window.OneNodeDemo = { sectors: SECT };
})();
