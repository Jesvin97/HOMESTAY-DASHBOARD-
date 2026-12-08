import { NextResponse } from "next/server";
import { gate } from "@/lib/publicApi";
import { db } from "@/lib/db";
import { last10 } from "@/lib/website";

/** GET ?phone=10digits → status for the website's confirmation page. Phone must match (no enumeration). */
export async function GET(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const blocked = gate(req, "lookup", 60); if (blocked) return blocked;
  const { ref } = await params; const phone = last10(new URL(req.url).searchParams.get("phone"));
  const b = await db.prepare("SELECT b.code,b.status,b.check_in,b.check_out,b.total,b.paid,b.hold_until,g.phone,r.name room FROM bookings b JOIN guests g ON g.id=b.guest_id JOIN rooms r ON r.id=b.room_id WHERE b.code=?").get<{ code: string; status: string; check_in: string; check_out: string; total: number; paid: number; hold_until: string | null; phone: string | null; room: string }>(ref.toUpperCase());
  if (!b || !phone || last10(b.phone) !== phone) return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true, ref: b.code, status: b.status === "confirmed" ? "paid" : b.status, roomName: b.room, checkIn: b.check_in, checkOut: b.check_out, total: b.total, paid: b.paid, holdUntil: b.hold_until });
}
