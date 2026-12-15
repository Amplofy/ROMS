import { useEffect, useState } from "react";
import { api, type Dip, type Master, type Me, type UnitSummary } from "../api";
import { Badge, Bar, Card, Field, Readout, dateShort, n, toast } from "../ui";

interface Detail {
  unit: UnitSummary & { roofLandingMm: number; plantId: string };
  calibration: {
    method: string;
    litresPerMm: number | null;
    roofDisplacementL: number;
    effectiveFrom: string;
    notes: string | null;
    points: Array<{ levelMm: number; volumeL: number }>;
  } | null;
  curve: Array<{ levelMm: number; volumeL: number }>;
  dips: Dip[];
}

function Curve({ points }: { points: Array<{ levelMm: number; volumeL: number }> }) {
  if (points.length < 2) return <div className="empty">No calibration curve.</div>;
  const width = 520;
  const height = 190;
  const maxX = Math.max(...points.map((p) => p.levelMm), 1);
  const maxY = Math.max(...points.map((p) => p.volumeL), 1);
  const path = points
    .map((p, index) => `${index === 0 ? "M" : "L"} ${(p.levelMm / maxX) * (width - 40) + 30} ${height - 20 - (p.volumeL / maxY) * (height - 40)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", height: 190 }}>
      <defs>
        <linearGradient id="curveFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="rgba(245,166,35,0.35)" />
          <stop offset="100%" stopColor="rgba(245,166,35,0.02)" />
        </linearGradient>
      </defs>
      <path d={`${path} L ${width - 10} ${height - 20} L 30 ${height - 20} Z`} fill="url(#curveFill)" />
      <path d={path} fill="none" stroke="#f5a623" strokeWidth="1.8" />
      <text x="30" y={height - 6} fill="#5f6d80" fontSize="9">0 mm</text>
      <text x={width - 60} y={height - 6} fill="#5f6d80" fontSize="9">{n(maxX, 0)} mm</text>
      <text x="30" y="14" fill="#5f6d80" fontSize="9">{n(maxY / 1e6, 2)} M L</text>
    </svg>
  );
}

export default function TankData({
  me,
  master,
  refreshMaster,
}: {
  me: Me;
  master: Master;
  refreshMaster: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<string>(
    (master.units.find((u) => u.kind === "tank") ?? master.units[0])?.id ?? "",
  );
  const [detail, setDetail] = useState<Detail | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ method: "litres_per_mm", litresPerMm: "", roofDisplacementL: "", effectiveFrom: "", notes: "" });
  const [points, setPoints] = useState<Array<{ levelMm: string; volumeL: string }>>([
    { levelMm: "0", volumeL: "0" },
    { levelMm: "", volumeL: "" },
  ]);

  const load = async (id: string) => {
    if (!id) return;
    try {
      const result = await api.unit(id);
      setDetail(result);
      const cal = result.calibration;
      setForm({
        method: cal?.method ?? "litres_per_mm",
        litresPerMm: cal?.litresPerMm ? String(cal.litresPerMm) : "",
        roofDisplacementL: cal ? String(cal.roofDisplacementL) : "0",
        effectiveFrom: cal?.effectiveFrom ?? new Date().toISOString().slice(0, 10),
        notes: cal?.notes ?? "",
      });
      setPoints(
        cal && cal.points.length >= 2
          ? cal.points.map((p) => ({ levelMm: String(p.levelMm), volumeL: String(p.volumeL) }))
          : [{ levelMm: "0", volumeL: "0" }, { levelMm: "", volumeL: "" }],
      );
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  useEffect(() => {
    void load(selected);
  }, [selected]);

  useEffect(() => {
    const handler = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (id) setSelected(id);
    };
    window.addEventListener("roms:open-tank", handler);
    return () => window.removeEventListener("roms:open-tank", handler);
  }, []);

  const saveCalibration = async () => {
    if (!selected) return;
    try {
      await api.admin.update("units", `${selected}/calibration`, {
        method: form.method,
        litresPerMm: form.litresPerMm,
        roofDisplacementL: form.roofDisplacementL,
        effectiveFrom: form.effectiveFrom,
        notes: form.notes,
        points:
          form.method === "strapping"
            ? points.filter((p) => p.levelMm !== "" && p.volumeL !== "").map((p) => ({ levelMm: Number(p.levelMm), volumeL: Number(p.volumeL) }))
            : [],
      });
      toast("Calibration saved — new dips use it immediately", "ok");
      setEditing(false);
      await load(selected);
      await refreshMaster();
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  return (
    <>
      <div className="grid" style={{ gridTemplateColumns: "280px 1fr", alignItems: "start" }}>
        <Card title="Units" padded={false}>
          <div style={{ maxHeight: "70vh", overflow: "auto" }}>
            {master.units.map((unit) => (
              <button
                key={unit.id}
                className={`nav-item${selected === unit.id ? " active" : ""}`}
                style={{ borderRadius: 0, borderLeft: "none", borderRight: "none" }}
                onClick={() => setSelected(unit.id)}
              >
                <span className="ico">{unit.kind === "tank" ? "▤" : unit.kind === "gantry" ? "⛽" : "◫"}</span>
                <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                  <span className="mono">{unit.code}</span>
                  <span className="tiny faint">{unit.name}</span>
                </span>
                <span className="count">{n(unit.fillPct, 0)}%</span>
              </button>
            ))}
          </div>
        </Card>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Card
            title={detail ? `${detail.unit.code} — ${detail.unit.name}` : "Unit"}
            actions={
              <>
                {detail?.unit.roofType === "floating" && <Badge tone="info">floating roof</Badge>}
                {detail?.calibration?.method === "strapping" ? <Badge>strapping table</Badge> : <Badge>litres / mm</Badge>}
                {me.permissions.admin && (
                  <button className="btn sm" onClick={() => setEditing((v) => !v)}>
                    {editing ? "Cancel" : "Update calibration"}
                  </button>
                )}
              </>
            }
          >
            {detail ? (
              <div className="grid c2">
                <Readout
                  rows={[
                    { label: "Capacity", value: `${n(detail.unit.capacityL, 0)} L` },
                    { label: "Product group", value: detail.unit.productGroup ?? "—" },
                    { label: "Roof", value: detail.unit.roofType },
                    { label: "Roof landing", value: `${n(detail.unit.roofLandingMm, 0)} mm` },
                    { label: "Roof displacement", value: `${n(detail.calibration?.roofDisplacementL ?? 0, 2)} L` },
                    { label: "Cost centre", value: detail.unit.costCenter ?? "—" },
                  ]}
                />
                <Readout
                  rows={[
                    { label: "Calibration method", value: detail.calibration?.method ?? "none" },
                    { label: "Litres per mm", value: detail.calibration?.litresPerMm ? n(detail.calibration.litresPerMm, 3) : "table" },
                    { label: "Effective from", value: detail.calibration?.effectiveFrom ?? "—" },
                    { label: "Strapping points", value: String(detail.calibration?.points.length ?? 0) },
                    { label: "Dips on record", value: String(detail.dips.length) },
                    { label: "Breaches", value: String(detail.dips.filter((d) => d.breach).length) },
                  ]}
                />
              </div>
            ) : (
              <div className="empty">Select a unit.</div>
            )}
          </Card>

          {editing && (
            <Card title="Calibration update">
              <div className="grid c4">
                <Field label="Method">
                  <select className="select" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                    <option value="litres_per_mm">Litres per mm</option>
                    <option value="strapping">Strapping table</option>
                  </select>
                </Field>
                <Field label="Litres per mm">
                  <input
                    className="input"
                    value={form.litresPerMm}
                    onChange={(e) => setForm({ ...form, litresPerMm: e.target.value })}
                    disabled={form.method !== "litres_per_mm"}
                  />
                </Field>
                <Field label="Roof displacement (L)">
                  <input className="input" value={form.roofDisplacementL} onChange={(e) => setForm({ ...form, roofDisplacementL: e.target.value })} />
                </Field>
                <Field label="Effective from">
                  <input className="input" type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
                </Field>
              </div>

              {form.method === "strapping" && (
                <div style={{ marginTop: 12 }}>
                  <div className="card-title" style={{ marginBottom: 8 }}>Strapping table</div>
                  <div className="table-wrap">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>Level (mm)</th>
                          <th>Volume (L)</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {points.map((point, index) => (
                          <tr key={index}>
                            <td>
                              <input
                                className="input"
                                value={point.levelMm}
                                onChange={(e) => setPoints((rows) => rows.map((r, i) => (i === index ? { ...r, levelMm: e.target.value } : r)))}
                              />
                            </td>
                            <td>
                              <input
                                className="input"
                                value={point.volumeL}
                                onChange={(e) => setPoints((rows) => rows.map((r, i) => (i === index ? { ...r, volumeL: e.target.value } : r)))}
                              />
                            </td>
                            <td>
                              <button
                                className="btn icon ghost sm"
                                onClick={() => setPoints((rows) => rows.filter((_, i) => i !== index))}
                                disabled={points.length <= 2}
                              >
                                ✕
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setPoints((rows) => [...rows, { levelMm: "", volumeL: "" }])}>
                    + Add point
                  </button>
                </div>
              )}

              <Field label="Notes">
                <input className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </Field>

              <div className="row" style={{ marginTop: 12 }}>
                <span className="tiny faint">Saving adds a new calibration version; history stays intact.</span>
                <span className="spacer" />
                <button className="btn primary" onClick={() => void saveCalibration()}>
                  Save calibration
                </button>
              </div>
            </Card>
          )}

          <div className="grid c2">
            <Card title="Calibration curve">
              <Curve points={detail?.curve ?? []} />
            </Card>
            <Card title="Level & utilisation">
              {detail && (
                <>
                  <div className="row" style={{ marginBottom: 8 }}>
                    <span className="mono" style={{ fontSize: 22 }}>
                      {n(detail.dips[0]?.after.oilMm ?? 0, 0)} mm
                    </span>
                    <span className="spacer" />
                    <span className="faint small">{n(detail.dips[0]?.after.productL ?? 0, 1)} L</span>
                  </div>
                  <Bar pct={detail.unit.capacityL ? ((detail.dips[0]?.after.productL ?? 0) / detail.unit.capacityL) * 100 : 0} />
                  <div className="tiny faint" style={{ marginTop: 8 }}>
                    Ullage {n(detail.dips[0]?.after.ullageL ?? 0, 1)} L · temperature {n(detail.dips[0]?.after.tempC ?? 0, 1)} °C · density{" "}
                    {n(detail.dips[0]?.after.density15 ?? 0, 2)} kg/m³
                  </div>
                </>
              )}
            </Card>
          </div>

          <Card title="Dip history" padded={false}>
            <div className="table-wrap" style={{ maxHeight: 340 }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Date</th>
                    <th>Shift</th>
                    <th className="num">Before</th>
                    <th className="num">After</th>
                    <th className="num">Net L</th>
                    <th className="num">Loss %</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(detail?.dips ?? []).map((dip) => (
                    <tr key={dip.id}>
                      <td className="mono">{dip.docNo}</td>
                      <td>{dateShort(dip.businessDate)}</td>
                      <td className="faint">{dip.shift}</td>
                      <td className="num">{n(dip.before.oilMm, 0)}</td>
                      <td className="num">{n(dip.after.oilMm, 0)}</td>
                      <td className={`num ${dip.net.volumeL < 0 ? "neg" : "pos"}`}>{n(dip.net.volumeL, 1)}</td>
                      <td className={`num ${dip.breach ? "neg" : "faint"}`}>{n(dip.loss.pct, 3)}</td>
                      <td>{dip.status === "posted" ? <Badge tone={dip.breach ? "bad" : "ok"}>{dip.breach ? "breach" : "posted"}</Badge> : <Badge>{dip.status}</Badge>}</td>
                    </tr>
                  ))}
                  {!detail?.dips.length && (
                    <tr>
                      <td colSpan={8} className="empty">
                        No dips recorded for this unit yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
