import { NextResponse } from "next/server";
import { gate, readJson } from "@/lib/publicApi";
import { publicCancel } from "@/lib/website";
import { audit } from "@/lib/auth";
import { limited } from "@/lib/rateLimit";

/** POST {ref, phone, action:"preview"|"confirm"} — exactly what the website's /book/cancel page sends. Always HTTP 200 with {ok:false,error} on a miss (the page reads body.ok). */
export async function POST(req: Request) {
  const blocked = gate(req, "cancel", 30); if (blocked) return blocked;
  const b = await readJson(req);
  const ref = String(b?.ref || ""), phone = String(b?.phone || ""), action = String(b?.action || "");
  if (limited("cancelref:" + ref.toUpperCase(), 8, 10 * 60_000)) return NextResponse.json({ ok: false, error: "Too many attempts. Please try again in a few minutes or call us." }, { status: 429 });
  const r = await publicCancel(ref, phone, action);
  if (action === "confirm") await audit(null, "website_cancel", "booking", ref.toUpperCase(), { ok: r.ok });
  return NextResponse.json(r);
}
