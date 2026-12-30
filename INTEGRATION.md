# Website ↔ dashboard integration

The **dashboard is the single source of truth**: rooms, prices, availability, bookings, payments, refunds, callback requests.
The website never touches the database. It calls the dashboard's signed API from its **server** (never from the browser).

## Set up
1. Dashboard `.env`: `WEBSITE_API_SECRET` (≥32 chars), and for refunds `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV`.
2. Create/upgrade tables: `npm run db:migrate` (adds the new columns safely; works on local SQLite and Cloudflare D1).
3. Load the website's rooms, add-ons, coupons and matching settings: `npm run seed:catalog` (safe to repeat; never overwrites the owner's edits).
4. Website `.env.local`: `DASHBOARD_API_URL` (e.g. `http://localhost:3002`) and the same `DASHBOARD_API_SECRET`.

## Signing every request
Headers: `x-timestamp` (seconds), `x-nonce` (16-64 chars, never reused), `x-signature` =
`hex( HMAC-SHA256( secret, timestamp \n nonce \n METHOD \n path+query \n sha256hex(body) ) )`.
Rejected if the signature is wrong, the request is older than 5 minutes, or the nonce was seen before. `GET` has an empty body.

## Endpoints (all under `/api/public`)
| Method & path | Purpose |
|---|---|
| `GET /availability?checkIn&checkOut&adults&children&plan&services&coupon` | Every room: `available`, reason, price |
| `POST /quote` | Price for one room (add-ons by code, coupon, plan) |
| `GET /booked?room=slug` | Date ranges already taken for a room |
| `POST /holds` | Hold the dates for a guest about to pay (409 if taken); returns `code`, `total`, `expiresAt` |
| `POST /holds/{code}/order` `{orderId}` | Remember the Cashfree order for the hold |
| `POST /holds/{code}/release` | Payment could not start: give the dates back |
| `POST /bookings/{code}/payment` `{orderId,paymentId,amount}` | A payment the website VERIFIED with Cashfree. Confirms if amount = total and dates are free; otherwise full automatic refund |
| `GET /bookings/{code}` | Public summary (first name, last 4 phone digits) |
| `POST /cancel/lookup` `{code,phone}` | The booking and today's refund |
| `POST /cancel` `{code,phone}` | Cancel and refund per policy (once only) |
| `POST /leads` | "Request a callback" |

## Rules enforced here (the website can't override them)
* Prices are always recalculated here. Past check-in dates are refused; **today is allowed** (same-day booking).
* Dates are taken in one atomic database step: no two bookings overlap; the **whole house clashes with every room**.
* An unpaid website hold lapses after *Settings → website hold minutes* (default 25). The Cashfree order should expire sooner (16 min).
* Refund % = policy by days before check-in (default 16+ days 75%, 3-15 days 50%, last 3 days 0%), edited in Settings. Refund goes to the original payment method through Cashfree; a cancellation can only be refunded once.
* If a guest pays after another guest took the dates, they are refunded in full automatically.

---

## Website side: `website-integration/` (copy into the website repo)

The website's pages already call `/api/availability`, `/api/cancel` and `/api/leads` on **its own** server. The kit replaces those three route files so the **same URLs and JSON shapes** now come from the dashboard — the website's front-end needs no change.

| Copy | To (website repo) | Purpose |
|---|---|---|
| `lib/dashboard.ts`, `lib/mapping.ts`, `lib/checkout.ts` | `lib/` (or `src/lib/`) | signed client, pure translators, the 3 calls around a Cashfree payment |
| `app/api/availability/route.ts` | `app/api/availability/` | `?in&out` → `{unavailable:[slug]}` · `?room=slug` → `{booked:[{from,to}]}` |
| `app/api/cancel/route.ts` | `app/api/cancel/` | page sends `{ref, phone, action:"preview"\|"confirm"}` |
| `app/api/leads/route.ts` | `app/api/leads/` | "request a callback" |

Website `.env` (server only, **never** `NEXT_PUBLIC_`): `DASHBOARD_API_URL=https://<your dashboard>` and `DASHBOARD_API_SECRET=<same value as the dashboard's WEBSITE_API_SECRET>`.
Checkout: wire `lib/checkout.ts` into the existing Cashfree flow — read its header comment (hold → create order for exactly `total` → verify payment yourself → `reportPayment`; `releaseHold` if the guest abandons).

**Proven, not assumed:** `tests/website-kit.test.mts` routes the kit's `fetch` into the dashboard's real handlers and checks request signing, replay refusal, hold/clash/whole-home, payment → confirmed, cancel preview/confirm with the exact fields the website's cancel page reads, and callbacks. `tests/parity.test.mts` checks the dashboard's price equals the website's own price formula for 3,000+ combinations.

### Things the dashboard fixes so the two agree
* **Booking IDs are `RS-AB12CD`.** The website's cancel page only accepts `RS-` + 6 letters/digits; the old `HS-2611-XXXXXX` IDs could never have been cancelled online. (Prefix: Settings → booking prefix.)
* **Guest limits** per room: Heritage 3 adults + 1 child, Cottage 3 + 2, Suite 4 + 2, Whole Home 10 + 4 — the website's own limits, not just a total head-count.
* **EARLY30** (“₹750 off, booked 30+ days ahead”) now really requires booking 30+ days ahead (new coupon rule *Book at least … days ahead*).
* **Refunds wait for a manager by default** (`auto_refund_online = 0`, human in the loop). Switch on automatic refunds in Settings if the owner wants the website's “refund at once” behaviour.

### What I could not see or do
No access to the website's repository, its Vercel project, its Cashfree account, or whatever database it uses today. The website is currently a template (placeholder names/prices/phone, `/api/availability` returns an empty list), so these files have **not** been deployed to it. See QUESTIONS.md.

## Two rooms in one booking

`/api/public/quote` and `/api/public/holds` accept `extraRoomSlug` for a second room: one booking, one payment, one cancellation.
Run `npm run db:migrate` before deploying (adds `bookings.extra_room_id`). Room revenue reports count the whole booking under the first room.
