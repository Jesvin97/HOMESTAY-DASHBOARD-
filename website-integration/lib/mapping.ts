/** 10-digit Indian mobile: strips spaces, +91 and a leading 0 (the dashboard only accepts clean 10 digits). */
export const mobile10 = (p: string) => { let d = (p || "").replace(/\D/g, ""); if (d.length > 10 && d.startsWith("91")) d = d.slice(2); else if (d.length > 10 && d.startsWith("0")) d = d.slice(1); return d.slice(0, 10); };

/** Pure translators between the dashboard API and the shapes the website's existing pages already expect. */

export type DashRoom = { slug: string; name: string; available: boolean; reason?: string };
/** /api/availability?in&out  →  { unavailable: [slug,…] }.  Guests are checked later, so only real clashes count here. */
export const toUnavailable = (rooms: DashRoom[]) => ({ unavailable: rooms.filter((r) => !r.available && r.reason !== "too_many_guests").map((r) => r.slug) });

/** /api/availability?room=slug  →  { booked: [{from,to},…] }  (the room page prints "Already booked: from to …"). */
export const toBooked = (booked: { from: string; to: string }[]) => ({ booked });

export type DashBooking = { code: string; status: string; confirmed: boolean; roomName: string; checkIn: string; checkOut: string; paid: number };
export type DashCancelView = { canCancel: boolean; daysBefore: number; percent: number; refund: number; alreadyCancelled: boolean };
/** action "preview" on /book/cancel. status: "paid" = confirmed, "cancelled", anything else = not confirmed. */
export const toCancelPreview = (b: DashBooking, c: DashCancelView) => ({
  ok: true as const, ref: b.code, roomName: b.roomName, checkIn: b.checkIn, checkOut: b.checkOut, total: b.paid,
  status: b.status === "cancelled" ? "cancelled" : b.confirmed ? "paid" : "pending", canCancel: c.canCancel && b.confirmed, daysBefore: c.daysBefore, percent: c.percent, refund: c.refund,
});
export type DashCancelOutcome = { refund: number; percent: number; refundStatus: "none" | "paid" | "processing" | "failed" | "awaiting_approval"; alreadyCancelled: boolean };
/** action "confirm". The page shows "processed" / "failed" / anything else = "on its way". */
export const toCancelDone = (o: DashCancelOutcome) => ({
  ok: true as const, alreadyCancelled: o.alreadyCancelled, refund: o.refund, percent: o.percent,
  refundStatus: o.refundStatus === "paid" ? "processed" : o.refundStatus === "failed" ? "failed" : "pending",
});
export const fail = (error: string) => ({ ok: false as const, error });
