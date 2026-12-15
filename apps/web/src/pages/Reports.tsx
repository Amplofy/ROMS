import { useCallback, useEffect, useState } from "react";
import { api, type Master, type Me } from "../api";
import { Badge, Card, Field, Tabs, dateShort, n, toast } from "../ui";

interface DailyRow {
  day: string;
  unit: string;
  dips: number;
  net_l: number;
  net_mt: number;
  loss_l: number;
  breaches: number;
}

interface LossRow {
  unit: string;
  unit_name: string;
  dips: number;
  net_l: number;
  net_mt: number;
  loss_l: number;
  loss_mt: number;
  worst_pct: number;
  breaches: number;
}

interface BreachRow {
  id: string;
  docNo: string;
  date: string;
  unit: string;
  lossPct: number;
  lossL: number;
  lossMt: number;
  tolerancePct: number;
  remarks: string | null;
}

interface StockRow {
  unit: string;
  name: string;
  capacityL: number;
  levelMm: number;
  tempC: number;
  productL: number;
  ullageL: number;
  fillPct: number;
  asOf: string | null;
  lines: Array<{ material: string; counterparty: string | null; volume_l: number; mt: number }>;
}

interface AuditRow {
  id: string;
  at: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string | null;
  detail: string | null;
}

export default function Reports({ master }: { me: Me; master: Master }) {
  const [tab, setTab] = useState("register");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [unitId, setUnitId] = useState("");
  const [daily, setDaily] = useState<DailyRow[]>([]);
  const [byMaterial, setByMaterial] = useState<Array<{ material: string; volume_l: number; mt: number; bbl: number }>>([]);
  const [byMovement, setByMovement] = useState<Array<{ movement: string; direction: string; dips: number; net_l: number }>>([]);
  const [totals, setTotals] = useState({ dips: 0, net_l: 0, net_mt: 0, loss_l: 0, breaches: 0 });
  const [loss, setLoss] = useState<{ rows: LossRow[]; breaches: BreachRow[] }>({ rows: [], breaches: [] });
  const [stock, setStock] = useState<StockRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);

  const load = useCallback(async () => {
    try {
      if (tab === "register") {
        const result = (await api.report("dip-register", { from, to, unitId })) as unknown as {
          daily: DailyRow[];
          byMaterial: Array<{ material: string; volume_l: number; mt: number; bbl: number }>;
          byMovement: Array<{ movement: string; direction: string; dips: number; net_l: number }>;
          totals: { dips: number; net_l: number; net_mt: number; loss_l: number; breaches: number };
        };
        setDaily(result.daily ?? []);
        setByMaterial(result.byMaterial ?? []);
        setByMovement(result.byMovement ?? []);
        setTotals(result.totals ?? { dips: 0, net_l: 0, net_mt: 0, loss_l: 0, breaches: 0 });
      } else if (tab === "loss") {
        const result = (await api.report("loss-gain", { from, to, unitId })) as unknown as {
          rows: LossRow[];
          breaches: BreachRow[];
        };
        setLoss({ rows: result.rows ?? [], breaches: result.breaches ?? [] });
      } else if (tab === "stock") {
        const result = (await api.report("stock")) as unknown as { stock: StockRow[] };
        setStock(result.stock ?? []);
      } else {
        const result = (await api.report("audit", { limit: "200" })) as unknown as AuditRow[];
        setAudit(Array.isArray(result) ? result : []);
      }
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  }, [tab, from, to, unitId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <Card
        title="Report parameters"
        actions={
          <button
            className="btn sm"
            onClick={() => {
              const params = new URLSearchParams({ unitId, from, to });
              window.open(`/api/dips/export.csv?${params.toString()}`, "_blank");
            }}
          >
            Export dip register
          </button>
        }
      >
        <div className="grid c4">
          <Field label="From">
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label="Unit">
            <select className="select" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              <option value="">All units</option>
              {master.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Basis">
            <input className="input" value="Posted documents only" readOnly />
          </Field>
        </div>
      </Card>

      <Tabs
        tabs={[
          { key: "register", label: "Dip register" },
          { key: "loss", label: "Loss & gain" },
          { key: "stock", label: "Stock position" },
          { key: "audit", label: "Master log" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "register" && (
        <>
          <div className="kpi-row" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
            <div className="kpi">
              <div className="k-label">Documents</div>
              <div className="k-value">{totals.dips}</div>
            </div>
            <div className="kpi">
              <div className="k-label">Net volume</div>
              <div className="k-value">
                {n(totals.net_l / 1000, 1)}
                <span className="k-unit">m³</span>
              </div>
            </div>
            <div className="kpi">
              <div className="k-label">Net mass</div>
              <div className="k-value">
                {n(totals.net_mt, 2)}
                <span className="k-unit">MT</span>
              </div>
            </div>
            <div className="kpi">
              <div className="k-label">Breaches</div>
              <div className="k-value">{totals.breaches}</div>
            </div>
          </div>

          <div className="grid c2">
            <Card title="By material" padded={false}>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Material</th>
                      <th className="num">Litres</th>
                      <th className="num">MT</th>
                      <th className="num">BBL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byMaterial.map((row) => (
                      <tr key={row.material}>
                        <td>{row.material}</td>
                        <td className="num">{n(row.volume_l, 1)}</td>
                        <td className="num">{n(row.mt, 3)}</td>
                        <td className="num">{n(row.bbl, 1)}</td>
                      </tr>
                    ))}
                    {!byMaterial.length && (
                      <tr>
                        <td colSpan={4} className="empty">No postings in this window.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title="By movement type" padded={false}>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Movement</th>
                      <th>Direction</th>
                      <th className="num">Dips</th>
                      <th className="num">Net L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byMovement.map((row) => (
                      <tr key={row.movement}>
                        <td>{row.movement}</td>
                        <td className="faint">{row.direction}</td>
                        <td className="num">{row.dips}</td>
                        <td className={`num ${row.net_l < 0 ? "neg" : "pos"}`}>{n(row.net_l, 1)}</td>
                      </tr>
                    ))}
                    {!byMovement.length && (
                      <tr>
                        <td colSpan={4} className="empty">No postings in this window.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <Card title="Daily register" padded={false}>
            <div className="table-wrap" style={{ maxHeight: "46vh" }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Unit</th>
                    <th className="num">Dips</th>
                    <th className="num">Net L</th>
                    <th className="num">Net MT</th>
                    <th className="num">Loss L</th>
                    <th className="num">Breaches</th>
                  </tr>
                </thead>
                <tbody>
                  {daily.map((row, index) => (
                    <tr key={`${row.day}-${row.unit}-${index}`}>
                      <td>{dateShort(row.day)}</td>
                      <td className="mono">{row.unit}</td>
                      <td className="num">{row.dips}</td>
                      <td className={`num ${row.net_l < 0 ? "neg" : "pos"}`}>{n(row.net_l, 1)}</td>
                      <td className="num">{n(row.net_mt, 3)}</td>
                      <td className="num">{n(row.loss_l, 1)}</td>
                      <td className="num">{row.breaches ? <span className="neg">{row.breaches}</span> : "—"}</td>
                    </tr>
                  ))}
                  {!daily.length && (
                    <tr>
                      <td colSpan={7} className="empty">No postings in this window.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {tab === "loss" && (
        <>
          <Card title="Loss & gain by tank" padded={false}>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Tank</th>
                    <th>Name</th>
                    <th className="num">Dips</th>
                    <th className="num">Net L</th>
                    <th className="num">Net MT</th>
                    <th className="num">Loss L</th>
                    <th className="num">Loss MT</th>
                    <th className="num">Worst %</th>
                    <th className="num">Breaches</th>
                  </tr>
                </thead>
                <tbody>
                  {loss.rows.map((row) => (
                    <tr key={row.unit}>
                      <td className="mono">{row.unit}</td>
                      <td className="dim">{row.unit_name}</td>
                      <td className="num">{row.dips}</td>
                      <td className={`num ${row.net_l < 0 ? "neg" : "pos"}`}>{n(row.net_l, 1)}</td>
                      <td className="num">{n(row.net_mt, 3)}</td>
                      <td className={`num ${row.loss_l < 0 ? "neg" : ""}`}>{n(row.loss_l, 1)}</td>
                      <td className="num">{n(row.loss_mt, 3)}</td>
                      <td className="num">{n(row.worst_pct, 3)}</td>
                      <td className="num">{row.breaches || "—"}</td>
                    </tr>
                  ))}
                  {!loss.rows.length && (
                    <tr>
                      <td colSpan={9} className="empty">No postings in this window.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Tolerance breaches" padded={false}>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Date</th>
                    <th>Tank</th>
                    <th className="num">Loss %</th>
                    <th className="num">Tolerance</th>
                    <th className="num">Loss L</th>
                    <th>Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {loss.breaches.map((row) => (
                    <tr key={row.id}>
                      <td className="mono">{row.docNo}</td>
                      <td>{dateShort(row.date)}</td>
                      <td className="mono">{row.unit}</td>
                      <td className="num neg">{n(row.lossPct, 3)}</td>
                      <td className="num faint">±{n(row.tolerancePct, 2)}</td>
                      <td className="num">{n(row.lossL, 1)}</td>
                      <td className="dim">{row.remarks ?? "—"}</td>
                    </tr>
                  ))}
                  {!loss.breaches.length && (
                    <tr>
                      <td colSpan={7} className="empty">No breaches — every document sits inside tolerance.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {tab === "stock" && (
        <Card title="Stock position" padded={false}>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Tank</th>
                  <th className="num">Level mm</th>
                  <th className="num">Temp °C</th>
                  <th className="num">Product L</th>
                  <th className="num">Ullage L</th>
                  <th className="num">Fill %</th>
                  <th>Composition</th>
                  <th>As of</th>
                </tr>
              </thead>
              <tbody>
                {stock.map((row) => (
                  <tr key={row.unit}>
                    <td className="mono">{row.unit}</td>
                    <td className="num">{n(row.levelMm, 0)}</td>
                    <td className="num">{n(row.tempC, 1)}</td>
                    <td className="num">{n(row.productL, 1)}</td>
                    <td className="num">{n(row.ullageL, 1)}</td>
                    <td className="num">{n(row.fillPct, 1)}</td>
                    <td className="dim small">
                      {row.lines.length
                        ? row.lines
                            .map((line) => `${line.material}${line.counterparty ? ` / ${line.counterparty}` : ""} ${n(line.volume_l, 0)} L`)
                            .join(" · ")
                        : "—"}
                    </td>
                    <td className="faint">{row.asOf ? dateShort(row.asOf) : "—"}</td>
                  </tr>
                ))}
                {!stock.length && (
                  <tr>
                    <td colSpan={8} className="empty">No tanks defined.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "audit" && (
        <Card title="Master log" padded={false}>
          <div className="table-wrap" style={{ maxHeight: "62vh" }}>
            <table className="data">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((row) => (
                  <tr key={row.id}>
                    <td className="faint">{row.at.slice(0, 19).replace("T", " ")}</td>
                    <td>{row.actor}</td>
                    <td>
                      <Badge tone={row.action.includes("void") ? "bad" : row.action.includes("post") ? "ok" : "info"}>
                        {row.action}
                      </Badge>
                    </td>
                    <td className="mono">{row.entity}</td>
                    <td className="dim small" style={{ maxWidth: 460, overflow: "hidden", textOverflow: "ellipsis" }}>
                      {row.detail ?? "—"}
                    </td>
                  </tr>
                ))}
                {!audit.length && (
                  <tr>
                    <td colSpan={5} className="empty">No audit entries yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
