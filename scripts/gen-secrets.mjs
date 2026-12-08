// Generates the random secrets for a Cloudflare deployment and writes .deploy-secrets.json (gitignored).
// Fill in the 3 CLOUDFLARE_* values yourself, then:  npx wrangler secret bulk .deploy-secrets.json
import { randomBytes } from "node:crypto";
import { writeFileSync, existsSync } from "node:fs";
const out = ".deploy-secrets.json";
if (existsSync(out)) { console.error(`${out} already exists — refusing to overwrite (it may hold secrets you have already used). Delete it first if you really want new ones.`); process.exit(1); }
const hex = (n = 32) => randomBytes(n).toString("hex");
const secrets = {
  SESSION_SECRET: hex(), DATA_KEY: hex(), WEBSITE_API_SECRET: hex(), ICAL_TOKEN: hex(16), CRON_SECRET: hex(16), INBOUND_EMAIL_SECRET: hex(16),
  CLOUDFLARE_ACCOUNT_ID: "PASTE_YOUR_ACCOUNT_ID", CLOUDFLARE_D1_DATABASE_ID: "PASTE_THE_DATABASE_ID", CLOUDFLARE_API_TOKEN: "PASTE_THE_D1_EDIT_TOKEN",
  APP_URL: "PASTE_THE_WORKER_URL_AFTER_FIRST_DEPLOY",
};
writeFileSync(out, JSON.stringify(secrets, null, 2) + "\n", { mode: 0o600 });
console.log(`Wrote ${out}. Edit the PASTE_* values. KEEP A COPY of DATA_KEY (without it stored Aadhaar numbers are unreadable) and of WEBSITE_API_SECRET (the website needs the same value).`);
