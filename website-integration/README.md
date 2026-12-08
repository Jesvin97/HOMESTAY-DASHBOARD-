# Website kit

Drop-in server code for the guest website (Next.js app router). Full instructions: **../INTEGRATION.md** ("Website side").

1. Copy `lib/*` → your `lib/` (or `src/lib/`) and `app/api/{availability,cancel,leads}` → your `app/api/` (or `src/app/api/`), **replacing** the website's own three routes.
2. Set the env vars from `.env.example` on the website (server side).
3. Wire `lib/checkout.ts` into the Cashfree checkout (hold → pay → verify → `reportPayment`).
4. Dashboard side: set `WEBSITE_API_SECRET` to the same value, run `npm run db:migrate` and `npm run seed:catalog`.

Tested in `tests/website-kit.test.mts` against the real dashboard handlers.
