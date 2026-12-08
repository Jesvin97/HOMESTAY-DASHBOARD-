import crypto from "crypto";
export function checkApiKey(req: Request): boolean {
  const k = process.env.WEBSITE_API_KEY;
  const got = req.headers.get("x-api-key") || "";
  if (!k) return process.env.NODE_ENV !== "production"; // open only in dev
  const a = Buffer.from(got), b = Buffer.from(k);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

import { NextResponse } from "next/server";
import { limited, ipOf } from "./rateLimit";
/** Common gate for every public endpoint: shared-secret key (server-to-server) + per-IP rate limit. Returns a Response to send, or null to continue. */
export function gate(req: Request, bucket: string, max = 60): NextResponse | null {
  if (!checkApiKey(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (limited(`${bucket}:${ipOf(req)}`, max, 60_000)) return NextResponse.json({ ok: false, error: "too many requests" }, { status: 429 });
  return null;
}
export const readJson = async (req: Request) => (await req.json().catch(() => null)) as Record<string, unknown> | null;
