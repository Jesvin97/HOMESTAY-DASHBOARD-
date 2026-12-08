import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_FILE = ":memory:";
const { db } = await import("../src/lib/db");
const { applyWebsiteConfig } = await import("../src/lib/websiteConfig");
const W = await import("../src/lib/website");
const { createBooking } = await import("../src/lib/bookings");
const { addDays, today } = await import("../src/lib/dates");

await applyWebsiteConfig();

/* ---- literal port of the website's own quote function (from its shipped JS bundle) ---- */
const ROOMS: Record<string, { bb: number; meals: number; baseOcc: number }> = {
  "heritage-room": { bb: 4500, meals: 6200, baseOcc: 2 }, "plantation-cottage": { bb: 5500, meals: 7400, baseOcc: 2 },
  "family-suite": { bb: 7800, meals: 10600, baseOcc: 4 }, "whole-home": { bb: 21000, meals: 28000, baseOcc: 8 },
};
const ADDONS: Record<string, number> = { pickup: 1800, dinner: 2500, cooking: 1200, spa: 2200 };
const COUPONS: Record<string, { type: "percent" | "flat"; value: number; minNights: number }> = { DIRECT10: { type: "percent", value: 10, minNights: 1 }, EARLY30: { type: "flat", value: 750, minNights: 2 }, STAY5: { type: "percent", value: 15, minNights: 5 } };
function websiteTotal(o: { slug: string; nights: number; plan: "bb" | "meals"; adults: number; addOns: string[]; coupon?: string }) {
  const r = ROOMS[o.slug], rate = r[o.plan], roomTotal = rate * o.nights, extra = Math.max(0, o.adults - r.baseOcc) * 1200 * o.nights;
  const addOnTotal = o.addOns.reduce((s, a) => s + ADDONS[a], 0), f = roomTotal + extra;
  let disc = 0; const c = o.coupon ? COUPONS[o.coupon] : undefined;
  if (c && o.nights >= c.minNights) disc = c.type === "percent" ? Math.round((f * c.value) / 100) : Math.min(c.value, f);
  const v = f - disc + addOnTotal, gst = Math.round(0.05 * v);
  return { total: v + gst, gst, discount: disc };
}

const ci = addDays(today(), 40);
test("PRICE PARITY: dashboard quote == the website's own formula, over every room × plan × adults × nights × add-ons × coupon", async () => {
  let checked = 0; const bad: string[] = [];
  for (const slug of Object.keys(ROOMS)) for (const plan of ["bb", "meals"] as const) for (const adults of [1, 2, 3, 4, 8, 10])
    for (const nights of [1, 2, 3, 5, 7]) for (const addOns of [[], ["pickup"], ["dinner", "spa"], ["pickup", "dinner", "cooking", "spa"]]) for (const coupon of [undefined, "DIRECT10", "EARLY30", "STAY5"]) {
      const maxA = slug === "whole-home" ? 10 : slug === "family-suite" ? 4 : 3;
      if (adults > maxA) continue;
      const q = await W.publicQuote({ roomSlug: slug, checkIn: ci, checkOut: addDays(ci, nights), adults, children: 0, plan, addOns, coupon });
      const want = websiteTotal({ slug, nights, plan, adults, addOns, coupon });
      checked++;
      if (!q.ok || q.total !== want.total) bad.push(`${slug}/${plan}/a${adults}/n${nights}/${addOns.join("+")}/${coupon}: dashboard ${q.ok ? q.total : q.error} vs website ${want.total}`);
    }
  assert.equal(bad.length, 0, `${bad.length}/${checked} mismatches, e.g. ${bad.slice(0, 3).join(" | ")}`);
  assert.ok(checked > 1500);
});
test("EARLY30 additionally enforces '30+ days ahead' (the website UI only advertises it)", async () => {
  const near = await W.publicQuote({ roomSlug: "heritage-room", checkIn: addDays(today(), 5), checkOut: addDays(today(), 8), adults: 2, children: 0, coupon: "EARLY30" });
  assert.ok(near.ok && near.coupon === null && /30 days/.test(near.couponError || ""));
});
test("website validation messages", async () => {
  const q = (o: object) => W.publicQuote({ roomSlug: "heritage-room", checkIn: ci, checkOut: addDays(ci, 2), adults: 2, children: 0, ...o });
  assert.match(((await q({ adults: 4 })) as { error: string }).error, /up to 3 adults/);
  assert.match(((await q({ children: 2 })) as { error: string }).error, /up to 1 children/);
  assert.match(((await q({ checkIn: addDays(today(), -2) })) as { error: string }).error, /past/);
  assert.match(((await q({ checkOut: addDays(ci, 40) })) as { error: string }).error, /30 nights/);
  assert.match(((await q({ roomSlug: "nope" })) as { error: string }).error, /not found/);
});

const mk = (slug: string, from: string, nights: number, phone: string, extra: object = {}) => W.createHold({ roomSlug: slug, checkIn: from, checkOut: addDays(from, nights), adults: 2, children: 0, name: "Guest " + phone.slice(-3), phone, ...extra });
test("WHOLE HOME blocks every room, and any room blocks the whole home", async () => {
  const d = addDays(today(), 100);
  assert.deepEqual(await W.unavailableSlugs(d, addDays(d, 2)), []);
  const room = await mk("heritage-room", d, 2, "9000000201"); assert.ok(room.ok);
  assert.deepEqual(await W.unavailableSlugs(d, addDays(d, 2)), ["heritage-room", "whole-home"]);
  assert.equal((await mk("whole-home", d, 2, "9000000202")).ok, false);
  const other = await mk("plantation-cottage", d, 2, "9000000203"); assert.ok(other.ok); // other rooms are still fine
  const d2 = addDays(today(), 120);
  const home = await mk("whole-home", d2, 2, "9000000204"); assert.ok(home.ok);
  for (const s of ["heritage-room", "plantation-cottage", "family-suite"]) assert.equal((await mk(s, d2, 1, "9000000205")).ok, false, s);
  const booked = await W.bookedNights("heritage-room"); assert.ok(booked.includes(d2) && booked.includes(addDays(d, 1)) && !booked.includes(addDays(d, 2)));
  assert.ok((await W.bookedNights("whole-home")).includes(d));
});
test("simultaneous website checkouts for one room: exactly one wins", async () => {
  const d = addDays(today(), 150);
  const res = await Promise.all(["9000000211", "9000000212", "9000000213"].map((p) => mk("family-suite", d, 2, p)));
  assert.equal(res.filter((r) => r.ok).length, 1);
});
test("CHECKOUT FLOW: hold (pending) → verified payment → CONFIRMED; idempotent on the same payment id; ref format matches the website", async () => {
  const d = addDays(today(), 60);
  const h = await mk("plantation-cottage", d, 3, "9000000221", { marketingConsent: true, gstNumber: "29ABCDE1234F1Z5", companyName: "Acme" });
  assert.ok(h.ok); if (!h.ok) return;
  assert.match(h.ref, /^RS-[0-9A-Z]{6}$/); assert.equal(h.bookingStatus, "pending"); assert.ok(h.holdUntil);
  const part = await W.applyPayment(h.ref, { amount: 100, paymentRef: "cf_order_1" });
  assert.ok(part.ok && !("confirmed" in part && part.confirmed));
  const full = await W.applyPayment(h.ref, { amount: h.total - 100, paymentRef: "cf_order_2" });
  assert.equal(full.ok, false, "a second, different payment id on the same booking is refused"); // one payment id per booking
});
test("CHECKOUT FLOW (full amount in one payment) and idempotent retry", async () => {
  const d = addDays(today(), 61);
  const h = await mk("heritage-room", d, 2, "9000000222"); assert.ok(h.ok); if (!h.ok) return;
  const p = await W.applyPayment(h.ref, { amount: h.total, paymentRef: "cf_order_9" });
  assert.ok(p.ok && "confirmed" in p && p.confirmed === true && p.bookingStatus === "confirmed");
  const again = await W.applyPayment(h.ref, { amount: h.total, paymentRef: "cf_order_9" });
  assert.ok(again.ok && "idempotent" in again && again.idempotent);
  const row = (await db.prepare("SELECT status,paid,payment_ref FROM bookings WHERE code=?").get(h.ref)) as { status: string; paid: number; payment_ref: string };
  assert.deepEqual([row.status, row.paid, row.payment_ref], ["confirmed", h.total, "cf_order_9"]);
  assert.equal((await W.applyPayment(h.ref, { amount: 5, paymentRef: "other" })).ok, false);
});
test("HOLD EXPIRY: lapsed hold is released; late payment revives it if free, else tells the website to refund in full", async () => {
  const { expireUnpaidHolds } = await import("../src/lib/bookings");
  const d = addDays(today(), 70);
  const h = await mk("heritage-room", d, 1, "9000000231"); assert.ok(h.ok); if (!h.ok) return;
  await db.prepare("UPDATE bookings SET hold_until=datetime('now','-1 minutes') WHERE code=?").run(h.ref);
  assert.equal(await expireUnpaidHolds(), 1);
  assert.equal((await W.unavailableSlugs(d, addDays(d, 1))).includes("heritage-room"), false);
  const late = await W.applyPayment(h.ref, { amount: h.total, paymentRef: "cf_late_1" });
  assert.ok(late.ok && "confirmed" in late && late.confirmed, "revived because nobody took the dates");
  const d2 = addDays(today(), 71);
  const h2 = await mk("heritage-room", d2, 1, "9000000232"); assert.ok(h2.ok); if (!h2.ok) return;
  await db.prepare("UPDATE bookings SET hold_until=datetime('now','-1 minutes') WHERE code=?").run(h2.ref);
  await expireUnpaidHolds();
  assert.ok((await mk("heritage-room", d2, 1, "9000000233")).ok); // someone else takes it
  const lost = await W.applyPayment(h2.ref, { amount: h2.total, paymentRef: "cf_late_2" });
  assert.equal(lost.ok, false); assert.equal((lost as { code?: string }).code, "dates_taken");
});
test("GUEST CANCEL (website contract): needs ref+phone, shows policy refund, proposes (never pays) it, can't be repeated", async () => {
  const d = addDays(today(), 30);
  const h = await mk("family-suite", d, 2, "9876543210"); assert.ok(h.ok); if (!h.ok) return;
  await W.applyPayment(h.ref, { amount: h.total, paymentRef: "cf_order_c1" });
  const bad = await W.publicCancel(h.ref, "9999999999", "preview"); assert.equal(bad.ok, false);
  assert.equal((await W.publicCancel("RS-ZZZZZZ", "9876543210", "preview")).ok, false);
  const pv = await W.publicCancel(h.ref, "+91 98765 43210", "preview");
  assert.ok(pv.ok && "canCancel" in pv && pv.canCancel && pv.status === "paid" && pv.percent === 75 && pv.refund === Math.round(h.total * 0.75) && pv.total === h.total);
  const ok = await W.publicCancel(h.ref, "9876543210", "confirm");
  assert.ok(ok.ok && "refund" in ok && ok.refund === Math.round(h.total * 0.75) && ok.percent === 75 && ok.refundStatus === "pending");
  const rf = (await db.prepare("SELECT status,amount FROM refunds ORDER BY id DESC LIMIT 1").get()) as { status: string; amount: number };
  assert.equal(rf.status, "proposed");
  const again = await W.publicCancel(h.ref, "9876543210", "confirm"); assert.ok(again.ok && "alreadyCancelled" in again && again.alreadyCancelled);
  assert.equal(await (async () => (await W.unavailableSlugs(d, addDays(d, 2))).includes("family-suite"))(), false);
});
test("cancel tiers follow the website policy (16d→75%, 3d→50%, closer→0%)", async () => {
  const check = async (days: number, pct: number, phone: string) => {
    const d = addDays(today(), days); const h = await mk("plantation-cottage", d, 1, phone); assert.ok(h.ok); if (!h.ok) return;
    await W.applyPayment(h.ref, { amount: h.total, paymentRef: "cf_t_" + phone });
    const pv = await W.publicCancel(h.ref, phone, "preview"); assert.ok(pv.ok && "percent" in pv && pv.percent === pct, `${days}d → ${pct}%`);
  };
  await check(20, 75, "9000000301"); await check(16, 75, "9000000302"); await check(15, 50, "9000000303"); await check(3, 50, "9000000304"); await check(2, 0, "9000000305"); await check(0, 0, "9000000306");
});
test("an unpaid (pending) booking can't be cancelled online and shows as not confirmed", async () => {
  const h = await mk("heritage-room", addDays(today(), 90), 1, "9000000311"); assert.ok(h.ok); if (!h.ok) return;
  const pv = await W.publicCancel(h.ref, "9000000311", "preview"); assert.ok(pv.ok && "status" in pv && pv.status === "pending" && pv.canCancel === false);
  assert.equal((await W.publicCancel(h.ref, "9000000311", "confirm")).ok, false);
});
test("LEADS: need valid mobile + explicit consent; duplicates collapse", async () => {
  assert.equal((await W.createLead({ name: "A", phone: "12345", consent: true })).ok, false);
  assert.equal((await W.createLead({ name: "A", phone: "9000000401", consent: false })).ok, false);
  const a = await W.createLead({ kind: "callback", name: "Asha", phone: "+91 90000 00401", note: "hi", consent: true }); assert.ok(a.ok && a.status === 201);
  const b = await W.createLead({ kind: "callback", name: "Asha", phone: "9000000401", consent: true }); assert.ok(b.ok && b.status === 200);
  assert.equal(((await db.prepare("SELECT COUNT(*) c FROM leads WHERE phone='9000000401'").get()) as { c: number }).c, 1);
});
