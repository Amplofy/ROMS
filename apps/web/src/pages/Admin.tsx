import { useEffect, useState } from "react";
import { api, dateTime, put, type AuditEntry, type Me, type Setting } from "../api";
import { Badge, Card } from "../ui";

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
}

export function Admin({ me }: { me: Me }) {
  const [settings, setSettings] = useState<Setting[] | null>(null);
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const canConfig = me.permissions.includes("config:write");
  const canUsers = me.permissions.includes("users:write");
  const canAudit = me.permissions.includes("audit:read");

  useEffect(() => {
    if (canConfig) api<{ settings: Setting[] }>("/api/admin/settings").then((r) => setSettings(r.settings)).catch((e: Error) => setError(e.message));
    if (canUsers) api<{ users: UserRow[] }>("/api/admin/users").then((r) => setUsers(r.users)).catch((e: Error) => setError(e.message));
    if (canAudit) api<{ entries: AuditEntry[] }>("/api/admin/audit").then((r) => setAudit(r.entries)).catch((e: Error) => setError(e.message));
  }, [canConfig, canUsers, canAudit]);

  async function save(key: string) {
    const raw = draft[key];
    if (raw === undefined) return;
    let parsed: unknown = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      /* keep as string */
    }
    try {
      await put(`/api/admin/settings/${encodeURIComponent(key)}`, { value: parsed });
      setSaved(key);
      const fresh = await api<{ settings: Setting[] }>("/api/admin/settings");
      setSettings(fresh.settings);
      setTimeout(() => setSaved(null), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "save failed");
    }
  }

  return (
    <>
      {error && (
        <Card title="Administration">
          <div className="error">{error}</div>
        </Card>
      )}

      <Card
        title="Configuration"
        note={canConfig ? "changes are audited" : "requires config:write"}
      >
        {!canConfig && (
          <div className="muted" style={{ fontSize: 12.5 }}>
            Your role ({me.user.role}) can read operational data but not change configuration. Configuration is
            restricted to authorised personnel and every change is recorded in the audit trail with before and after
            values.
          </div>
        )}
        {canConfig && settings && (
          <div>
            {settings.map((s) => {
              const current = draft[s.key] ?? JSON.stringify(s.value);
              return (
                <div key={s.key} className="setting-row">
                  <div>
                    <div className="num" style={{ fontSize: 12 }}>
                      {s.key}
                    </div>
                    <div className="faint" style={{ fontSize: 10 }}>
                      {s.updatedBy} · {dateTime(s.updatedAt)}
                    </div>
                  </div>
                  <input value={current} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })} />
                  <button
                    className="mini-btn"
                    onClick={() => save(s.key)}
                    disabled={draft[s.key] === undefined || draft[s.key] === JSON.stringify(s.value)}
                  >
                    {saved === s.key ? "saved" : "save"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card title="Users" note={canUsers ? `${users?.length ?? 0} accounts` : "requires users:write"} padded={false}>
        {canUsers && users ? (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td className="muted num">{u.email}</td>
                  <td>
                    <Badge tone={u.role === "owner" ? "warn" : "neutral"}>{u.role}</Badge>
                  </td>
                  <td>{u.active ? <span className="pos">active</span> : <span className="faint">disabled</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="card-body muted" style={{ fontSize: 12.5 }}>
            User administration is not available for your role.
          </div>
        )}
      </Card>

      <Card title="Audit trail" note={canAudit ? "most recent 60 events" : "requires audit:read"}>
        {canAudit && audit ? (
          <div>
            {audit.map((e, i) => (
              <div key={i} className="audit-row">
                <span className="t">{dateTime(e.at)}</span>
                <span className="a">{e.action}</span>
                <span className="faint num" style={{ fontSize: 11 }}>
                  {e.actor} · {JSON.stringify(e.detail)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="muted" style={{ fontSize: 12.5 }}>
            Audit access is restricted to authorised personnel.
          </div>
        )}
      </Card>
    </>
  );
}
