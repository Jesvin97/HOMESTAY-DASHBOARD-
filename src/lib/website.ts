/**
 * Logic behind the public API that the guest-facing website (rehoboth-stays.vercel.app) calls, server-to-server.
 * Response shapes mirror what the website's front-end already expects (/api/availability, /api/cancel, /api/leads).
 * The DASHBOARD is the single source of truth for prices, availability, bookings and refunds.
 */
import { db, getSetting } from "./db";
import { addDays, eachNight, isValidDate, nightsBetween, today } from "./dates";
import { quote, isRoomFree, refundFor, type Plan } from "./pricing";
import { createBooking, cancelBooking, recordPayment } from "./bookings";

export const last10 = (p: string | null | undefined) => {
  let d = (p || "").replace(/\D/g, "");
  if (d.length > 10 && d.startsWith("91")) d = d.slice(2); else if (d.length > 10 && d.startsWith("0")) d = d.slice(1);
  return d.slice(0, 10);
};
export const validMobile = (p: string) => /^[6-9]\d{9}$/.test(last10(p));

type RoomRow = { id: number; slug: string; name: string; whole_home: number };
const rooms = () => db.prepare("SELECT id,slug,name,whole_home FROM rooms WHERE active=1 AND slug IS NOT NULL ORDER BY id").all<RoomRow>();
const roomBySlug = (slug: string) => db.prepare("SELECT * FROM rooms WHERE slug=? AND active=1").get<RoomRow & { capacity: number }>(slug);

/** GET /api/availability?in&out  →  { unavailable: [slug,…] } */
export async function unavailableSlugs(checkIn: string, checkOut: string): Promise<string[]> {
  const all = await rooms();
  const free = await Promise.all(all.map((r) => isRoomFree(r.id, checkIn, checkOut)));
  return all.filter((_, i) => !free[i]).map((r) => r.slug);
}

/** GET /api/availability?room=slug  →  { booked: ["YYYY-MM-DD", …] }  (nights the room can't be booked, today onward) */
export async function bookedNights(slug: string): Promise<string[]> {
  const room = await roomBySlug(slug);
  if (!room) return [];
  const t = today();
  const scope = room.whole_home ? "1=1" : "(r.id=? OR r.whole_home=1)";
  const params = room.whole_home ? [t] : [room.id, t];
  const bk = await db.prepare(`SELECT b.check_in s,b.check_out e FROM bookings b JOIN rooms r ON r.id=b.room_id WHERE b.status NOT IN ('cancelled','no_show') AND ${scope} AND b.check_out>?`).all<{ s: string; e: string }>(...params);
  const bl = await db.prepare(`SELECT k.start_date s,k.end_date e FROM room_blocks k JOIN rooms r ON r.id=k.room_id WHERE ${scope} AND k.end_date>?`).all<{ s: string; e: string }>(...params);
  const set = new Set<string>();
  for (const x of [...bk, ...bl]) for (const n of eachNight(x.s < t ? t : x.s, x.e)) set.add(n);
  return [...set].sort();
}

export type QuoteInput = { roomSlug: string; checkIn: string; checkOut: string; adults: number; children: number; plan?: string; addOns?: string[]; coupon?: string };
export type PublicQuote =
  | { ok: false; error: string }
  | { ok: true; nights: number; nightlyRate: number; roomTotal: number; extraAdults: number; extraAdultTotal: number; addOnLines: { id: string; name: string; price: number }[]; addOnTotal: number; coupon: { code: string; discount: number } | null; couponError: string | null; taxable: number; gst: number; total: number };

async function resolve(i: QuoteInput) {
  const room = await db.prepare("SELECT * FROM rooms WHERE slug=? AND active=1").get<{ id: number; name: string; max_adults: number | null; max_children: number; capacity: number }>(i.roomSlug);
  if (!room) return { error: "Room not found." } as const;
  if (!isValidDate(i.checkIn) || !isValidDate(i.checkOut)) return { error: "Please choose valid dates." } as const;
  if (i.checkIn < today()) return { error: "Check-in can't be in the past." } as const;
  const n = nightsBetween(i.checkIn, i.checkOut);
  if (n < 1) return { error: "Check-out must be after check-in." } as const;
  if (n > 30) return { error: "Stays longer than 30 nights, please contact us." } as const;
  const maxA = room.max_adults ?? room.capacity;
  if (!(i.adults >= 1) || i.adults > maxA) return { error: `This room takes up to ${maxA} adults.` } as const;
  if (i.children < 0 || i.children > room.max_children) return { error: `This room takes up to ${room.max_children} children.` } as const;
  const plan = (i.plan || "bb") as Plan;
  if (plan !== "bb" && plan !== "meals") return { error: "Unknown rate plan." } as const;
  const svc: { id: number; slug: string; name: string }[] = [];
  for (const slug of i.addOns ?? []) {
    const s = await db.prepare("SELECT id,slug,name FROM services WHERE slug=? AND active=1").get<{ id: number; slug: string; name: string }>(slug);
    if (s) svc.push(s);
  }
  return { room, plan, svc, nights: n } as const;
}

export async function publicQuote(i: QuoteInput): Promise<PublicQuote> {
  const r = await resolve(i);
  if ("error" in r) return { ok: false, error: String(r.error) };
  const q = await quote({ roomId: r.room.id, checkIn: i.checkIn, checkOut: i.checkOut, plan: r.plan, adults: i.adults, services: r.svc.map((s) => ({ id: s.id, qty: 1 })), couponCode: i.coupon });
  const lines = await Promise.all(r.svc.map(async (s) => ({ id: s.slug, name: s.name, price: ((await db.prepare("SELECT price FROM services WHERE id=?").get<{ price: number }>(s.id)))!.price })));
  const roomTotal = q.roomAmount - q.extraAdultTotal;
  return {
    ok: true as const, nights: q.nights, nightlyRate: q.perNight[0]?.rate ?? 0, roomTotal, extraAdults: q.extraAdults, extraAdultTotal: q.extraAdultTotal,
    addOnLines: lines, addOnTotal: q.servicesAmount, coupon: q.couponCode ? { code: q.couponCode, discount: q.discount } : null, couponError: q.couponError ?? null,
    taxable: q.roomAmount - q.discount + q.servicesAmount, gst: q.gst, total: q.total,
  };
}

export type HoldInput = QuoteInput & { name: string; phone: string; email?: string; gstNumber?: string; companyName?: string; requests?: string; marketingConsent?: boolean; whatsappConsent?: boolean };
/** Step 1 of checkout: create a PENDING booking that holds the room while the guest pays (default 30 min). */
export async function createHold(i: HoldInput) {
  const r = await resolve(i);
  if ("error" in r) return { ok: false as const, status: 400, error: r.error };
  if (!validMobile(i.phone)) return { ok: false as const, status: 400, error: "Enter a valid 10-digit mobile number." };
  const mins = Number((await getSetting("website_hold_minutes")) || 30);
  const b = await createBooking({
    roomId: r.room.id, checkIn: i.checkIn, checkOut: i.checkOut, adults: i.adults, children: i.children, plan: r.plan, source: "website",
    guest: { name: i.name.trim(), phone: last10(i.phone), email: i.email, consentMarketing: i.marketingConsent, consentWhatsapp: i.whatsappConsent },
    services: r.svc.map((s) => ({ id: s.id, qty: 1 })), couponCode: i.coupon, paid: 0, gstNumber: i.gstNumber, companyName: i.companyName, guestRequests: i.requests, holdMinutes: mins,
  });
  if (!b.ok) return { ok: false as const, status: b.code === "unavailable" ? 409 : 400, error: b.error, code: b.code };
  return { ok: true as const, status: 201, ref: b.code, total: b.total, holdUntil: b.holdUntil, bookingStatus: b.status };
}

/** Step 2: the website calls this ONLY after it has verified the Cashfree payment itself (webhook / order status). */
export async function applyPayment(ref: string, p: { amount: number; paymentRef: string; method?: string }) {
  const b = await db.prepare("SELECT id,status,room_id,check_in,check_out,total,paid,payment_ref FROM bookings WHERE code=?").get<{ id: number; status: string; room_id: number; check_in: string; check_out: string; total: number; paid: number; payment_ref: string | null }>(ref.toUpperCase());
  if (!b) return { ok: false as const, status: 404, error: "Booking not found." };
  if (b.payment_ref === p.paymentRef) return { ok: true as const, status: 200, idempotent: true, bookingStatus: b.status, balance: b.total - b.paid };
  if (b.payment_ref && b.payment_ref !== p.paymentRef) return { ok: false as const, status: 409, error: "A different payment is already recorded for this booking." };
  if (b.status === "cancelled") {
    // The hold lapsed before the money arrived. If nobody else took the dates, revive it; otherwise the website must refund in full.
    if (!(await isRoomFree(b.room_id, b.check_in, b.check_out))) return { ok: false as const, status: 409, code: "dates_taken", error: "Those dates were booked by someone else while you were paying. Refund the payment in full." };
    await db.prepare("UPDATE bookings SET status='pending', cancelled_at=NULL, cancel_reason=NULL, hold_until=NULL WHERE id=? AND status='cancelled'").run(b.id);
  }
  const r = await recordPayment(b.id, p.amount, p.method || "cashfree");
  if (!r.ok) return { ok: false as const, status: 400, error: r.error };
  await db.prepare("UPDATE bookings SET payment_ref=? WHERE id=? AND payment_ref IS NULL").run(p.paymentRef, b.id);
  return { ok: true as const, status: 200, confirmed: r.confirmed, balance: r.balance, bookingStatus: r.confirmed ? "confirmed" : "pending" };
}

/** POST /api/cancel {ref, phone, action:"preview"|"confirm"} — mirrors the website's cancel page. Refund is PROPOSED here; a manager approves it in the dashboard. */
export async function publicCancel(ref: string, phone: string, action: string) {
  const NOT_FOUND = { ok: false as const, error: "We couldn't find a booking with that ID and mobile number." };
  if (!/^[A-Z0-9]{2,4}-[0-9A-Z]{6}$/i.test(ref.trim()) || !validMobile(phone)) return NOT_FOUND;
  const b = await db.prepare(
    `SELECT b.id,b.code,b.status,b.check_in,b.check_out,b.paid,b.total,g.phone,r.name room_name FROM bookings b JOIN guests g ON g.id=b.guest_id JOIN rooms r ON r.id=b.room_id WHERE b.code=?`,
  ).get<{ id: number; code: string; status: string; check_in: string; check_out: string; paid: number; total: number; phone: string | null; room_name: string; }>(ref.trim().toUpperCase());
  if (!b || last10(b.phone) !== last10(phone)) return NOT_FOUND;
  const refundRow = await db.prepare("SELECT amount,status FROM refunds WHERE booking_id=? ORDER BY id DESC LIMIT 1").get<{ amount: number; status: string }>(b.id);
  const days = nightsBetween(today(), b.check_in);
  const pol = await refundFor(b.check_in, b.paid);
  const refundStatus = !refundRow ? undefined : refundRow.status === "paid" ? "processed" : refundRow.status === "failed" ? "failed" : "pending";
  if (b.status === "cancelled" || b.status === "no_show") {
    const amount = refundRow?.amount ?? 0;
    if (action === "confirm") return { ok: true as const, alreadyCancelled: true, refund: amount, percent: b.paid ? Math.round((amount / b.paid) * 100) : 0, refundStatus };
    return { ok: true as const, ref: b.code, roomName: b.room_name, checkIn: b.check_in, checkOut: b.check_out, total: b.paid, status: "cancelled", canCancel: false, daysBefore: days, percent: 0, refund: amount };
  }
  const confirmed = b.status === "confirmed";
  const canCancel = confirmed && days >= 0 && b.check_in >= today();
  if (action === "preview") return { ok: true as const, ref: b.code, roomName: b.room_name, checkIn: b.check_in, checkOut: b.check_out, total: confirmed || b.status === "checked_in" || b.status === "completed" ? b.paid : b.paid, status: confirmed || b.status === "checked_in" || b.status === "completed" ? "paid" : "pending", canCancel, daysBefore: days, percent: pol.pct, refund: pol.amount };
  if (action !== "confirm") return { ok: false as const, error: "Unknown action." };
  if (!canCancel) return { ok: false as const, error: confirmed ? "This stay has already started, so it can't be cancelled online. Please call us." : "This booking isn't confirmed, so there is nothing to cancel." };
  const r = await cancelBooking(b.id, "Cancelled by guest on the website", 0);
  return { ok: true as const, refund: r.refund, percent: r.policy.pct, refundStatus: r.refund > 0 ? ("pending" as const) : undefined };
}

export type LeadInput = { kind?: string; name: string; phone: string; note?: string; consent?: boolean };
export async function createLead(i: LeadInput) {
  const name = (i.name || "").trim().slice(0, 100), phone = last10(i.phone), note = (i.note || "").trim().slice(0, 500);
  if (!name) return { ok: false as const, status: 400, error: "Name is required." };
  if (!validMobile(phone)) return { ok: false as const, status: 400, error: "Enter a valid 10-digit mobile number." };
  if (i.consent !== true) return { ok: false as const, status: 400, error: "Consent to be called back is required." }; // DPDP: no consent, no record
  const dup = await db.prepare("SELECT id FROM leads WHERE phone=? AND status='new' AND created_at > datetime('now','-10 minutes')").get(phone);
  if (dup) return { ok: true as const, status: 200, duplicate: true };
  await db.prepare("INSERT INTO leads(kind,name,phone,note,consent,source) VALUES (?,?,?,?,1,'website')").run(i.kind === "callback" ? "callback" : "enquiry", name, phone, note);
  return { ok: true as const, status: 201 };
}
export { addDays };
