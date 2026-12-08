import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_FILE = ":memory:";
const { db } = await import("../src/lib/db");
const { seedWebsiteCatalog } = await import("../src/lib/catalog");
const O = await import("../src/lib/onlineBookings");
const { addDays, today } = await import("../src/lib/dates");
await seedWebsiteCatalog();

/* Literal port of the live website's own price function (taken from its shipped JavaScript bundle). */
const ROOMS: Record<string, { bb: number; meals: number; baseOcc: number; maxAdults: number; maxChildren: number }> = {
  "heritage-room": { bb: 4500, meals: 6200, baseOcc: 2, maxAdults: 3, maxChildren: 1 }, "plantation-cottage": { bb: 5500, meals: 7400, baseOcc: 2, maxAdults: 3, maxChildren: 2 },
  "family-suite": { bb: 7800, meals: 10600, baseOcc: 4, maxAdults: 4, maxChildren: 2 }, "whole-home": { bb: 21000, meals: 28000, baseOcc: 8, maxAdults: 10, maxChildren: 4 },
};
const ADDONS: Record<string, number> = { pickup: 1800, dinner: 2500, cooking: 1200, spa: 2200 };
const COUPONS: Record<string, { type: "percent" | "flat"; value: number; minNights: number }> = { DIRECT10: { type: "percent", value: 10, minNights: 1 }, EARLY30: { type: "flat", value: 750, minNights: 2 }, STAY5: { type: "percent", value: 15, minNights: 5 } };
function websiteTotal(o: { slug: string; nights: number; plan: "bb" | "meals"; adults: number; addOns: string[]; coupon?: string }) {
  const r = ROOMS[o.slug], rate = r[o.plan], roomTotal = rate * o.nights, extra = Math.max(0, o.adults - r.baseOcc) * 1200 * o.nights;
  const addOnTotal = o.addOns.reduce((s, a) => s + ADDONS[a], 0), f = roomTotal + extra;
  let disc = 0; const c = o.coupon ? COUPONS[o.coupon] : undefined;
  if (c && o.nights >= c.minNights) disc = c.type === "percent" ? Math.round((f * c.value) / 100) : Math.min(c.value, f);
  const v = f - disc + addOnTotal;
  return v + Math.round(0.05 * v);
}
const ci = addDays(today(), 45); // far enough ahead that EARLY30's "30+ days" rule is met

test("PRICE PARITY: dashboard == the website's own formula (every room × plan × adults × nights × add-ons × coupon)", async () => {
  let checked = 0; const bad: string[] = [];
  for (const slug of Object.keys(ROOMS)) for (const plan of ["bb", "meals"] as const) for (const adults of [1, 2, 3, 4, 8, 10])
    for (const nights of [1, 2, 3, 4, 5, 7, 11]) for (const addOns of [[], ["pickup"], ["dinner", "spa"], ["pickup", "dinner", "cooking", "spa"]]) for (const coupon of [undefined, "DIRECT10", "EARLY30", "STAY5"]) {
      if (adults > ROOMS[slug].maxAdults) continue;
      const r = await O.priceQuote(slug, { checkIn: ci, checkOut: addDays(ci, nights), adults, children: 0, plan }, addOns, coupon);
      const want = websiteTotal({ slug, nights, plan, adults, addOns, coupon });
      checked++;
      if (!r.ok || r.quote.total !== want) bad.push(`${slug}/${plan}/a${adults}/n${nights}/${addOns.join("+")}/${coupon}: dashboard ${r.ok ? r.quote.total : r.error} vs website ${want}`);
    }
  assert.equal(bad.length, 0, `${bad.length}/${checked} mismatches, e.g. ${bad.slice(0, 4).join(" | ")}`);
  assert.ok(checked > 3000);
});

test("occupancy limits are the website's: heritage-room takes 3 adults + 1 child, not 4 adults", async () => {
  const q = (adults: number, children: number, slug = "heritage-room") => O.priceQuote(slug, { checkIn: ci, checkOut: addDays(ci, 2), adults, children, plan: "bb" });
  assert.ok((await q(3, 1)).ok);
  const a = await q(4, 0); assert.ok(!a.ok && /up to 3 adults/.test(a.error));
  const c = await q(2, 2); assert.ok(!c.ok && /up to 1 children/.test(c.error));
  assert.ok((await q(10, 4, "whole-home")).ok);
});

test("EARLY30 means what it says: not valid for a stay starting in less than 30 days", async () => {
  const near = await O.priceQuote("heritage-room", { checkIn: addDays(today(), 10), checkOut: addDays(today(), 13), adults: 2, children: 0, plan: "bb" }, [], "EARLY30");
  assert.ok(near.ok && near.quote.discount === 0 && /30 days/.test(near.quote.couponError || ""));
  const far = await O.priceQuote("heritage-room", { checkIn: addDays(today(), 31), checkOut: addDays(today(), 34), adults: 2, children: 0, plan: "bb" }, [], "EARLY30");
  assert.ok(far.ok && far.quote.discount === 750);
});

test("booking references are RS-XXXXXX, which is what the website's cancel page accepts", async () => {
  const h = await O.createHold({ roomSlug: "plantation-cottage", checkIn: ci, checkOut: addDays(ci, 2), adults: 2, children: 0, plan: "bb", consent: true, noticeVersion: "t", guest: { name: "Ref Test", phone: "9876500001" } });
  assert.ok(h.ok); if (!h.ok) return;
  assert.match(h.code, /^RS-[0-9A-Z]{6}$/);
  assert.match(h.code, /^RS-[0-9A-Z]{6}$/i); // the website's own regex
});

test("by default a guest's online cancellation waits for a manager (human in the loop); auto-refund is opt-in", async () => {
  const { getSetting } = await import("../src/lib/db");
  assert.equal(await getSetting("auto_refund_online"), "0");
});
