import { NextResponse } from "next/server";
import { gate, readJson } from "@/lib/publicApi";
import { publicQuote } from "@/lib/website";

/** POST {roomSlug,checkIn,checkOut,adults,children,plan:"bb"|"meals",addOns:[slug],coupon} → authoritative price (the website must not compute its own). */
export async function POST(req: Request) {
  const blocked = gate(req, "quote", 120); if (blocked) return blocked;
  const b = await readJson(req);
  if (!b) return NextResponse.json({ ok: false, error: "invalid body" }, { status: 400 });
  const r = await publicQuote({
    roomSlug: String(b.roomSlug || ""), checkIn: String(b.checkIn || ""), checkOut: String(b.checkOut || ""), adults: Number(b.adults ?? 1), children: Number(b.children ?? 0),
    plan: b.plan ? String(b.plan) : undefined, addOns: Array.isArray(b.addOns) ? b.addOns.map(String).slice(0, 10) : [], coupon: b.coupon ? String(b.coupon).slice(0, 40) : undefined,
  });
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
