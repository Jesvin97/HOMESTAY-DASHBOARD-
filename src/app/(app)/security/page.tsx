import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { revokeSessionsAction } from "@/app/actions";
import { Card, Field, Flash, PageHeader, Table, Td, btn, btnGhost, inputCls } from "@/components/ui";

export default async function Security({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const sp = await searchParams; await requireUser("owner");
  const users = await db.prepare("SELECT id,email,name,role,active,locked_until,totp_enabled FROM users ORDER BY id").all() as { id: number; email: string; name: string; role: string; active: number; locked_until: string | null; totp_enabled: number }[];
  const sessions = await db.prepare("SELECT s.created_at,s.last_seen,s.ip,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked=0 ORDER BY s.last_seen DESC LIMIT 20").all() as { created_at: string; last_seen: string; ip: string; email: string }[];
  const audit = await db.prepare("SELECT ts,user_email,action,entity,entity_id,detail,ip FROM audit_log ORDER BY id DESC LIMIT 100").all() as { ts: string; user_email: string | null; action: string; entity: string | null; entity_id: string | null; detail: string | null; ip: string | null }[];
  return (
    <>
      <PageHeader title="Security & audit trail" sub={`Idle timeout ${process.env.IDLE_TIMEOUT_MIN || 15} min · absolute ${process.env.ABSOLUTE_TIMEOUT_HOURS || 8} h · lock after 5 failed sign-ins`} action={<form action={revokeSessionsAction}><button className={btnGhost}>Sign everyone else out</button></form>} />
      <Flash msg={sp.msg} err={sp.err} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Super admin (the only account)">
          {users.filter((u) => u.active).map((u) => <p key={u.id} className="text-sm">{u.name} · {u.email}{!u.totp_enabled && " · ⚠ MFA not set up"}{u.locked_until && new Date(u.locked_until) > new Date() && " · locked"}</p>)}
          <p className="mt-2 text-xs text-slate-500">One person runs this dashboard, so there is no user management and nobody else can be added from the web. Lost phone + backup codes? Run <code>npm run mfa:reset -- your@email</code> on the server.</p>
        </Card>
        <Card title="Active sessions"><ul className="space-y-1 text-xs text-slate-600">{sessions.map((s, i) => <li key={i}>{s.email} · {s.ip} · last active {s.last_seen.slice(0, 16).replace("T", " ")}</li>)}</ul></Card>
      </div>
      <Card title="Audit log (last 100 — prices, refunds, Aadhaar access, exports, logins)" className="mt-4">
        <Table head={["Time (UTC)", "User", "Action", "Target", "Detail"]}>{audit.map((a, i) => <tr key={i}><Td className="whitespace-nowrap text-xs">{a.ts}</Td><Td className="text-xs">{a.user_email ?? "—"}</Td><Td className="text-xs font-medium">{a.action}</Td><Td className="text-xs">{a.entity} {a.entity_id}</Td><Td className="max-w-xs truncate text-xs text-slate-500">{a.detail}</Td></tr>)}</Table>
      </Card>
    </>
  );
}
