import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isRoomFree, quote } from "@/lib/pricing";
import { isValidDate, nightsBetween, today } from "@/lib/dates";
import { gate } from "@/lib/publicApi";
import { expireUnpaidHolds } from "@/lib/bookings";
import { bookedNights, unavailableSlugs } from "@/lib/website";

/**
 * Same shapes the website's front-end already consumes:
 *   GET ?in=YYYY-MM-DD&out=YYYY-MM-DD  → { unavailable: ["heritage-room", …] }
 *   GET ?room=<slug>                   → { booked: ["YYYY-MM-DD", …] }   (nights that can't be booked)
 * Legacy detailed listing: GET ?checkIn=&checkOut=&guests=&coupon=
 */
export async function GET(req: Request) {
  const blocked = gate(req, "avail", 120); if (blocked) return blocked;
  const u = new URL(req.url);
  await expireUnpaidHolds();
  const [inn, out, room] = [u.searchParams.get("in"), u.searchParams.get("out"), u.searchParams.get("room")];
  if (room) return NextResponse.json({ booked: await bookedNights(room) });
  if (inn || out) {
    if (!isValidDate(inn || "") || !isValidDate(out || "") || nightsBetween(inn!, out!) < 1) return NextResponse.json({ error: "invalid dates" }, { status: 400 });
    return NextResponse.json({ unavailable: await unavailableSlugs(inn!, out!) });
  }
  const ci = u.searchParams.get("checkIn") || "", co = u.searchParams.get("checkOut") || "";
  const guests = Number(u.searchParams.get("guests") || 1);
  if (!isValidDate(ci) || !isValidDate(co) || nightsBetween(ci, co) < 1 || nightsBetween(ci, co) > 60 || ci < today()) return NextResponse.json({ error: "invalid dates" }, { status: 400 });
  const rooms = await db.prepare("SELECT id,slug,name,type,capacity,description FROM rooms WHERE active=1 AND capacity>=?").all<{ id: number; slug: string | null; name: string; type: string; capacity: number; description: string }>(guests);
  const free = (await Promise.all(rooms.map(async (r) => ((await isRoomFree(r.id, ci, co)) ? r : null)))).filter((r) => r !== null);
  const out2 = await Promise.all(free.map(async (r) => {
    const q = await quote({ roomId: r.id, checkIn: ci, checkOut: co, couponCode: u.searchParams.get("coupon") });
    const photos = await db.prepare("SELECT url,caption FROM photos WHERE room_id=? ORDER BY sort").all(r.id);
    return { ...r, nights: q.nights, roomAmount: q.roomAmount, discount: q.discount, gst: q.gst, total: q.total, couponError: q.couponError ?? null, photos };
  }));
  return NextResponse.json({ rooms: out2 });
}
