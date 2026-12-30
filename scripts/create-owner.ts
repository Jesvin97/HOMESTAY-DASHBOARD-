// Clean production start (no demo data): creates the first OWNER login. Works on local SQLite and Cloudflare D1 (same env vars as the app).
//   OWNER_EMAIL=you@domain.in OWNER_PASSWORD='a-long-passphrase-123A' npm run create-owner      (omit OWNER_PASSWORD to get a random one printed once)
import crypto from "crypto";
import { db, migrate } from "../src/lib/db";
import { hashPassword, passwordProblem } from "../src/lib/auth";

(async () => {
  const email = (process.env.OWNER_EMAIL || "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) { console.error("Set OWNER_EMAIL=you@yourdomain.in"); process.exit(1); }
  // The password hash is tied to DATA_KEY: without the live one, the deployed dashboard would refuse the login.
  if (process.env.CLOUDFLARE_D1_DATABASE_ID && !process.env.DATA_KEY) { console.error("Set DATA_KEY to the same value the Worker uses."); process.exit(1); }
  const pw = process.env.OWNER_PASSWORD || crypto.randomBytes(9).toString("base64url") + "aA1";
  const bad = passwordProblem(pw);
  if (bad) { console.error(bad); process.exit(1); }
  await migrate();
  if (await db.prepare("SELECT 1 FROM users WHERE email=?").get(email)) { console.error("That user already exists."); process.exit(1); }
  await db.prepare("INSERT INTO users(email,name,password_hash,role,must_change_password) VALUES (?,?,?,?,1)").run(email, "Owner", await hashPassword(pw), "owner");
  console.log(`Owner created: ${email}${process.env.OWNER_PASSWORD ? "" : `\nPassword (shown once): ${pw}`}\nAt first sign-in you will set up an authenticator app and change the password.`);
})().catch((e) => { console.error(e); process.exit(1); });
