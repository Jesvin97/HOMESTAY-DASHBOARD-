# Keeping guest data safe (DPDP)

## Switch these on before launch (free, about 20 minutes, Cloudflare dashboard)
1. **Cloudflare Access in front of the dashboard** (Zero Trust > Access > Applications > Self-hosted). Add the dashboard's address and a policy "Allow" for your staff's email addresses only. Nobody else can even reach the login page. Leave `/api/public/*` and `/api/cron/*` outside the rule (they are signed or secret-protected and the website and scheduler call them): add a second "Bypass" application for those paths.
2. **Rate limiting** (Security > WAF > Rate limiting rules): rule 1, path `/login`, 10 requests per minute per IP, then block for 10 minutes. Rule 2, path starts with `/api/public/`, 60 requests per minute per IP.
3. **One login per staff member**, each with the authenticator app (it is required by default). Remove logins when someone leaves.
4. **Back up `DATA_KEY`** somewhere safe and separate (a password manager). If it is lost, stored Aadhaar numbers cannot be read. If it leaks, replace it and re-enter the IDs.
5. **Never put keys in chat, email or code.** Keys live only in the host's secret settings. If one is ever exposed, rotate it the same day (`WEBSITE_API_SECRET` in both the dashboard and the website; the Cashfree and Resend keys in their own sites).

## What the dashboard already does
- Aadhaar numbers: encrypted (AES-256-GCM) and deleted after the retention period (30 days by default).
- Callback requests are deleted after 90 days; other guest records follow `data_retention_years`.
- Login: authenticator code required, account lock after repeated wrong passwords, audit log of logins, exports and (new) every time a guest's page is opened (`guest_viewed`).
- Cloudflare encrypts the stored database. Names, phones and emails are not separately encrypted, so the access controls above matter most.

## If you think data has leaked (do these in order)
1. **Stop it:** rotate `SESSION_SECRET` (this logs everyone out), `WEBSITE_API_SECRET`, the Cloudflare API token and the Cashfree keys. Disable any staff login that may be involved.
2. **Keep evidence:** do not delete anything. Export the audit log (Settings > Audit) and note the time you found it.
3. **Find out what was exposed:** use the audit log (`guest_viewed`, `guest_data_exported`, `login_failed`) to see who looked at what, and when.
4. **Tell people:** under the DPDP Act the homestay must report a personal data breach to the Data Protection Board of India and to each affected guest, in the form and time the rules set. Get this from a DPDP advisor straight away. Do not wait to be sure of the details.
5. **Fix and write it down:** close the cause, and record what happened, what was exposed and what was done.

This file is a practical checklist, not legal advice. Please have a DPDP advisor review it.
