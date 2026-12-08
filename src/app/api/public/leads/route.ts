import { NextResponse } from "next/server";
import { gate, readJson } from "@/lib/publicApi";
import { createLead } from "@/lib/website";

/** POST {kind:"callback", name, phone, note, consent:true} — the website's "call me back" form. */
export async function POST(req: Request) {
  const blocked = gate(req, "lead", 20); if (blocked) return blocked;
  const b = await readJson(req);
  const r = await createLead({ kind: String(b?.kind || "callback"), name: String(b?.name || ""), phone: String(b?.phone || ""), note: b?.note ? String(b.note) : "", consent: b?.consent === true });
  const { status, ...rest } = r;
  return NextResponse.json(rest, { status });
}
