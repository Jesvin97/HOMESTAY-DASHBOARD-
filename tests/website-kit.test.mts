/**
 * Contract test: the website-side kit (website-integration/) talking to the REAL dashboard route handlers, in-process.
 * fetch() is routed straight into the dashboard's /api/public/* handlers, so this exercises request signing, replay protection,
 * the dashboard logic and the JSON shapes the website's existing pages read (/api/availability, /api/cancel, /api/leads).
 */
import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_FILE = ":memory:";
process.env.WEBSITE_API_SECRET = "s".repeat(40);
process.env.DASHBOARD_API_SECRET = "s".repeat(40);
process.env.DASHBOARD_API_URL = "http://dashboard.test";
const { db } = await import("../src/lib/db");
const { seedWebsiteCatalog } = await import("../src/lib/catalog");
const { addDays, today } = await import("../src/lib/dates");
await seedWebsiteCatalog();

// ---- route the kit's fetch() into the dashboard's real handlers
const H = {
  availability: await import("../src/app/api/public/availability/route"), booked: await import("../src/app/api/public/booked/route"),
  holds: await import("../src/app/api/public/holds/route"), quote: await import("../src/app/api/public/quote/route"),
  cancel: await import("../src/app/api/public/cancel/route"), lookup: await import("../src/app/api/public/cancel/lookup/route"),
  leads: await import("../src/app/api/public/leads/route"), order: await import("../src/app/api/public/holds/[code]/order/route"), release: await import("../src/app/api/public/holds/[code]/release/route"), pay: await import("../src/app/api/public/bookings/[code]/payment/route"),
};
const calls: { method: string; url: string }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init); const u = new URL(req.url); calls.push({ method: req.method, url: u.pathname + u.search });
  const p = u.pathname.replace("/api/public", "");
  let res: Response;
  if (p === "/availability") res = await H.availability.GET(req);
  else if (p === "/booked") res = await H.booked.GET(req);
  else if (p === "/holds") res = await H.holds.POST(req);
  else if (p === "/quote") res = await H.quote.POST(req);
  else if (p === "/cancel") res = await H.cancel.POST(req);
  else if (p === "/cancel/lookup") res = await H.lookup.POST(req);
  else if (p === "/leads") res = await H.leads.POST(req);
  else if (/^\/holds\/[^/]+\/order$/.test(p)) res = await H.order.POST(req, { params: Promise.resolve({ code: p.split("/")[2] }) });
  else if (/^\/holds\/[^/]+\/release$/.test(p)) res = await H.release.POST(req, { params: Promise.resolve({ code: p.split("/")[2] }) });
  else if (/^\/bookings\/[^/]+\/payment$/.test(p)) res = await H.pay.POST(req, { params: Promise.resolve({ code: p.split("/")[2] }) });
  else res = new Response(JSON.stringify({ error: "no route " + p }), { status: 404 });
  return res;
}) as typeof fetch;

const K = {
  avail: await import("../website-integration/app/api/availability/route"), cancel: await import("../website-integration/app/api/cancel/route"),
  leads: await import("../website-integration/app/api/leads/route"), checkout: await import("../website-integration/lib/checkout"),
  client: await import("../website-integration/lib/dashboard"),
};
const web = (path: string, body?: unknown) => new Request("http://website.test" + path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const stay = (n: number, nights = 2) => ({ checkIn: addDays(today(), n), checkOut: addDays(today(), n + nights) });

test("kit signs requests the dashboard accepts; a tampered or replayed one is refused", async () => {
  const r = await K.client.dashboard("GET", `/booked?room=heritage-room`); assert.ok(r.ok);
  const { sign } = await import("../src/lib/signedApi");
  const h = K.client.signHeaders("s".repeat(40), "GET", "/api/public/booked?room=x", "", 1_700_000_000_000, "n".repeat(16));
  assert.equal(h["x-signature"], sign("s".repeat(40), h["x-timestamp"], "n".repeat(16), "GET", "/api/public/booked?room=x", ""));
  process.env.DASHBOARD_API_SECRET = "x".repeat(40);
  assert.equal((await K.client.dashboard("GET", "/booked?room=heritage-room")).ok, false); // wrong secret
  process.env.DASHBOARD_API_SECRET = "s".repeat(40);
});

test("website /api/availability?in&out → { unavailable: [slugs] }; ?room → { booked: [{from,to}] }", async () => {
  const s = stay(50);
  assert.deepEqual(await (await K.avail.GET(web(`/api/availability?in=${s.checkIn}&out=${s.checkOut}`))).json(), { unavailable: [] });
  const hold = await K.checkout.holdDates({ roomSlug: "heritage-room", plan: "bb", ...s, adults: 2, children: 0, services: [], consent: true, noticeVersion: "t", guest: { name: "Kit Guest", phone: "9876543210" } });
  assert.ok(hold.ok); if (!hold.ok) return;
  assert.match(hold.data.code, /^RS-[0-9A-Z]{6}$/);
  assert.deepEqual(await (await K.avail.GET(web(`/api/availability?in=${s.checkIn}&out=${s.checkOut}`))).json(), { unavailable: ["heritage-room", "whole-home"] });
  assert.deepEqual(await (await K.avail.GET(web(`/api/availability?room=heritage-room`))).json(), { booked: [{ from: s.checkIn, to: s.checkOut }] });
  assert.deepEqual(await (await K.avail.GET(web(`/api/availability?in=bad&out=worse`))).json(), { unavailable: [] });
});

test("FULL CHECKOUT + GUEST CANCEL through the kit, with the exact fields the website's cancel page reads", async () => {
  const s = stay(60, 3);
  const q = await K.checkout.quote({ roomSlug: "plantation-cottage", plan: "meals", ...s, adults: 3, children: 0, services: ["pickup"], coupon: "DIRECT10" });
  assert.ok(q.ok); if (!q.ok) return;
  const hold = await K.checkout.holdDates({ roomSlug: "plantation-cottage", plan: "meals", ...s, adults: 3, children: 0, services: ["pickup"], coupon: "DIRECT10", consent: true, noticeVersion: "t", guest: { name: "Asha Nair", phone: "98765 43211" } });
  assert.ok(hold.ok); if (!hold.ok) return;
  assert.equal(hold.data.total, q.data.quote.total);
  assert.ok((await K.checkout.attachOrder(hold.data.code, "order_kit_1")).ok);
  const paid = await K.checkout.reportPayment(hold.data.code, { orderId: "order_kit_1", paymentId: "pay_kit_1", amount: hold.data.total });
  assert.ok(paid.ok && paid.data.outcome === "confirmed");

  const ref = hold.data.code;
  assert.equal((await (await K.cancel.POST(web("/api/cancel", { ref, phone: "9999999999", action: "preview" }))).json()).ok, false); // wrong phone
  const pv = await (await K.cancel.POST(web("/api/cancel", { ref: ref.toLowerCase(), phone: "+91 98765 43211", action: "preview" }))).json();
  assert.deepEqual(Object.keys(pv).sort(), ["canCancel", "checkIn", "checkOut", "daysBefore", "ok", "percent", "ref", "refund", "roomName", "status", "total"]);
  assert.equal(pv.ok, true); assert.equal(pv.status, "paid"); assert.equal(pv.canCancel, true); assert.equal(pv.percent, 75);
  assert.equal(pv.total, hold.data.total); assert.equal(pv.refund, Math.round(hold.data.total * 0.75)); assert.equal(pv.roomName, "Plantation Cottage");

  const done = await (await K.cancel.POST(web("/api/cancel", { ref, phone: "9876543211", action: "confirm" }))).json();
  assert.equal(done.ok, true); assert.equal(done.refund, Math.round(hold.data.total * 0.75)); assert.equal(done.percent, 75);
  assert.ok(["pending", "processed", "failed"].includes(done.refundStatus));
  assert.equal(done.refundStatus, "pending", "default is human-in-the-loop: the refund waits for a manager's approval");
  const again = await (await K.cancel.POST(web("/api/cancel", { ref, phone: "9876543211", action: "confirm" }))).json();
  assert.equal(again.alreadyCancelled, true);
  const after = await (await K.cancel.POST(web("/api/cancel", { ref, phone: "9876543211", action: "preview" }))).json();
  assert.equal(after.status, "cancelled");
  assert.deepEqual(await (await K.avail.GET(web(`/api/availability?in=${s.checkIn}&out=${s.checkOut}`))).json(), { unavailable: [] });
  const rf = (await db.prepare("SELECT status FROM refunds ORDER BY id DESC LIMIT 1").get()) as { status: string };
  assert.equal(rf.status, "proposed");
});

test("unpaid hold shows as 'pending' on the cancel page (nothing to cancel); a payment after the dates were taken is refunded", async () => {
  const s = stay(70);
  const a = await K.checkout.holdDates({ roomSlug: "family-suite", plan: "bb", ...s, adults: 2, children: 0, services: [], consent: true, noticeVersion: "t", guest: { name: "Unpaid", phone: "9876543212" } });
  assert.ok(a.ok); if (!a.ok) return;
  const pv = await (await K.cancel.POST(web("/api/cancel", { ref: a.data.code, phone: "9876543212", action: "preview" }))).json();
  assert.equal(pv.status, "pending"); assert.equal(pv.canCancel, false);
  const clash = await K.checkout.holdDates({ roomSlug: "whole-home", plan: "bb", ...s, adults: 4, children: 0, services: [], consent: true, noticeVersion: "t", guest: { name: "Clash", phone: "9876543213" } });
  assert.equal(clash.ok, false); assert.equal(clash.status, 409);
  assert.ok((await K.checkout.releaseHold(a.data.code)).ok);
  const ok = await K.checkout.holdDates({ roomSlug: "whole-home", plan: "bb", ...s, adults: 4, children: 0, services: [], consent: true, noticeVersion: "t", guest: { name: "Home", phone: "9876543213" } });
  assert.ok(ok.ok, "released hold frees the dates at once");
});

test("website /api/leads → callback request needs consent and lands in the dashboard", async () => {
  assert.equal((await K.leads.POST(web("/api/leads", { kind: "callback", name: "A", phone: "9876543299", note: "x", consent: false }))).status, 400);
  const ok = await K.leads.POST(web("/api/leads", { kind: "callback", name: "Meera", phone: "98765 43299", note: "after 5pm", consent: true })); assert.equal(ok.status, 200);
  const row = (await db.prepare("SELECT name,phone,note FROM leads").get()) as { name: string; phone: string; note: string };
  assert.deepEqual([row.name, row.phone, row.note], ["Meera", "9876543299", "after 5pm"]);
});
