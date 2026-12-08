// Smoke test for a deployed dashboard: proves the website→dashboard channel works (signing, database, availability, quote, hold/release).
//   DASHBOARD_API_URL=https://… WEBSITE_API_SECRET=… node scripts/check-deploy.mjs [--hold]
// --hold also creates a REAL 25-minute hold for a fake guest and releases it at once (tests database writes). Needs Node 18+. No dependencies.
import { createHash, createHmac, randomBytes } from "node:crypto";
const base = (process.env.DASHBOARD_API_URL || "").replace(/\/$/, ""), secret = process.env.WEBSITE_API_SECRET || "";
if (!base || secret.length < 32) { console.error("Set DASHBOARD_API_URL and WEBSITE_API_SECRET (≥32 chars, same value as the Worker's secret)."); process.exit(2); }
const iso = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const sha = (s) => createHash("sha256").update(s).digest("hex");
async function call(method, path, payload, signed = true) {
  const body = payload === undefined ? "" : JSON.stringify(payload), p = "/api/public" + path, ts = String(Math.floor(Date.now() / 1000)), nonce = randomBytes(16).toString("hex");
  const headers = { "content-type": "application/json" };
  if (signed) Object.assign(headers, { "x-timestamp": ts, "x-nonce": nonce, "x-signature": createHmac("sha256", secret).update([ts, nonce, method, p, sha(body)].join("\n")).digest("hex") });
  const t0 = Date.now();
  try { const r = await fetch(base + p, { method, headers, body: body || undefined }); return { status: r.status, json: await r.json().catch(() => null), ms: Date.now() - t0 }; }
  catch (e) { return { status: 0, json: { error: String(e.message) }, ms: Date.now() - t0 }; }
}
let bad = 0; const ok = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); if (!cond) bad++; };

const home = await fetch(base + "/login").catch(() => null);
ok("dashboard is up (GET /login → 200)", home?.status === 200, home ? `HTTP ${home.status}` : "unreachable — check the URL");
const un = await call("GET", `/availability?checkIn=${iso(60)}&checkOut=${iso(62)}&adults=2&children=0&plan=bb`, undefined, false);
ok("unsigned request is refused (401/503)", [401, 503].includes(un.status), `HTTP ${un.status}`);
const av = await call("GET", `/availability?checkIn=${iso(60)}&checkOut=${iso(62)}&adults=2&children=0&plan=bb`);
ok("signed availability works", av.status === 200 && Array.isArray(av.json?.rooms), av.status === 200 ? `${av.json.rooms.length} rooms, ${av.ms} ms` : `HTTP ${av.status} ${JSON.stringify(av.json)}`);
if (av.status === 503) console.log("      → 503 means WEBSITE_API_SECRET is missing or <32 chars on the Worker.");
if (av.status === 401) console.log("      → 401: the secret here differs from the Worker's WEBSITE_API_SECRET, or your clock is >5 min off.");
const slugs = (av.json?.rooms || []).map((r) => r.slug);
ok("the 4 website rooms exist (run `npm run seed:catalog` if not)", ["heritage-room", "plantation-cottage", "family-suite", "whole-home"].every((s) => slugs.includes(s)), slugs.join(", "));
const q = await call("POST", "/quote", { roomSlug: "heritage-room", plan: "bb", checkIn: iso(60), checkOut: iso(62), adults: 2, children: 0, services: [], coupon: "" });
ok("quote: Heritage Room 2 nights B&B = ₹9,450 (₹9,000 + 5% GST)", q.status === 200 && q.json?.quote?.total === 9450, q.status === 200 ? `₹${q.json.quote.total}` : `HTTP ${q.status} ${JSON.stringify(q.json)}`);
const bk = await call("GET", "/booked?room=heritage-room");
ok("booked-dates endpoint works", bk.status === 200 && Array.isArray(bk.json?.booked));
if (process.argv.includes("--hold")) {
  const h = await call("POST", "/holds", { roomSlug: "heritage-room", plan: "bb", checkIn: iso(200), checkOut: iso(201), adults: 2, children: 0, services: [], consent: true, noticeVersion: "deploy-check", guest: { name: "Deploy Check", phone: "9000000000" } });
  ok("hold (database WRITE) creates an RS- booking id", h.status === 200 && /^RS-[0-9A-Z]{6}$/.test(h.json?.code || ""), h.json?.code || `HTTP ${h.status} ${JSON.stringify(h.json)}`);
  if (h.json?.code) {
    const r = await call("POST", `/holds/${h.json.code}/release`, {});
    ok("hold released again", r.status === 200, `HTTP ${r.status}`);
    console.log(`      → open the dashboard Bookings → Cancelled: you will see ${h.json.code} ("Deploy Check") — that proves the website can write into the dashboard.`);
  }
}
console.log(bad ? `\n${bad} check(s) FAILED.` : "\nAll checks passed — the website can talk to this dashboard.");
process.exit(bad ? 1 : 0);
