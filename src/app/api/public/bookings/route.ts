import { NextResponse } from "next/server";
import { z } from "zod";
import { gate, readJson } from "@/lib/publicApi";
import { createHold } from "@/lib/website";
import { audit } from "@/lib/auth";

const Body = z.object({
  roomSlug: z.string().min(1).max(80), checkIn: z.string(), checkOut: z.string(), adults: z.number().int().min(1).max(20), children: z.number().int().min(0).max(20).default(0),
  plan: z.enum(["bb", "meals"]).default("bb"), addOns: z.array(z.string().max(40)).max(10).default([]), coupon: z.string().max(40).optional(),
  name: z.string().min(1).max(120), phone: z.string().min(10).max(20), email: z.string().email().max(200).optional().or(z.literal("")),
  gstNumber: z.string().max(20).optional(), companyName: z.string().max(120).optional(), requests: z.string().max(1000).optional(),
  marketingConsent: z.boolean().default(false), whatsappConsent: z.boolean().default(false),
});

/**
 * STEP 1 of checkout. Creates a PENDING booking that holds the room for the hold window while the guest pays on Cashfree.
 * Price is computed here (authoritative). Returns { ref: "RS-AB12CD", total, holdUntil } → use `total` as the Cashfree order amount.
 * The booking becomes CONFIRMED only when /api/public/bookings/{ref}/payment reports the full amount.
 */
export async function POST(req: Request) {
  const blocked = gate(req, "hold", 20); if (blocked) return blocked;
  const p = Body.safeParse(await readJson(req));
  if (!p.success) return NextResponse.json({ ok: false, error: "invalid body", issues: p.error.issues }, { status: 400 });
  const r = await createHold({ ...p.data, email: p.data.email || undefined });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error, code: "code" in r ? r.code : undefined }, { status: r.status });
  await audit(null, "website_hold_created", "booking", r.ref);
  return NextResponse.json({ ok: true, ref: r.ref, total: r.total, holdUntil: r.holdUntil, status: r.bookingStatus }, { status: 201 });
}
