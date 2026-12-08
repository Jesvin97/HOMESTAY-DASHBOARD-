import { NextResponse } from "next/server";
import { gate, readJson } from "@/lib/publicApi";
import { applyPayment } from "@/lib/website";
import { audit } from "@/lib/auth";

/**
 * STEP 2 of checkout — call ONLY after the website has VERIFIED the Cashfree payment (server-side order status / signed webhook).
 * Body: { amount (₹), paymentRef (Cashfree order/payment id — idempotency key), method? }.
 * 200 → { confirmed:true } once the full amount is in. 409 {code:"dates_taken"} → the hold lapsed and someone else got the dates: REFUND IN FULL.
 */
export async function POST(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const blocked = gate(req, "pay", 60); if (blocked) return blocked;
  const b = await readJson(req); const { ref } = await params;
  const amount = Number(b?.amount), paymentRef = String(b?.paymentRef || "");
  if (!b || !Number.isFinite(amount) || amount <= 0 || paymentRef.length < 3 || paymentRef.length > 80) return NextResponse.json({ ok: false, error: "invalid body" }, { status: 400 });
  const r = await applyPayment(ref, { amount, paymentRef, method: b.method ? String(b.method).slice(0, 30) : undefined });
  await audit(null, "website_payment", "booking", ref, { ok: r.ok, amount });
  const { status, ...rest } = r;
  return NextResponse.json(rest, { status });
}
