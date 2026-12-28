/** Test-only: the old sample prices and the whole-home limits, so the pricing/clash tests keep exact numbers. The real catalog is the owner's to set. */
export async function sampleRooms(db: { prepare: (s: string) => { run: (...a: unknown[]) => Promise<unknown> } }) {
  const set = (slug: string, p: number, m: number, occ: number, ma: number, mc: number) =>
    db.prepare("UPDATE rooms SET base_price=?, meals_extra=?, base_occupancy=?, max_adults=?, max_children=? WHERE slug=?").run(p, m, occ, ma, mc, slug);
  await set("room-1", 4500, 1700, 2, 3, 1);
  await set("room-2", 5500, 1900, 2, 3, 2);
  await set("room-3", 7800, 2800, 4, 4, 2);
  await db.prepare("UPDATE rooms SET base_price=21000, meals_extra=7000, base_occupancy=8, max_adults=10, max_children=4 WHERE slug='whole-home'").run();
  await db.prepare("UPDATE settings SET value='0' WHERE key='gateway_fee_pct'").run();
  for (const [code, name, price, unit] of [["pickup", "Airport pickup", 1800, "one way"], ["dinner", "Candlelight dinner", 2500, "for two"], ["cooking", "Cooking class", 1200, "per stay"], ["spa", "Ayurveda massage", 2200, "60 min"]] as const)
    await db.prepare("INSERT INTO services(code,name,category,price,unit,included,active) VALUES (?,?,'Add-on',?,?,0,1)").run(code, name, price, unit);
}
