-- Dec 2026 price list (café brochure): café base ₹2,250/yr (₹2,500 less 10% launch offer, KOT + QR included),
-- parcel ₹100, order link ₹200, stock ₹200, regulars list ₹100. Clear any older saved overrides for these
-- keys so the new defaults in src/worker.js apply. Prices can still be changed later from admin > Pricing.
DELETE FROM prices WHERE key IN ('base:cafe', 'feature:parcel', 'feature:order_link', 'feature:stock', 'feature:members', 'feature:kitchen', 'feature:qr_menu');
