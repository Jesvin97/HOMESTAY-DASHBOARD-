import { NextResponse } from "next/server";
import { dashboard } from "../../../lib/dashboard";
import { mobile10 } from "../../../lib/mapping";

// Replaces the website's /api/leads ("Request a callback"). Body: { kind:"callback", name, phone, note, consent:true }.
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { name?: string; phone?: string; note?: string; consent?: boolean } | null;
  if (!b) return NextResponse.json({ ok: false }, { status: 400 });
  const r = await dashboard("POST", "/leads", { name: b.name, phone: mobile10(String(b.phone ?? "")), note: b.note, consent: b.consent === true, noticeVersion: process.env.NEXT_PUBLIC_PRIVACY_NOTICE_VERSION ?? "2026-11-b" });
  return NextResponse.json({ ok: r.ok }, { status: r.ok ? 200 : r.status });
}
