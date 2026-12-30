import { db, getSetting, setSetting } from "./db";

/**
 * The rooms, add-ons and coupons the website sells, loaded into the dashboard so both show the same things.
 * Safe to run again: rooms are matched by slug, add-ons by code, coupons by code (existing prices are NOT overwritten,
 * so the owner's edits in the dashboard stay). Prices here are PLACEHOLDERS: the owner sets the real ones in the dashboard and the website reads them from there.
 */
const ROOMS = [1, 2, 3].map((n) => ({
  slug: `room-${n}`, name: `Room ${n}`, type: "Room", capacity: 4, base_occupancy: 2, max_adults: 2, max_children: 2, // 2 adults + 2 children aged 11 or under; a 3rd adult is at the owner's discretion (not bookable online)
  base_price: 2500, // PLACEHOLDER: the owner sets the real rate per room in the dashboard (Rooms page); the website reads it from there.
  meals_extra: 0, blocks_all: 0, // no meals are served
}));
/** All three rooms together. Its price is NOT stored: it is the sum of the rooms' rates for each night (see rateTable in pricing.ts). */
export const WEBSITE_ROOMS = [...ROOMS, { slug: "whole-home", name: "Whole Home", type: "Whole home", capacity: 12, base_occupancy: 6, max_adults: 6, max_children: 6, base_price: 0, meals_extra: 0, blocks_all: 1 }];

/** No extra services are sold. The owner adds any in the dashboard (Services) and the website lists them from there. */
export const WEBSITE_SERVICES: readonly { code: string; name: string; price: number; unit: string }[] = [];

export const WEBSITE_COUPONS = [
  { code: "DIRECT10", description: "10% off when you book on our website", type: "percent", value: 10, min_nights: 1, min_days_ahead: 0 },
  { code: "EARLY30", description: "₹750 off, booked 30+ days ahead", type: "flat", value: 750, min_nights: 2, min_days_ahead: 30 },
  { code: "STAY5", description: "15% off on stays of 5 nights or more", type: "percent", value: 15, min_nights: 5, min_days_ahead: 0 },
] as const;

export async function seedWebsiteCatalog() {
  for (const r of WEBSITE_ROOMS) {
    const have = await db.prepare("SELECT id FROM rooms WHERE slug=?").get<{ id: number }>(r.slug);
    if (have) { await db.prepare("UPDATE rooms SET max_adults=COALESCE(max_adults,?), max_children=COALESCE(max_children,?) WHERE id=?").run(r.max_adults, r.max_children, have.id); continue; }
    await db.prepare("INSERT INTO rooms(slug,name,type,capacity,base_occupancy,max_adults,max_children,base_price,meals_extra,blocks_all,description,active) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)")
      .run(r.slug, r.name, r.type, r.capacity, r.base_occupancy, r.max_adults, r.max_children, r.base_price, r.meals_extra, r.blocks_all, "");
  }
  for (const s of WEBSITE_SERVICES) {
    if (await db.prepare("SELECT 1 FROM services WHERE code=?").get(s.code)) continue;
    await db.prepare("INSERT INTO services(code,name,category,price,unit,included,active) VALUES (?,?,'Add-on',?,?,0,1)").run(s.code, s.name, s.price, s.unit);
  }
  for (const c of WEBSITE_COUPONS) {
    if (await db.prepare("SELECT 1 FROM coupons WHERE code=? COLLATE NOCASE").get(c.code)) continue;
    await db.prepare("INSERT INTO coupons(code,description,type,value,min_nights,min_days_ahead,active) VALUES (?,?,?,?,?,?,1)").run(c.code, c.description, c.type, c.value, c.min_nights, c.min_days_ahead);
  }
  // Tax and booking rules that match what the website showed (flat GST: CONFIRM THE RATE WITH THE ACCOUNTANT).
  // Placeholder gateway fee (check Cashfree's pricing); the owner sets the real % in Settings. Only filled in while still unset.
  if (!Number(await getSetting("gateway_fee_pct"))) await setSetting("gateway_fee_pct", "2.3");
  for (const [k, v] of Object.entries({ gst_mode: "flat", gst_flat_pct: "5", services_gst_pct: "5", extra_adult_per_night: "1200", web_hold_minutes: "25", auto_refund_online: "0", booking_prefix: "RS" })) {
    await setSetting(k, v);
  }
}
