import { db, getSetting } from "./db";
import { eachNight, nightsBetween, today } from "./dates";

export type Room = { id: number; name: string; slug: string | null; type: string; capacity: number; base_price: number; meals_price: number | null; base_occupancy: number; max_adults: number | null; max_children: number; whole_home: number; active: number };
export type Coupon = {
  id: number; code: string; type: "percent" | "flat"; value: number; max_discount: number | null; min_nights: number; min_amount: number;
  valid_from: string | null; valid_to: string | null; stay_from: string | null; stay_to: string | null; blackout_dates: string | null;
  room_types: string | null; min_days_ahead: number; max_uses: number | null; used: number; per_guest_once: number; first_time_only: number; weekdays_only: number; active: number;
};

type RateRow = { start_date: string; end_date: string; price: number };
export type Plan = "bb" | "meals";
/** One round-trip set per quote (not per night) — matters on D1 where each query is an HTTP call.
 *  Plan "meals" = the night's bed&breakfast price + the room's (meals_price − base_price) supplement. */
async function rateTable(roomId: number, plan: Plan = "bb") {
  const [room, rates] = await Promise.all([
    db.prepare("SELECT base_price,meals_price FROM rooms WHERE id=?").get<{ base_price: number; meals_price: number | null }>(roomId),
    db.prepare("SELECT start_date,end_date,price FROM room_rates WHERE room_id=? ORDER BY priority DESC, id DESC").all<RateRow>(roomId),
  ]);
  const supplement = plan === "meals" && room!.meals_price != null ? room!.meals_price - room!.base_price : 0;
  return (date: string) => (rates.find((r) => r.start_date <= date && r.end_date >= date)?.price ?? room!.base_price) + supplement;
}
export async function nightlyRate(roomId: number, date: string, plan: Plan = "bb"): Promise<number> { return (await rateTable(roomId, plan))(date); }

/** Indian hotel GST slab on per-night tariff (configurable; verify with your CA). */
export type GstCfg = { mode: string; flat: number };
export const gstPct = (rate: number, c: GstCfg): number => (c.mode === "none" ? 0 : c.mode === "flat" ? c.flat : rate <= 1000 ? 0 : rate <= 7500 ? 12 : 18);
export async function gstPctForRate(rate: number): Promise<number> {
  return gstPct(rate, { mode: await getSetting("gst_mode"), flat: Number(await getSetting("gst_flat_pct")) || 0 });
}

/** SQL fragment + params: "no other booking/block makes this room unavailable". A whole-home booking blocks every room, and any room booking blocks the whole home. */
export const FREE_GUARD_SQL = `
  NOT EXISTS (SELECT 1 FROM bookings b JOIN rooms r ON r.id=b.room_id, rooms me
              WHERE me.id=? AND b.status NOT IN ('cancelled','no_show') AND b.check_in<? AND b.check_out>?
                AND (b.room_id=me.id OR me.whole_home=1 OR r.whole_home=1))
  AND NOT EXISTS (SELECT 1 FROM room_blocks k, rooms me2, rooms kr
              WHERE me2.id=? AND kr.id=k.room_id AND k.start_date<? AND k.end_date>?
                AND (k.room_id=me2.id OR me2.whole_home=1 OR kr.whole_home=1))`;
export const freeGuardParams = (roomId: number, checkIn: string, checkOut: string) => [roomId, checkOut, checkIn, roomId, checkOut, checkIn];

export async function isRoomFree(roomId: number, checkIn: string, checkOut: string, ignoreBookingId?: number): Promise<boolean> {
  const r = await db.prepare(`SELECT ${FREE_GUARD_SQL.replace("b.status NOT IN", "b.id IS NOT ? AND b.status NOT IN")} AS free`).get<{ free: number }>(
    roomId, ignoreBookingId ?? null, checkOut, checkIn, roomId, checkOut, checkIn);
  return !!r?.free;
}

export type CouponResult = { ok: true; discount: number; coupon: Coupon } | { ok: false; error: string };

export async function evaluateCoupon(code: string, ctx: { roomId: number; checkIn: string; checkOut: string; roomAmount: number; guestId?: number | null }): Promise<CouponResult> {
  const c = await db.prepare("SELECT * FROM coupons WHERE code=? COLLATE NOCASE").get(code.trim()) as Coupon | undefined;
  if (!c || !c.active) return { ok: false, error: "Coupon not found or inactive." };
  const t = today();
  const nights = nightsBetween(ctx.checkIn, ctx.checkOut);
  if (c.valid_from && t < c.valid_from) return { ok: false, error: `Coupon starts on ${c.valid_from}.` };
  if (c.valid_to && t > c.valid_to) return { ok: false, error: "Coupon has expired." };
  if (c.stay_from && ctx.checkIn < c.stay_from) return { ok: false, error: `Valid for stays from ${c.stay_from}.` };
  if (c.stay_to && ctx.checkOut > c.stay_to) return { ok: false, error: `Valid for stays up to ${c.stay_to}.` };
  if (c.max_uses != null && c.used >= c.max_uses) return { ok: false, error: "Coupon usage limit reached." };
  if (c.min_days_ahead && nightsBetween(t, ctx.checkIn) < c.min_days_ahead) return { ok: false, error: `Book at least ${c.min_days_ahead} days before check-in.` };
  if (nights < c.min_nights) return { ok: false, error: `Minimum ${c.min_nights} nights required.` };
  if (ctx.roomAmount < c.min_amount) return { ok: false, error: `Minimum room amount ₹${c.min_amount} required.` };
  const room = await db.prepare("SELECT type FROM rooms WHERE id=?").get(ctx.roomId) as { type: string };
  if (c.room_types) {
    const allowed = c.room_types.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !allowed.includes(room.type.toLowerCase())) return { ok: false, error: `Only for: ${c.room_types}.` };
  }
  const nightsList = eachNight(ctx.checkIn, ctx.checkOut);
  if (c.blackout_dates) {
    const black = c.blackout_dates.split(",").map((s) => s.trim());
    const hit = nightsList.find((n) => black.includes(n));
    if (hit) return { ok: false, error: `Not valid on blackout date ${hit}.` };
  }
  if (c.weekdays_only && nightsList.some((n) => [5, 6].includes(new Date(n + "T00:00:00Z").getUTCDay())))
    return { ok: false, error: "Valid only for Sun–Thu nights." };
  if (ctx.guestId) {
    if (c.per_guest_once && await db.prepare("SELECT 1 FROM bookings WHERE guest_id=? AND coupon_code=? COLLATE NOCASE AND status!='cancelled'").get(ctx.guestId, c.code))
      return { ok: false, error: "You have already used this coupon." };
    if (c.first_time_only && await db.prepare("SELECT 1 FROM bookings WHERE guest_id=? AND status IN ('completed','checked_in','confirmed')").get(ctx.guestId))
      return { ok: false, error: "Only for first-time guests." };
  }
  let d = c.type === "percent" ? Math.round((ctx.roomAmount * c.value) / 100) : c.value;
  if (c.max_discount != null) d = Math.min(d, c.max_discount);
  d = Math.min(d, ctx.roomAmount);
  return { ok: true, discount: d, coupon: c };
}

export type Quote = {
  nights: number; extraAdults: number; extraAdultTotal: number; roomAmount: number; servicesAmount: number; discount: number; loyaltyDiscount: number;
  gst: number; total: number; couponError?: string; couponCode?: string; perNight: { date: string; rate: number }[];
};

export async function quote(a: {
  roomId: number; checkIn: string; checkOut: string; plan?: Plan; adults?: number; services?: { id: number; qty: number }[];
  couponCode?: string | null; guestId?: number | null; redeemPoints?: number;
}): Promise<Quote> {
  const rateOn = await rateTable(a.roomId, a.plan ?? "bb");
  const perNight = eachNight(a.checkIn, a.checkOut).map((date) => ({ date, rate: rateOn(date) }));
  // Extra adults above the room's base occupancy are charged per night and are part of the discountable "room" amount.
  const roomRow = await db.prepare("SELECT base_occupancy FROM rooms WHERE id=?").get<{ base_occupancy: number }>(a.roomId);
  const extraAdults = a.adults ? Math.max(0, a.adults - (roomRow?.base_occupancy ?? 2)) : 0;
  const extraAdultTotal = extraAdults * Number((await getSetting("extra_adult_price")) || 0) * perNight.length;
  const roomAmount = perNight.reduce((s, n) => s + n.rate, 0) + extraAdultTotal;
  let servicesAmount = 0;
  for (const s of a.services || []) {
    const row = await db.prepare("SELECT price,included FROM services WHERE id=? AND active=1").get(s.id) as { price: number; included: number } | undefined;
    if (row && !row.included) servicesAmount += row.price * Math.max(1, s.qty);
  }
  let discount = 0, couponError: string | undefined, couponCode: string | undefined;
  if (a.couponCode?.trim()) {
    const r = await evaluateCoupon(a.couponCode, { roomId: a.roomId, checkIn: a.checkIn, checkOut: a.checkOut, roomAmount, guestId: a.guestId });
    if (r.ok) { discount = r.discount; couponCode = r.coupon.code; } else couponError = r.error;
  }
  let loyaltyDiscount = 0;
  if (a.guestId && a.redeemPoints && a.redeemPoints > 0) {
    const g = await db.prepare("SELECT loyalty_points FROM guests WHERE id=?").get(a.guestId) as { loyalty_points: number } | undefined;
    const pts = Math.min(a.redeemPoints, g?.loyalty_points ?? 0);
    loyaltyDiscount = Math.min(Math.round(pts * Number(await getSetting("loyalty_point_value") || 1)), roomAmount - discount);
  }
  const roomNet = Math.max(0, roomAmount - discount - loyaltyDiscount);
  const factor = roomAmount ? roomNet / roomAmount : 0;
  const gcfg: GstCfg = { mode: await getSetting("gst_mode"), flat: Number(await getSetting("gst_flat_pct")) || 0 };
  const extraPerNight = perNight.length ? extraAdultTotal / perNight.length : 0;
  const roomGst = perNight.reduce((s, n) => s + (n.rate + extraPerNight) * (gstPct(n.rate + extraPerNight, gcfg) / 100), 0) * factor;
  const svcGst = servicesAmount * (Number(await getSetting("services_gst_pct")) / 100);
  // Flat GST: one exact calculation on the whole taxable amount (matches how the website rounds). Slab GST is per-night.
  const gst = gcfg.mode === "flat"
    ? Math.round((roomNet * gcfg.flat + servicesAmount * Number(await getSetting("services_gst_pct"))) / 100)
    : Math.round(roomGst + svcGst);
  return { nights: perNight.length, extraAdults, extraAdultTotal, roomAmount, servicesAmount, discount, loyaltyDiscount, gst, total: roomNet + servicesAmount + gst, couponError, couponCode, perNight };
}

export type PolicyTier = { daysBefore: number; refundPct: number };
/** Refund = tier % of amount paid, based on days between today and check-in. */
export async function refundFor(checkIn: string, paid: number, asOf = today()) {
  const tiers = (JSON.parse(await getSetting("cancellation_policy") || "[]") as PolicyTier[]).sort((a, b) => b.daysBefore - a.daysBefore);
  const days = nightsBetween(asOf, checkIn);
  const tier = tiers.find((t) => days >= t.daysBefore) ?? { daysBefore: 0, refundPct: 0 };
  return { pct: tier.refundPct, amount: Math.round((paid * tier.refundPct) / 100), days, note: `${days} day(s) before check-in → ${tier.refundPct}% refund per policy` };
}
