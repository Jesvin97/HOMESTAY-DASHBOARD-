import { applyWebsiteConfig } from "../src/lib/websiteConfig";
import { migrate, usingD1 } from "../src/lib/db";
(async () => {
  await migrate();
  const r = await applyWebsiteConfig();
  console.log(`Website catalogue applied to ${usingD1 ? "Cloudflare D1" : "local SQLite"}:`, r, "\nCancellation policy: ≥16d 75%, ≥3d 50%, else 0%. GST 5% flat. Extra adult ₹1200/night.");
})().catch((e) => { console.error(e); process.exit(1); });
