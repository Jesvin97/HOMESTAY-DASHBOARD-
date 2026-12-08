import { db } from "@/lib/db";
import { requireUser, can } from "@/lib/auth";
import { updateLeadAction, deleteLeadAction } from "@/app/actions";
import { Card, Flash, PageHeader, Table, Td, Badge, btnGhost, inputCls } from "@/components/ui";
import { fmtDate } from "@/lib/dates";

type L = { id: number; kind: string; name: string; phone: string; note: string | null; status: string; outcome: string | null; created_at: string };

export default async function Leads({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const sp = await searchParams; const u = await requireUser();
  const rows = await db.prepare("SELECT id,kind,name,phone,note,status,outcome,created_at FROM leads ORDER BY (status='new') DESC, id DESC LIMIT 200").all<L>();
  return (
    <>
      <PageHeader title="Callback requests" sub="From the website's “call me back” form. Each guest ticked consent to be called; entries are deleted after 90 days." />
      <Flash msg={sp.msg} err={sp.err} />
      <Card>
        <Table head={["When", "Who", "Note", "Status", "Follow-up"]} empty={rows.length ? undefined : "No callback requests yet."}>
          {rows.map((l) => (
            <tr key={l.id}>
              <Td className="whitespace-nowrap">{fmtDate(l.created_at)}</Td>
              <Td><b>{l.name}</b><div><a className="text-brand-700 hover:underline" href={`tel:+91${l.phone}`}>+91 {l.phone}</a> · <a className="text-brand-700 hover:underline" href={`https://wa.me/91${l.phone}`} target="_blank" rel="noreferrer">WhatsApp</a></div></Td>
              <Td className="max-w-xs text-xs text-slate-600">{l.note}</Td>
              <Td><Badge v={l.status === "new" ? "open" : l.status === "contacted" ? "in_progress" : "resolved"} /> <span className="text-xs capitalize text-slate-500">{l.status}</span></Td>
              <Td>
                <form action={updateLeadAction} className="flex flex-col gap-1"><input type="hidden" name="id" value={l.id} />
                  <select name="status" defaultValue={l.status} className={inputCls}><option value="new">new</option><option value="contacted">contacted</option><option value="converted">converted to booking</option><option value="closed">closed</option></select>
                  <input name="outcome" defaultValue={l.outcome ?? ""} placeholder="What happened?" className={inputCls} /><button className={btnGhost}>Save</button></form>
                {can(u, "manager") && <form action={deleteLeadAction}><input type="hidden" name="id" value={l.id} /><button className="mt-1 text-xs text-rose-600 hover:underline">delete</button></form>}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
