import { NextResponse } from "next/server";
import { dashboard } from "../../../lib/dashboard";
import { fail, mobile10, toCancelDone, toCancelPreview, type DashBooking, type DashCancelOutcome, type DashCancelView } from "../../../lib/mapping";

// Replaces the website's /api/cancel. Body from the /book/cancel page: { ref: "RS-AB12CD", phone: "9876543210", action: "preview" | "confirm" }.
// The dashboard recomputes everything from the dates; nothing the browser sends can change the refund.
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { ref?: string; phone?: string; action?: string } | null;
  const code = String(b?.ref ?? "").trim().toUpperCase(), phone = mobile10(String(b?.phone ?? ""));
  if (!b || !code || !phone) return NextResponse.json(fail("Enter your booking ID and mobile number."), { status: 400 });
  if (b.action === "preview") {
    const r = await dashboard<{ booking: DashBooking; cancel: DashCancelView }>("POST", "/cancel/lookup", { code, phone });
    return r.ok ? NextResponse.json(toCancelPreview(r.data.booking, r.data.cancel)) : NextResponse.json(fail(r.error), { status: r.status === 404 ? 404 : 200 });
  }
  if (b.action === "confirm") {
    const r = await dashboard<DashCancelOutcome>("POST", "/cancel", { code, phone });
    return r.ok ? NextResponse.json(toCancelDone(r.data)) : NextResponse.json(fail(r.error), { status: 200 });
  }
  return NextResponse.json(fail("Unknown action."), { status: 400 });
}
