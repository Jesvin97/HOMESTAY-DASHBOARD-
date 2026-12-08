/**
 * Signed client for the Homestay Desk dashboard API. Use ONLY from server code (route handlers / server actions) —
 * the secret must never reach a browser.   Env:  DASHBOARD_API_URL   DASHBOARD_API_SECRET (same value as the dashboard's WEBSITE_API_SECRET, ≥32 chars)
 *
 * Every request carries  x-timestamp (seconds)  x-nonce (one-time)  x-signature = hex(HMAC-SHA256(secret, ts\nnonce\nMETHOD\npath+query\nsha256hex(body))).
 */
import { createHash, createHmac, randomBytes } from "node:crypto";

export type DashboardResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string };

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");

export function signHeaders(secret: string, method: string, pathAndQuery: string, body: string, now = Date.now(), nonce = randomBytes(16).toString("hex")) {
  const ts = String(Math.floor(now / 1000));
  const sig = createHmac("sha256", secret).update([ts, nonce, method.toUpperCase(), pathAndQuery, sha256hex(body)].join("\n")).digest("hex");
  return { "x-timestamp": ts, "x-nonce": nonce, "x-signature": sig };
}

export async function dashboard<T = Record<string, unknown>>(method: "GET" | "POST", path: string, payload?: unknown): Promise<DashboardResult<T>> {
  const base = process.env.DASHBOARD_API_URL, secret = process.env.DASHBOARD_API_SECRET;
  if (!base || !secret) return { ok: false, status: 503, error: "Dashboard API is not configured." };
  const body = method === "GET" || payload === undefined ? "" : JSON.stringify(payload);
  const pathAndQuery = `/api/public${path}`;
  try {
    const res = await fetch(base.replace(/\/$/, "") + pathAndQuery, {
      method, cache: "no-store", body: body || undefined, signal: AbortSignal.timeout(10_000),
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...signHeaders(secret, method, pathAndQuery, body) },
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, status: res.status, error: String(json.error ?? "Request failed") };
    return { ok: true, status: res.status, data: json as T };
  } catch {
    return { ok: false, status: 502, error: "We couldn't reach the booking system. Please try again." };
  }
}
