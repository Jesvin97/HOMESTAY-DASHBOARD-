import { NextResponse } from "next/server";
import { dashboard } from "../../../lib/dashboard";
import { toBooked, toUnavailable, type DashRoom } from "../../../lib/mapping";

// Replaces the website's own /api/availability (same URL, same JSON the front-end already reads).
//   ?in=YYYY-MM-DD&out=YYYY-MM-DD → { unavailable: ["heritage-room", …] }
//   ?room=<slug>                  → { booked: [{ from, to }, …] }
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const room = q.get("room");
  if (room) {
    const r = await dashboard<{ booked: { from: string; to: string }[] }>("GET", `/booked?room=${encodeURIComponent(room)}`);
    return NextResponse.json(r.ok ? toBooked(r.data.booked) : { booked: [] }, { headers: { "Cache-Control": "no-store" } });
  }
  const [inn, out] = [q.get("in") ?? "", q.get("out") ?? ""];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inn) || !/^\d{4}-\d{2}-\d{2}$/.test(out)) return NextResponse.json({ unavailable: [] });
  const r = await dashboard<{ rooms: DashRoom[] }>("GET", `/availability?checkIn=${inn}&checkOut=${out}&adults=1&children=0`);
  // If the dashboard can't be reached, say "nothing unavailable" — the hold step still refuses a taken room, so no double booking.
  return NextResponse.json(r.ok ? toUnavailable(r.data.rooms) : { unavailable: [] }, { headers: { "Cache-Control": "no-store" } });
}
