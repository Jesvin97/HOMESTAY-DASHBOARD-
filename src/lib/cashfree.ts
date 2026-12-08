/**
 * Cashfree refund to the guest's ORIGINAL payment method (the website takes payment through Cashfree).
 * Without CASHFREE_APP_ID / CASHFREE_SECRET_KEY the refund is SIMULATED (no money moves).
 * Endpoint per Cashfree PG docs (API version 2023-08-01): POST /pg/orders/{order_id}/refunds. Verify in Cashfree's sandbox before enabling live
 * (set CASHFREE_ENV=sandbox for https://sandbox.cashfree.com). `orderId` is the Cashfree order id the website stored as the booking's payment reference.
 */
export const cashfreeConfigured = () => !!(process.env.CASHFREE_APP_ID && process.env.CASHFREE_SECRET_KEY);

export type RefundResult = { ok: boolean; ref?: string; pending?: boolean; simulated?: boolean; error?: string };

export async function cashfreeRefund(o: { orderId: string; amount: number; refundId: string; note: string }): Promise<RefundResult> {
  if (!cashfreeConfigured()) return { ok: true, simulated: true, ref: "SIM-CF-" + Date.now().toString(36).toUpperCase() };
  const base = process.env.CASHFREE_ENV === "sandbox" ? "https://sandbox.cashfree.com" : "https://api.cashfree.com";
  try {
    const r = await fetch(`${base}/pg/orders/${encodeURIComponent(o.orderId)}/refunds`, {
      method: "POST",
      headers: { "x-client-id": process.env.CASHFREE_APP_ID!, "x-client-secret": process.env.CASHFREE_SECRET_KEY!, "x-api-version": "2023-08-01", "Content-Type": "application/json" },
      body: JSON.stringify({ refund_amount: o.amount, refund_id: o.refundId, refund_note: o.note.slice(0, 100), refund_speed: "STANDARD" }),
    });
    const j = (await r.json().catch(() => ({}))) as { cf_refund_id?: string | number; refund_status?: string; message?: string; code?: string };
    if (!r.ok) {
      // Same refund_id already submitted ⇒ treat as already processed (idempotent retry after a crash).
      if (/duplicate|already/i.test(`${j.code} ${j.message}`)) return { ok: true, pending: true, ref: o.refundId };
      return { ok: false, error: `Cashfree: ${j.message || r.status}` };
    }
    return { ok: true, ref: String(j.cf_refund_id ?? o.refundId), pending: j.refund_status !== "SUCCESS" };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}
