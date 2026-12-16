import { useCallback, useEffect, useState } from "react";
import { ApiError, api, type Dip, type Master, type Me } from "../api";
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
  const [openTransfers, setOpenTransfers] = useState<Dip[]>([]);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [result, drafts] = await Promise.all([
        api.dips({ unitId, status, movementTypeId, from, to, q: search, sort, dir, limit: 100 }),
        api.dips({ status: "draft", limit: 200 }),
      ]);
      setRows(result.rows);
      setTotal(result.total);
      setSummary(result.summary);
      setOpenTransfers(
        drafts.rows.filter((d) => d.movementType?.direction === "transfer" && !d.transfer.peerId),
      );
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

  const act = async (dip: Dip, action: "submit" | "approve" | "reject" | "post") => {
    try {
      if (action === "submit") {
        await api.submitDip(dip.id);
        toast(`${dip.docNo} sent for approval`, "ok");
      } else if (action === "approve") {
        await api.approveDip(dip.id);
        toast(`${dip.docNo} approved — it can be posted`, "ok");
      } else if (action === "reject") {
        const reason = window.prompt(`Why is ${dip.docNo} being sent back?`);
        if (!reason) return;
        await api.rejectDip(dip.id, reason);
        toast(`${dip.docNo} sent back to the operator`, "ok");
      } else {
        const posted = await api.postDip(dip.id);
        if (posted.transfer) {
          toast(`Posted ${posted.dip.docNo} with ${posted.peer?.docNo ?? "its pair"}`, "ok");
        } else {
          toast(`Posted ${posted.dip.docNo}`, "ok");
        }
      }
      await load();
      await refreshMaster();
    } catch (error) {
      const detail = error instanceof ApiError ? error.body : {};
      if (detail.approvalRequired) toast(`Needs approval — ${String(detail.reason ?? "")}`, "bad");
      else if (detail.needsPairing) toast("Pair this transfer with its receiving tank's dip first", "bad");
      else toast((error as Error).message, "bad");
    }
  };

  const pair = async (dip: Dip, peerId: string) => {
    try {
      const result = await api.pairDip(dip.id, peerId);
      toast(`Paired ${result.dip.docNo} with ${result.peer.docNo}`, "ok");
      await load();
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  const canSubmit = (dip: Dip) => dip.status === "draft" && dip.approval.state === "draft" && me.permissions.write;
  const canApprove = (dip: Dip) => dip.status === "draft" && dip.approval.state === "submitted" && me.permissions.approve;
  const canPost = (dip: Dip) =>
    dip.status === "draft" && (dip.approval.state === "approved" || dip.approval.state === "draft") && me.permissions.post;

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
                <th />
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
                      dip.approval.state === "submitted" ? (
                        <Badge tone="warn">awaiting approval</Badge>
                      ) : dip.approval.state === "approved" ? (
                        <Badge tone="ok">approved</Badge>
                      ) : (
                        <Badge tone="warn">draft</Badge>
                      )
                    ) : (
                      <Badge>void</Badge>
                    )}
                    {dip.transfer.peerDocNo && <div className="tiny faint">⇄ {dip.transfer.peerDocNo}</div>}
                    {dip.approval.note && <div className="tiny neg">{dip.approval.note}</div>}
                  </td>
                  <td onClick={(event) => event.stopPropagation()}>
                    <div className="row" style={{ gap: 6 }}>
                      {canSubmit(dip) && (
                        <button className="btn sm" onClick={() => void act(dip, "submit")}>
                          Submit
                        </button>
                      )}
                      {canApprove(dip) && (
                        <>
                          <button className="btn sm" onClick={() => void act(dip, "approve")}>
                            Approve
                          </button>
                          <button className="btn sm" onClick={() => void act(dip, "reject")}>
                            Reject
                          </button>
                        </>
                      )}
                      {canPost(dip) && (
                        <button className="btn primary sm" onClick={() => void act(dip, "post")}>
                          Post
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={12} className="empty">
                    {busy ? "Loading…" : "No documents match these filters."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {openTransfers.length > 0 && (
        <Card
          title={`Transfer pairs · ${openTransfers.length} waiting`}
          actions={<span className="tiny faint">both halves post together</span>}
        >
          <p className="tiny faint" style={{ marginTop: 0 }}>
            A tank-to-tank transfer is recorded on both tanks. Link the two drafts here: they post as one movement, and
            only if the volumes agree inside the transfer tolerance.
          </p>
          <div style={{ display: "grid", gap: 10 }}>
            {openTransfers.map((dip) => {
              const peers = openTransfers.filter(
                (other) =>
                  other.id !== dip.id &&
                  other.unit?.id !== dip.unit?.id &&
                  other.businessDate === dip.businessDate,
              );
              return (
                <div key={dip.id} className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <span className="mono">{dip.docNo}</span>
                  <span className="dim">{dip.unit?.code}</span>
                  <span className="tiny faint">{dateShort(dip.businessDate)}</span>
                  <span className={`num ${dip.net.volumeL < 0 ? "neg" : "pos"}`}>{n(dip.net.volumeL, 1)} L</span>
                  <span className="tiny faint">⇄</span>
                  {peers.length === 0 ? (
                    <span className="tiny faint">no draft on another tank for this date</span>
                  ) : (
                    peers.map((peer) => (
                      <button
                        key={peer.id}
                        className="btn sm"
                        disabled={!me.permissions.write}
                        onClick={() => void pair(dip, peer.id)}
                      >
                        Pair with {peer.docNo} · {peer.unit?.code} · {n(peer.net.volumeL, 1)} L
                      </button>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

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
