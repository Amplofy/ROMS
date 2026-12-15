import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type Master, type Me, type ProductionFeed, type ProductionRun } from "../api";
import { Badge, Card, Field, Kpi, dateShort, n, signed, toast, todayISO } from "../ui";

interface DietRow {
  materialId: string;
  sharePct: string;
}

interface YieldRow {
  materialId: string;
  volumePct: string;
}

export default function Production({ me, master }: { me: Me; master: Master }) {
  const crudes = master.materials.filter((material) => material.kind === "crude");
  const products = master.materials.filter((material) => material.kind === "product" || material.kind === "gas");

  const [feed, setFeed] = useState<ProductionFeed | null>(null);
  const [runDate, setRunDate] = useState(todayISO());
  const [shiftCode, setShiftCode] = useState(master.shiftCodes[0] ?? "A");
  const [hours, setHours] = useState("24");
  const [intakeM3, setIntakeM3] = useState("");
  const [remarks, setRemarks] = useState("");
  const [diet, setDiet] = useState<DietRow[]>([{ materialId: crudes[0]?.id ?? "", sharePct: "100" }]);
  const [slate, setSlate] = useState<YieldRow[]>([
    { materialId: products[0]?.id ?? "", volumePct: "40" },
    { materialId: products[1]?.id ?? "", volumePct: "25" },
    { materialId: products[2]?.id ?? "", volumePct: "20" },
  ]);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<ProductionRun | null>(null);

  const load = useCallback(async () => {
    try {
      setFeed(await api.production.list({ limit: "60" }));
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dietTotal = diet.reduce((sum, row) => sum + (Number(row.sharePct) || 0), 0);
  const slateTotal = slate.reduce((sum, row) => sum + (Number(row.volumePct) || 0), 0);
  const writable = me.permissions.write && !me.org.demo;

  const issues = useMemo(() => {
    const list: string[] = [];
    if (Math.abs(dietTotal - 100) > 0.01) list.push(`Diet shares total ${dietTotal.toFixed(2)}% — they must total 100%.`);
    if (slateTotal > 100.01) list.push(`Product slate totals ${slateTotal.toFixed(2)}% — it cannot exceed 100%.`);
    if (!(Number(intakeM3) > 0)) list.push("Enter the charge volume for the run.");
    if (diet.some((row) => !row.materialId)) list.push("Every diet line needs a crude.");
    return list;
  }, [dietTotal, slateTotal, intakeM3, diet]);

  const submit = async () => {
    if (issues.length > 0) return;
    setBusy(true);
    try {
      const run = await api.production.create({
        runDate,
        shiftCode,
        hours: Number(hours),
        intakeM3: Number(intakeM3),
        remarks: remarks || null,
        diet: diet.map((row) => ({ materialId: row.materialId, sharePct: Number(row.sharePct) })),
        yields: slate
          .filter((row) => row.materialId && Number(row.volumePct) > 0)
          .map((row) => ({ materialId: row.materialId, volumePct: Number(row.volumePct) })),
      });
      toast(`Run ${run.runDate} · shift ${run.shiftCode} posted`, "ok");
      setSelected(run);
      setIntakeM3("");
      setRemarks("");
      await load();
    } catch (error) {
      toast((error as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const summary = feed?.summary;
  const shown = selected ?? feed?.rows[0] ?? null;

  return (
    <>
      <div className="kpi-row">
        <Kpi label="Runs on record" value={n(summary?.runs ?? 0, 0)} sub="posted plant runs" />
        <Kpi label="Charge" value={`${n((summary?.intakeBbl ?? 0) / 1000)}k bbl`} sub={`${n(summary?.intakeM3 ?? 0)} m³ in total`} />
        <Kpi label="Throughput" value={`${n(summary?.throughputBblPerDay ?? 0)} bbl/d`} sub="average over recorded hours" />
        <Kpi label="Mass to products" value={`${n(summary?.closurePct ?? 0, 2)}%`} sub="remainder is fuel and loss" />
        <Kpi label="Fuel & loss" value={`${n(summary?.fuelLossM3 ?? 0)} m³`} sub="charge less the slate" />
      </div>

      <div className="grid c2">
        <Card
          title="Record a plant run"
          actions={
            <button className="btn primary sm" onClick={() => void submit()} disabled={busy || issues.length > 0 || !writable}>
              {busy ? "Posting…" : "Post run"}
            </button>
          }
        >
          {!writable && (
            <div className="banner warn" style={{ marginBottom: 12 }}>
              {me.org.demo ? "The demo tenant is read-only." : "Your role cannot record production."}
            </div>
          )}
          <div className="grid c3">
            <Field label="Run date">
              <input className="input" type="date" value={runDate} onChange={(event) => setRunDate(event.target.value)} />
            </Field>
            <Field label="Shift">
              <select className="select" value={shiftCode} onChange={(event) => setShiftCode(event.target.value)}>
                {master.shiftCodes.map((code) => (
                  <option key={code} value={code}>
                    Shift {code}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Hours run">
              <input className="input" inputMode="decimal" value={hours} onChange={(event) => setHours(event.target.value)} />
            </Field>
            <Field label="Charge (m³)" hint="crude intake at 15 °C">
              <input className="input" inputMode="decimal" value={intakeM3} placeholder="0" onChange={(event) => setIntakeM3(event.target.value)} />
            </Field>
            <Field label="Remarks" hint="optional">
              <input className="input" value={remarks} onChange={(event) => setRemarks(event.target.value)} />
            </Field>
          </div>

          <div className="sub-head">
            <span>Crude diet</span>
            <span className={Math.abs(dietTotal - 100) > 0.01 ? "bad" : "muted"}>{dietTotal.toFixed(2)}%</span>
          </div>
          <table className="table compact">
            <thead>
              <tr>
                <th>Crude</th>
                <th className="num">Share %</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {diet.map((row, index) => (
                <tr key={index}>
                  <td>
                    <select
                      className="select"
                      value={row.materialId}
                      onChange={(event) =>
                        setDiet(diet.map((line, i) => (i === index ? { ...line, materialId: event.target.value } : line)))
                      }
                    >
                      {crudes.map((material) => (
                        <option key={material.id} value={material.id}>
                          {material.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="num">
                    <input
                      className="input"
                      inputMode="decimal"
                      value={row.sharePct}
                      onChange={(event) =>
                        setDiet(diet.map((line, i) => (i === index ? { ...line, sharePct: event.target.value } : line)))
                      }
                    />
                  </td>
                  <td className="num">
                    {diet.length > 1 && (
                      <button className="btn sm" onClick={() => setDiet(diet.filter((_, i) => i !== index))}>
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            className="btn sm"
            onClick={() => setDiet([...diet, { materialId: crudes[0]?.id ?? "", sharePct: "0" }])}
            disabled={diet.length >= 5}
          >
            + Add crude
          </button>

          <div className="sub-head">
            <span>Product slate</span>
            <span className={slateTotal > 100.01 ? "bad" : "muted"}>{slateTotal.toFixed(2)}%</span>
          </div>
          <table className="table compact">
            <thead>
              <tr>
                <th>Product</th>
                <th className="num">Yield %</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {slate.map((row, index) => (
                <tr key={index}>
                  <td>
                    <select
                      className="select"
                      value={row.materialId}
                      onChange={(event) =>
                        setSlate(slate.map((line, i) => (i === index ? { ...line, materialId: event.target.value } : line)))
                      }
                    >
                      <option value="">—</option>
                      {products.map((material) => (
                        <option key={material.id} value={material.id}>
                          {material.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="num">
                    <input
                      className="input"
                      inputMode="decimal"
                      value={row.volumePct}
                      onChange={(event) =>
                        setSlate(slate.map((line, i) => (i === index ? { ...line, volumePct: event.target.value } : line)))
                      }
                    />
                  </td>
                  <td className="num">
                    <button className="btn sm" onClick={() => setSlate(slate.filter((_, i) => i !== index))}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            className="btn sm"
            onClick={() => setSlate([...slate, { materialId: products[0]?.id ?? "", volumePct: "0" }])}
            disabled={slate.length >= 10}
          >
            + Add product
          </button>

          {issues.length > 0 && (
            <ul className="issues">
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={shown ? `Run ${dateShort(shown.runDate)} · shift ${shown.shiftCode}` : "Run detail"}>
          {!shown ? (
            <div className="empty">No plant runs recorded yet.</div>
          ) : (
            <>
              <div className="readouts">
                <div>
                  <span>Charge</span>
                  <strong>{n(shown.result.intakeM3)} m³</strong>
                </div>
                <div>
                  <span>Barrels</span>
                  <strong>{n(shown.result.intakeBbl)}</strong>
                </div>
                <div>
                  <span>Blend API</span>
                  <strong>{n(shown.result.diet.api, 2)}°</strong>
                </div>
                <div>
                  <span>Density @15</span>
                  <strong>{n(shown.result.diet.density15KgM3, 1)} kg/m³</strong>
                </div>
                <div>
                  <span>Fuel &amp; loss</span>
                  <strong>{n(shown.result.fuelLossM3)} m³</strong>
                </div>
                <div>
                  <span>Mass to products</span>
                  <strong className={shown.result.balanced ? "good" : "bad"}>{n(shown.result.massClosurePct, 2)}%</strong>
                </div>
                <div>
                  <span>Fuel &amp; loss mass</span>
                  <strong>{n(shown.result.fuelLossMassKg / 1000, 3)} MT</strong>
                </div>
                <div>
                  <span>Slate total</span>
                  <strong>{n(shown.result.productVolumePct, 2)}%</strong>
                </div>
              </div>

              {shown.result.flags.length > 0 && (
                <div className="banner warn" style={{ margin: "12px 0" }}>
                  {shown.result.flags.join(" · ")}
                </div>
              )}

              <table className="table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">Planned %</th>
                    <th className="num">Volume m³</th>
                    <th className="num">Bbl</th>
                    <th className="num">MT</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.result.products.map((product) => (
                    <tr key={product.productId}>
                      <td>{product.name}</td>
                      <td className="num">{n(product.volumePct, 2)}</td>
                      <td className="num">{n(product.volume15M3)}</td>
                      <td className="num">{n(product.bbl)}</td>
                      <td className="num">{n(product.massKg / 1000, 3)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td>Fuel &amp; loss</td>
                    <td className="num">{n(shown.result.fuelLossPct, 2)}</td>
                    <td className="num">{n(shown.result.fuelLossM3)}</td>
                    <td className="num">—</td>
                    <td className="num">{n(shown.result.fuelLossMassKg / 1000, 3)}</td>
                  </tr>
                </tbody>
              </table>
            </>
          )}
        </Card>
      </div>

      <Card title="Run history" actions={<Badge>{n(feed?.rows.length ?? 0, 0)} posted</Badge>}>
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Shift</th>
              <th className="num">Hours</th>
              <th className="num">Charge m³</th>
              <th className="num">Bbl</th>
              <th className="num">API</th>
              <th className="num">Fuel &amp; loss</th>
              <th className="num">Mass to products</th>
              <th>Recorded by</th>
            </tr>
          </thead>
          <tbody>
            {(feed?.rows ?? []).map((run) => (
              <tr key={run.id} onClick={() => setSelected(run)}>
                <td>{dateShort(run.runDate)}</td>
                <td>{run.shiftCode}</td>
                <td className="num">{n(run.hours, 0)}</td>
                <td className="num">{n(run.intakeM3)}</td>
                <td className="num">{n(run.result.intakeBbl)}</td>
                <td className="num">{n(run.result.diet.api, 1)}</td>
                <td className="num">{signed(run.result.fuelLossM3)}</td>
                <td className="num">
                  <Badge tone={run.result.balanced ? "ok" : "bad"}>{n(run.result.massClosurePct, 2)}%</Badge>
                </td>
                <td>{run.createdBy ?? "—"}</td>
              </tr>
            ))}
            {(feed?.rows.length ?? 0) === 0 && (
              <tr>
                <td colSpan={9} className="empty">
                  No plant runs recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      {(summary?.products.length ?? 0) > 0 && (
        <Card title="Slate over the period">
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th className="num">Volume m³</th>
                <th className="num">Bbl</th>
                <th className="num">MT</th>
                <th className="num">Share of charge</th>
              </tr>
            </thead>
            <tbody>
              {summary!.products.map((product) => (
                <tr key={product.productId}>
                  <td>{product.name}</td>
                  <td className="num">{n(product.volumeM3)}</td>
                  <td className="num">{n(product.bbl)}</td>
                  <td className="num">{n(product.massKg / 1000, 3)}</td>
                  <td className="num">{n((product.volumeM3 / (summary!.intakeM3 || 1)) * 100, 2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
