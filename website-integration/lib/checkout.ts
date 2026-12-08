/**
 * The three dashboard calls around a Cashfree payment. Wire them into the website's existing checkout:
 *
 *   1. guest taps Pay        → holdDates()      → { code, total, expiresAt }     (409 = someone else has the dates: show "just booked")
 *                              create the Cashfree order for EXACTLY `total` (order expiry ≈ 16 min, shorter than the 25-min hold)
 *                              attachOrder(code, cashfreeOrderId)
 *   2. Cashfree webhook / return page: VERIFY the payment with Cashfree yourself (signature / order status = PAID), then
 *                              reportPayment(code, { orderId, paymentId, amount })
 *        outcome "confirmed" | "already_confirmed" → show the booking ID (code, e.g. RS-AB12CD)
 *        outcome "refunded"                        → the dates were taken meanwhile; the dashboard has refunded in full automatically
 *   3. payment window closed / failed to start → releaseHold(code) so the dates are free again at once
 *
 * The dashboard decides every price, date clash and refund — the website only asks and reports.
 */
import { dashboard } from "./dashboard";
import { mobile10 } from "./mapping";

export type HoldRequest = {
  roomSlug: string; plan: "bb" | "meals"; checkIn: string; checkOut: string; adults: number; children: number; services: string[]; coupon?: string;
  consent: true; noticeVersion: string;
  guest: { name: string; phone: string; email?: string; bookingFor?: "self" | "other"; otherName?: string; otherPhone?: string; gstin?: string; company?: string; requests?: string[]; message?: string };
};
export const quote = (r: Omit<HoldRequest, "consent" | "noticeVersion" | "guest">) => dashboard<{ quote: { total: number; gst: number; discount: number } }>("POST", "/quote", r);
export const holdDates = (r: HoldRequest) =>
  dashboard<{ code: string; total: number; expiresAt: string }>("POST", "/holds", { ...r, guest: { ...r.guest, phone: mobile10(r.guest.phone), otherPhone: r.guest.otherPhone ? mobile10(r.guest.otherPhone) : undefined } });
export const attachOrder = (code: string, orderId: string) => dashboard("POST", `/holds/${encodeURIComponent(code)}/order`, { orderId });
export const releaseHold = (code: string) => dashboard("POST", `/holds/${encodeURIComponent(code)}/release`, {});
export const reportPayment = (code: string, p: { orderId: string; paymentId: string; amount: number }) =>
  dashboard<{ outcome: "confirmed" | "already_confirmed" | "refunded" | "refund_failed" }>("POST", `/bookings/${encodeURIComponent(code)}/payment`, p);
export const bookingSummary = (code: string) => dashboard("GET", `/bookings/${encodeURIComponent(code)}`);
