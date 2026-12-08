/**
 * Mirrors the live website's catalogue (rooms, rate plans, add-ons, coupons, cancellation policy, GST) into the dashboard so both quote identical prices.
 * Idempotent: safe to re-run; it updates rooms/services/coupons by slug/code and never deletes anything. Run:  npm run sync:website-config
 * Source of truth for FUTURE price changes is the dashboard (Rooms/Services/Coupons/Settings pages); the website reads quotes from /api/public/quote.
 */
import { db, setSetting } from "./db";

export const WEBSITE_ROOMS = [
  { slug: "heritage-room", name: "Heritage Room", type: "Heritage", capacity: 4, bb: 4500, meals: 6200, baseOcc: 2, maxAdults: 3, maxChildren: 1, whole: 0, desc: "Original teak ceilings, opens onto the courtyard." },
  { slug: "plantation-cottage", name: "Plantation Cottage", type: "Cottage", capacity: 5, bb: 5500, meals: 7400, baseOcc: 2, maxAdults: 3, maxChildren: 2, whole: 0, desc: "Standalone cottage at the edge of the coffee." },
  { slug: "family-suite", name: "Family Suite", type: "Suite", capacity: 6, bb: 7800, meals: 10600, baseOcc: 4, maxAdults: 4, maxChildren: 2, whole: 0, desc: "Two bedrooms around a shared lounge." },
  { slug: "whole-home", name: "Whole Home", type: "Whole home", capacity: 14, bb: 21000, meals: 28000, baseOcc: 8, maxAdults: 10, maxChildren: 4, whole: 1, desc: "Take over the house for a reunion or a team retreat. Blocks every room." },
] as const;
export const WEBSITE_ADDONS = [
  { slug: "pickup", name: "Airport pickup", price: 1800, unit: "one way", category: "Transport" },
  { slug: "dinner", name: "Candlelight dinner", price: 2500, unit: "for two", category: "Dining" },
  { slug: "cooking", name: "Cooking class", price: 1200, unit: "per stay", category: "Activity" },
  { slug: "spa", name: "Ayurveda massage", price: 2200, unit: "60 min", category: "Wellness" },
] as const;
export const WEBSITE_COUPONS = [
  { code: "DIRECT10", desc: "10% off when you book on our website", type: "percent", value: 10, minNights: 1, minDaysAhead: 0 },
  { code: "EARLY30", desc: "₹750 off, booked 30+ days ahead", type: "flat", value: 750, minNights: 2, minDaysAhead: 30 },
  { code: "STAY5", desc: "15% off on stays of 5 nights or more", type: "percent", value: 15, minNights: 5, minDaysAhead: 0 },
] as const;

export async function applyWebsiteConfig() {
  for (const r of WEBSITE_ROOMS) {
    const ex = await db.prepare("SELECT id FROM rooms WHERE slug=?").get<{ id: number }>(r.slug);
    if (ex) await db.prepare("UPDATE rooms SET name=?,type=?,capacity=?,base_price=?,meals_price=?,base_occupancy=?,max_adults=?,max_children=?,whole_home=?,description=?,active=1 WHERE id=?").run(r.name, r.type, r.capacity, r.bb, r.meals, r.baseOcc, r.maxAdults, r.maxChildren, r.whole, r.desc, ex.id);
    else await db.prepare("INSERT INTO rooms(slug,name,type,capacity,base_price,meals_price,base_occupancy,max_adults,max_children,whole_home,description) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(r.slug, r.name, r.type, r.capacity, r.bb, r.meals, r.baseOcc, r.maxAdults, r.maxChildren, r.whole, r.desc);
  }
  for (const a of WEBSITE_ADDONS) {
    const ex = await db.prepare("SELECT id FROM services WHERE slug=?").get<{ id: number }>(a.slug);
    if (ex) await db.prepare("UPDATE services SET name=?,category=?,price=?,unit=?,included=0,active=1 WHERE id=?").run(a.name, a.category, a.price, a.unit, ex.id);
    else await db.prepare("INSERT INTO services(slug,name,category,price,unit,included) VALUES (?,?,?,?,?,0)").run(a.slug, a.name, a.category, a.price, a.unit);
  }
  if (!(await db.prepare("SELECT 1 FROM services WHERE name='Estate walk'").get())) await db.prepare("INSERT INTO services(name,category,price,unit,included,description) VALUES ('Estate walk','Activity',0,'per person',1,'90 min plantation walk with your host — complimentary')").run();
  for (const c of WEBSITE_COUPONS) {
    await db.prepare(`INSERT INTO coupons(code,description,type,value,min_nights,min_days_ahead,terms) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(code) DO UPDATE SET description=excluded.description,type=excluded.type,value=excluded.value,min_nights=excluded.min_nights,min_days_ahead=excluded.min_days_ahead,active=1`).run(c.code, c.desc, c.type, c.value, c.minNights, c.minDaysAhead, c.desc);
  }
  const settings: Record<string, string> = {
    property_name: "Ambattu Rehoboth Stays", gst_mode: "flat", gst_flat_pct: "5", services_gst_pct: "5", extra_adult_price: "1200", booking_prefix: "RS", website_hold_minutes: "30",
    cancellation_policy: JSON.stringify([{ daysBefore: 16, refundPct: 75 }, { daysBefore: 3, refundPct: 50 }, { daysBefore: 0, refundPct: 0 }]),
  };
  for (const [k, v] of Object.entries(settings)) await setSetting(k, v);
  return { rooms: WEBSITE_ROOMS.length, addOns: WEBSITE_ADDONS.length, coupons: WEBSITE_COUPONS.length };
}
