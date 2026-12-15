import { useCallback, useEffect, useState } from "react";
import { api, type Dip, type Master, type Me } from "../api";
import { Badge, Card, Field, dateShort, n, toast } from "../ui";
import DipEntry from "./DipEntry";

export default function DipRegister({
  me,
  master,
  refreshMaster,
}: {
  me: Me;
  master: Master;
  refreshMaster: () => Promise<void>;
}) {
  const [rows, setRows] = useState<Dip[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({ netL: 0, netMt: 0, lossL: 0, breaches: 0 });
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ dip: Dip | null; unitId?: string } | null>(null);

  const [unitId, setUnitId] = useState("");
  const [status, setStatus] = useState("");
  const [movementTypeId, setMovementTypeId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("date");
  const [dir, setDir] = useState<"asc" | "desc">("desc");

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const result = await api.dips({ unitId, status, movementTypeId, from, to, q: search, sort, dir, limit: 100 });
      setRows(result.rows);
      setTotal(result.total);
      setSummary(result.summary);
    } catch (error) {
      toast((error as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  }, [unitId, status, movementTypeId, from, to, search, sort, dir]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 180);
    return () => clearTimeout(timer);
  }, [load]);

  const toggleSort = (column: string) => {
    if (sort === column) setDir(dir === "asc" ? "desc" : "asc");
    else {
      setSort(column);
      setDir("desc");
    }
  };

  const arrow = (column: string) => (sort === column ? (dir === "asc" ? " ▲" : " ▼") : "");

  return (
    <>
      <Card
        title="Register filters"
        actions={
          <>
            <button
              className="btn sm"
              onClick={() => {
                const params = new URLSearchParams({ unitId, from, to });
                window.open(`/api/dips/export.csv?${params.toString()}`, "_blank");
              }}
            >
              Export CSV
            </button>
            <button
              className="btn primary sm"
              disabled={!me.permissions.write}
              onClick={() => setEditing({ dip: null, unitId: unitId || master.units[0]?.id })}
            >
              + New dip
            </button>
          </>
        }
      >
        <div className="grid c5">
          <Field label="Tank / unit">
            <select className="select" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              <option value="">All units</option>
              {master.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code} — {u.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Movement type">
            <select className="select" value={movementTypeId} onChange={(e) => setMovementTypeId(e.target.value)}>
              <option value="">All movements</option>
              {master.movementTypes.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.code} · {m.text}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              <option value="posted">Posted</option>
              <option value="draft">Draft</option>
              <option value="void">Void</option>
            </select>
          </Field>
          <Field label="From">
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label="Search">
            <input
              className="input"
              placeholder="document, tank, remark…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Field>
        </div>
      </Card>

      <Card
        title={`Dip documents · ${total}`}
        actions={
          <span className="tiny faint">
            net {n(summary.netL, 1)} L · {n(summary.netMt, 3)} MT · {summary.breaches} breaches
          </span>
        }
        padded={false}
      >
        <div className="table-wrap" style={{ maxHeight: "58vh" }}>
          <table className="data">
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort("docNo")}>
                  Document{arrow("docNo")}
                </th>
                <th className="sortable" onClick={() => toggleSort("date")}>
                  Date{arrow("date")}
                </th>
                <th>Shift</th>
                <th className="sortable" onClick={() => toggleSort("unit")}>
                  Unit{arrow("unit")}
                </th>
                <th>Movement</th>
                <th className="num">Before mm</th>
                <th className="num">After mm</th>
                <th className="num">Net L</th>
                <th className="num">Net MT</th>
                <th className="sortable" onClick={() => toggleSort("loss")}>
                  Loss %{arrow("loss")}
                </th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((dip) => (
                <tr key={dip.id} className="clickable" onClick={() => setEditing({ dip })}>
                  <td className="mono">{dip.docNo}</td>
                  <td>{dateShort(dip.businessDate)}</td>
                  <td className="faint">{dip.shift}</td>
                  <td>
                    <span className="mono">{dip.unit?.code}</span>
                  </td>
                  <td className="dim">
                    {dip.movementType?.code} · {dip.movementType?.text}
                  </td>
                  <td className="num">{n(dip.before.oilMm, 0)}</td>
                  <td className="num">{n(dip.after.oilMm, 0)}</td>
                  <td className={`num ${dip.net.volumeL < 0 ? "neg" : "pos"}`}>{n(dip.net.volumeL, 1)}</td>
                  <td className="num">{n(dip.net.mt, 3)}</td>
                  <td className="num">
                    {dip.breach ? <span className="neg">{n(dip.loss.pct, 3)}</span> : <span className="faint">{n(dip.loss.pct, 3)}</span>}
                  </td>
                  <td>
                    {dip.status === "posted" ? (
                      <Badge tone={dip.breach ? "bad" : "ok"}>{dip.breach ? "breach" : "posted"}</Badge>
                    ) : dip.status === "draft" ? (
                      <Badge tone="warn">draft</Badge>
                    ) : (
                      <Badge>void</Badge>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={11} className="empty">
                    {busy ? "Loading…" : "No documents match these filters."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {editing && (
        <DipEntry
          me={me}
          master={master}
          existing={editing.dip}
          presetUnitId={editing.unitId}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
            await refreshMaster();
          }}
        />
      )}
    </>
  );
}
