import { db, getSetting } from "./db";
import { eachNight, nightsBetween, today } from "./dates";

export type Room = { id: number; name: string; type: string; capacity: number; base_price: number; active: number };
export type Coupon = {
  id: number; code: string; type: "percent" | "flat"; value: number; max_discount: number | null; min_nights: number; min_amount: number;
  valid_from: string | null; valid_to: string | null; stay_from: string | null; stay_to: string | null; blackout_dates: string | null;
  room_types: string | null; min_days_ahead: number; max_uses: number | null; used: number; per_guest_once: number; first_time_only: number; weekdays_only: number; active: number;
};

type RateRow = { start_date: string; end_date: string; price: number };
/** One round-trip pair per quote (not per night) — matters on D1 where each query is an HTTP call. */
async function rateTable(roomId: number): Promise<((date: string) => number) & { room: { base_price: number; meals_extra: number; base_occupancy: number } }> {
  const [room, rates] = await Promise.all([
    db.prepare("SELECT base_price,meals_extra,base_occupancy,blocks_all FROM rooms WHERE id=?").get<{ base_price: number; meals_extra: number; base_occupancy: number; blocks_all: number }>(roomId),
    db.prepare("SELECT start_date,end_date,price FROM room_rates WHERE room_id=? ORDER BY priority DESC, id DESC").all<RateRow>(roomId),
  ]);
  if (room!.blocks_all) { // the whole home costs the sum of its rooms, so it follows every rate change the owner makes
    const parts = await Promise.all((await db.prepare("SELECT id FROM rooms WHERE active=1 AND blocks_all=0").all<{ id: number }>()).map((r) => rateTable(r.id)));
    return Object.assign((date: string) => parts.reduce((s, p) => s + p(date), 0), { room: room! });
  }
  const rateOn = (date: string) => rates.find((r) => r.start_date <= date && r.end_date >= date)?.price ?? room!.base_price;
  return Object.assign(rateOn, { room: room! });
}
export async function nightlyRate(roomId: number, date: string): Promise<number> { return (await rateTable(roomId))(date); }

/** Indian hotel GST slab on per-night tariff (configurable; verify with your CA). */
export type GstCfg = { mode: string; flat: number };
export const gstPct = (rate: number, c: GstCfg): number => (c.mode === "none" ? 0 : c.mode === "flat" ? c.flat : rate <= 1000 ? 0 : rate <= 7500 ? 12 : 18);
export async function gstPctForRate(rate: number): Promise<number> {
  return gstPct(rate, { mode: await getSetting("gst_mode"), flat: Number(await getSetting("gst_flat_pct")) || 0 });
}

/**
 * The rooms a booking for `roomId` clashes with: the room itself, the whole house (if it is a different room),
 * and, when `roomId` IS the whole house, every room. Used by every availability check and by the atomic insert.
 */
export const ROOM_SET = "(SELECT id FROM rooms WHERE id=? OR blocks_all=1 OR (SELECT blocks_all FROM rooms WHERE id=?)=1)";
/** Bookings that occupy any room in ROOM_SET, as their first or second room. Takes (roomId x4). */
export const TAKES_ROOM = `(room_id IN ${ROOM_SET} OR extra_room_id IN ${ROOM_SET})`;
/** "Room 1 + Room 3" for two-room bookings. `b` is the bookings alias, `r` the first room's. */
export const ROOM_NAMES = "r.name || COALESCE(' + ' || (SELECT name FROM rooms WHERE id=b.extra_room_id), '')";
/** A booking blocks dates unless it is cancelled/no-show, or an unpaid website hold that has lapsed. */
export const LIVE_BOOKING = "status NOT IN ('cancelled','no_show') AND (status!='pending' OR hold_expires_at IS NULL OR hold_expires_at>datetime('now'))";

export async function isRoomFree(roomId: number, checkIn: string, checkOut: string, ignoreBookingId?: number): Promise<boolean> {
  const b = await db.prepare(
    `SELECT 1 FROM bookings WHERE ${TAKES_ROOM} AND ${LIVE_BOOKING} AND check_in<? AND check_out>? AND id IS NOT ? LIMIT 1`,
  ).get(roomId, roomId, roomId, roomId, checkOut, checkIn, ignoreBookingId ?? null);
  if (b) return false;
  const k = await db.prepare(`SELECT 1 FROM room_blocks WHERE room_id IN ${ROOM_SET} AND start_date<? AND end_date>? LIMIT 1`).get(roomId, roomId, checkOut, checkIn);
  return !k;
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
  nights: number; roomAmount: number; servicesAmount: number; discount: number; loyaltyDiscount: number;
  gst: number; total: number; couponError?: string; couponCode?: string; perNight: { date: string; rate: number }[];
};

export async function quote(a: {
  roomId: number; checkIn: string; checkOut: string; services?: { id: number; qty: number }[];
  couponCode?: string | null; guestId?: number | null; redeemPoints?: number;
  /** "meals" adds the room's all-meals supplement per night. Default "bb" (bed and breakfast). */
  plan?: "bb" | "meals";
  /** Adults above the room's base occupancy are charged per night. */
  adults?: number;
  /** A second room in the same booking. */
  extraRoomId?: number;
}): Promise<Quote> {
  const rateOn = await rateTable(a.roomId);
  const mealsExtra = a.plan === "meals" ? rateOn.room.meals_extra || 0 : 0;
  const second = a.extraRoomId ? await rateTable(a.extraRoomId) : undefined;
  const included = (rateOn.room.base_occupancy || 0) + (second?.room.base_occupancy || 0);
  const extraAdults = a.adults ? Math.max(0, a.adults - (included || a.adults)) : 0;
  const extraAdultPerNight = extraAdults * (Number(await getSetting("extra_adult_per_night")) || 0);
  const perNight = eachNight(a.checkIn, a.checkOut).map((date) => ({ date, rate: rateOn(date) + mealsExtra + extraAdultPerNight }));
  // GST slabs go by the price of each room, so keep the second room's nights separate until the totals.
  const secondNights = second ? eachNight(a.checkIn, a.checkOut).map((date) => ({ date, rate: second(date) + (a.plan === "meals" ? second.room.meals_extra || 0 : 0) })) : [];
  const roomNights = [...perNight, ...secondNights];
  const roomAmount = roomNights.reduce((s, n) => s + n.rate, 0);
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
  const roomGst = roomNights.reduce((s, n) => s + n.rate * (gstPct(n.rate, gcfg) / 100), 0) * factor;
  const svcGst = servicesAmount * (Number(await getSetting("services_gst_pct")) / 100);
  const gst = Math.round(roomGst + svcGst);
  return { nights: perNight.length, roomAmount, servicesAmount, discount, loyaltyDiscount, gst, total: roomNet + servicesAmount + gst, couponError, couponCode, perNight: second ? perNight.map((n, i) => ({ date: n.date, rate: n.rate + secondNights[i].rate })) : perNight };
}

export type PolicyTier = { daysBefore: number; refundPct: number };
/** Refund = tier % of amount paid, based on days between today and check-in. */
export async function refundFor(checkIn: string, paid: number, asOf = today()) {
  const tiers = (JSON.parse(await getSetting("cancellation_policy") || "[]") as PolicyTier[]).sort((a, b) => b.daysBefore - a.daysBefore);
  const days = nightsBetween(asOf, checkIn);
  const tier = tiers.find((t) => days >= t.daysBefore) ?? { daysBefore: 0, refundPct: 0 };
  // The payment gateway's fee is not returned to us, so it comes off the refund (only when something is refunded).
  const feePct = Number(await getSetting("gateway_fee_pct")) || 0;
  const fee = tier.refundPct > 0 ? Math.round((paid * feePct) / 100) : 0;
  const amount = Math.max(0, Math.round((paid * tier.refundPct) / 100) - fee);
  return { pct: tier.refundPct, amount, fee, days, note: `${days} day(s) before check-in → ${tier.refundPct}% refund per policy${fee ? `, less ₹${fee} payment gateway fee (${feePct}%)` : ""}` };
}
