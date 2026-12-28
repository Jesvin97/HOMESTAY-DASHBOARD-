import { signedRoute } from "@/lib/publicRoute";
import { publicCatalog } from "@/lib/onlineBookings";

/** GET /api/public/catalog -> what the owner has set in the dashboard that the website shows: add-ons, GST %, refund tiers, gateway fee. */
export async function GET(req: Request) {
  return signedRoute(req, async () => publicCatalog());
}
