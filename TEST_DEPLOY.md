# Test deployment to Cloudflare — step by step (≈30 min)

**Goal:** a separate Cloudflare Worker running the dashboard, so you can watch it react while the website (a Vercel *preview*, not the live site) talks to it.
You do the account steps (I never see your passwords or tokens). Every command below has been run locally; the only part I couldn't run is your Cloudflare account.

> Why a Worker, not "Pages"? Pages' Next.js adapter is deprecated and can't run this app's Node code (encryption, bcrypt). A Worker is the same Cloudflare product family and the same dashboard. See DEPLOY.md.

**You need:** Node 22+, git, a Cloudflare account (free plan works), a Vercel preview of the website (step 9). Windows users: run in PowerShell and replace `export X=Y` with `$env:X="Y"`.

---
## Part A — get the code
1. `git clone <your repo URL> && cd HOMESTAY-DASHBOARD-` then `git checkout ccr-7ba6984e-u2ag05`
2. `npm ci`
3. Quick sanity check (optional, 1 min): `npm test` → should say `# fail 0`.

## Part B — Cloudflare account
4. `npx wrangler login` — a browser opens, click **Allow**. Then `npx wrangler whoami` and **copy your Account ID** (32 hex characters).
5. Create the database: `npx wrangler d1 create homestay-test` → copy the **`database_id`** it prints (a UUID). *(Use a NEW empty database for the test.)*
6. Create the **app→database token** (the app talks to D1 over its REST API):
   Cloudflare dashboard → top-right profile → **My Profile → API Tokens → Create Token → Create Custom Token**
   - Permissions: **Account → D1 → Edit**
   - Account Resources: **Include → your account**
   - Create, then **copy the token** (shown once). Keep it private.

## Part C — create the tables and first data (run on your computer, pointing at the new D1)
7. Put the three values in your shell (this is only for the next 3 commands):
   ```bash
   export CLOUDFLARE_ACCOUNT_ID=<account id from step 4>
   export CLOUDFLARE_D1_DATABASE_ID=<database_id from step 5>
   export CLOUDFLARE_API_TOKEN=<token from step 6>
   ```
8. ```bash
   npm run db:migrate          # creates all tables
   npm run seed:catalog        # loads the website's 4 rooms, 4 add-ons, 3 coupons, 5% GST, cancellation policy
   OWNER_EMAIL=you@yourdomain.in npm run create-owner     # prints a one-time password
   ```
   *(Optional, only if you want charts full of fake data: `npm run seed` — adds ~200 demo bookings and demo logins. Skip it for a clean communication test.)*

## Part D — deploy the Worker
9. ```bash
   npm run cf:deploy
   ```
   It builds and uploads, then prints your URL: `https://homestay-dashboard.<your-subdomain>.workers.dev` — **copy it**.
10. Create the secrets file and fill it in:
    ```bash
    npm run gen-secrets         # writes .deploy-secrets.json (random secrets already filled in; gitignored)
    ```
    Open `.deploy-secrets.json` and replace the four `PASTE_…` values: account id (step 4), database id (step 5), token (step 6), and `APP_URL` = the Worker URL from step 9.
    **Copy `DATA_KEY` and `WEBSITE_API_SECRET` somewhere safe** (a password manager).
    Upload them: `npx wrangler secret bulk .deploy-secrets.json`
11. *(Optional, for refund tests)* Cashfree **sandbox** keys: `npx wrangler secret put CASHFREE_APP_ID`, `npx wrangler secret put CASHFREE_SECRET_KEY`, `npx wrangler secret put CASHFREE_ENV` (type `sandbox`). Without them refunds are *simulated* — no money moves, and that is fine for this test.

## Part E — check the dashboard itself
12. Open the Worker URL → sign in with the owner email + one-time password → scan the QR code with an authenticator app → save the backup codes → choose a new password.
13. Prove the website channel works (no website needed yet):
    ```bash
    DASHBOARD_API_URL=<Worker URL> WEBSITE_API_SECRET=<value from .deploy-secrets.json> npm run check-deploy -- --hold
    ```
    Expect 8 × `PASS`. Then in the dashboard open **Bookings → Cancelled**: you'll see a `RS-XXXXXX` "Deploy Check" booking — that was created through the same signed API the website uses.
    - `401` → the secret differs, or your computer's clock is >5 min wrong · `503` → `WEBSITE_API_SECRET` missing on the Worker · `500` → the D1 token/ids are wrong (`npx wrangler tail` shows why).

## Part F — connect the website (use a Vercel PREVIEW so the live site is untouched)
14. In the website repo make a branch, e.g. `dashboard-connect`.
15. Copy from this repo's `website-integration/`: `lib/dashboard.ts`, `lib/mapping.ts`, `lib/checkout.ts` → website `lib/` (or `src/lib/`); and the three folders `app/api/availability`, `app/api/cancel`, `app/api/leads` → website `app/api/` (or `src/app/api/`) — **replace** the website's own versions.
16. Vercel → website project → **Settings → Environment Variables**, add for **Preview** only (server-side, NOT `NEXT_PUBLIC_`):
    `DASHBOARD_API_URL` = the Worker URL · `DASHBOARD_API_SECRET` = the same `WEBSITE_API_SECRET` · `NEXT_PUBLIC_PRIVACY_NOTICE_VERSION` = `2026-11-b`
17. Push the branch → Vercel builds a preview URL. (The Cashfree checkout wiring in `lib/checkout.ts` is a developer task — see its header comment; steps 18–20 below work without it.)

## Part G — watch both sides react (keep the dashboard open in one tab, the website preview in another)
| Do this on the website preview | You should see in the dashboard |
|---|---|
| Pick dates on a room page | nothing (read-only). Rooms already booked show "Already booked: …" |
| Fill "Request a callback" (tick consent) | **Inbox & complaints → Callback requests** gets the entry; Overview shows it |
| Create a booking from the dashboard (Bookings → New, room *Heritage Room*) then reload the website room page | the website now lists those dates as booked; the Whole Home is unavailable too |
| (once checkout is wired) tap Pay | **Bookings** shows a `pending` `RS-…` booking, rooms blocked, Overview "awaiting full payment" |
| (once wired) complete a Cashfree test payment | the booking turns `confirmed` and appears in revenue; guest confirmation email is sent by you in one click |
| Website → Cancel a booking (ID + phone) | **Refunds** shows the refund waiting for a manager; Approve → "SIMULATED" (or real Cashfree refund with keys) |

Live logs while you click: `npx wrangler tail` (Ctrl-C to stop).

## Part H — what to send me back (never send secrets)
- The Worker URL, and the output of `npm run check-deploy -- --hold`.
- Any error text from `npx wrangler tail` or the browser.
- The website repo name / Vercel preview URL if you want me to review the website side.
- Answers to the open questions in QUESTIONS.md #17–26 (especially: does the website already keep bookings in its own database?).

## Cleanup / rollback
- Remove the test: `npx wrangler delete homestay-dashboard` and `npx wrangler d1 delete homestay-test`.
- The test secrets are throw-away: when you go live, generate new ones (`rm .deploy-secrets.json && npm run gen-secrets`) and re-upload.
- Before real guests: put **Cloudflare Access** in front of the dashboard hostname and add a WAF rate-limit rule on `/login`.
