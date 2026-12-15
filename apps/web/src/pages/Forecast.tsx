import { useCallback, useEffect, useState } from "react";
import { api, type ForecastReport } from "../api";
import { Badge, Card, Field, Kpi, n, toast } from "../ui";

export default function Forecast() {
  const [report, setReport] = useState<ForecastReport | null>(null);
  const [days, setDays] = useState("30");
  const [rateM3, setRateM3] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const rate = Number(rateM3);
      setReport(await api.forecast({ days: Number(days) || 30, rateM3: rate > 0 ? rate : undefined }));
    } catch (error) {
      toast((error as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  }, [days, rateM3]);

  useEffect(() => {
    void load();
  }, [load]);

  const projection = report?.projection ?? null;
  const observed = report?.observed ?? null;
  const recent = report?.recent ?? null;
  const cover = report?.cover;
  const observedRate = observed?.rateM3PerDay ?? 0;
  const rateDelta = recent && observed && observed.rateM3PerDay > 0
    ? ((recent.rateM3PerDay - observed.rateM3PerDay) / observed.rateM3PerDay) * 100
    : null;

  const observedSlate = new Map((observed?.products ?? []).map((product) => [product.productId, product]));

  return (
    <div className="content">
      <Card
        title="Forecast parameters"
        actions={
          <>
            <Badge>{report ? `${report.runs.count} posted runs in ${report.windowDays} days` : "loading"}</Badge>
            <button className="btn" disabled={busy} onClick={() => void load()}>
              {busy ? "Recomputing…" : "Recompute"}
            </button>
          </>
        }
      >
        <div className="grid c3">
          <Field label="Horizon (days)">
            <input className="input" type="number" min={1} max={365} value={days} onChange={(event) => setDays(event.target.value)} />
          </Field>
          <Field label="Charge rate (m³/day)" hint="blank = observed average">
            <input
              className="input"
              type="number"
              min={0}
              placeholder={observedRate ? observedRate.toFixed(0) : "0"}
              value={rateM3}
              onChange={(event) => setRateM3(event.target.value)}
            />
          </Field>
          <Field label="Basis">
            <input className="input" readOnly value="Posted plant runs · latest posted dip per tank" />
          </Field>
        </div>
      </Card>

      {!projection ? (
        <Card title="Projection">
          <div className="empty">
            No posted plant runs in the window, so there is nothing to project from.
            Post a run on the Production page first — a forecast built on no data would look
            like a measurement.
          </div>
        </Card>
      ) : (
        <>
          <div className="kpi-row">
            <Kpi
              label="Projected charge"
              value={n(projection.intakeM3, 0)}
              unit="m³"
              sub={`${n(projection.intakeBbl, 0)} bbl over ${projection.days} days`}
            />
            <Kpi
              label="Charge rate"
              value={n(projection.rateM3PerDay, 0)}
              unit="m³/d"
              sub={`${n(projection.rateBblPerDay, 0)} bbl/d`}
            />
            <Kpi
              label="Fuel & loss"
              value={n(projection.fuelLossPct, 1)}
              unit="%"
              sub={`${n(projection.fuelLossM3, 0)} m³ · ${n(projection.fuelLossMassKg / 1000, 0)} MT`}
            />
            <Kpi
              label="Crude cover"
              value={cover?.daysOfCover != null ? n(cover.daysOfCover, 1) : "—"}
              unit="days"
              sub={`${n(cover?.crudeStockM3 ?? 0, 0)} m³ on hand · ${n(cover?.fillPct ?? 0, 0)}% full`}
            />
            <Kpi
              label="Blend"
              value={n(projection.blendApi, 1)}
              unit="°API"
              sub={`${n(projection.blendDensityKgM3, 1)} kg/m³`}
            />
          </div>

          <div className="grid c2">
            <Card
              title={`Projected slate · ${projection.days} days`}
              actions={<Badge>{n(projection.productVolumePct, 1)}% of charge</Badge>}
            >
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="num">Yield %</th>
                      <th className="num">Volume m³</th>
                      <th className="num">Barrels</th>
                      <th className="num">Mass MT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projection.products.map((product) => (
                      <tr key={product.productId}>
                        <td>{product.name}</td>
                        <td className="num">{n(product.volumePct, 2)}</td>
                        <td className="num">{n(product.volume15M3, 0)}</td>
                        <td className="num">{n(product.bbl, 0)}</td>
                        <td className="num">{n(product.massKg / 1000, 0)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td className="dim">Fuel &amp; loss</td>
                      <td className="num">{n(projection.fuelLossPct, 2)}</td>
                      <td className="num">{n(projection.fuelLossM3, 0)}</td>
                      <td className="num dim">—</td>
                      <td className="num">{n(projection.fuelLossMassKg / 1000, 0)}</td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>Charge</td>
                      <td className="num">100.00</td>
                      <td className="num">{n(projection.intakeM3, 0)}</td>
                      <td className="num">{n(projection.intakeBbl, 0)}</td>
                      <td className="num">{n(projection.intakeM3 * projection.blendDensityKgM3 / 1000, 0)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {projection.flags.length > 0 && (
                <div className="banner warn" style={{ marginTop: 12 }}>
                  {projection.flags.join(" · ")}
                </div>
              )}
            </Card>

            <Card
              title="Results against the last 30 days"
              actions={
                rateDelta != null ? (
                  <Badge tone={Math.abs(rateDelta) < 1 ? "ok" : "warn"}>
                    {rateDelta > 0 ? "+" : ""}
                    {n(rateDelta, 1)}% rate
                  </Badge>
                ) : null
              }
            >
              {recent ? (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Measure</th>
                        <th className="num">30 days</th>
                        <th className="num">{report?.windowDays} days</th>
                        <th className="num">Δ</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Charge rate m³/d</td>
                        <td className="num">{n(recent.rateM3PerDay, 0)}</td>
                        <td className="num">{n(observedRate, 0)}</td>
                        <td className={`num ${recent.rateM3PerDay >= observedRate ? "pos" : "neg"}`}>
                          {n(recent.rateM3PerDay - observedRate, 0)}
                        </td>
                      </tr>
                      <tr>
                        <td>Blend °API</td>
                        <td className="num">{n(recent.blendApi, 2)}</td>
                        <td className="num">{n(observed?.blendApi ?? 0, 2)}</td>
                        <td className="num">{n(recent.blendApi - (observed?.blendApi ?? 0), 2)}</td>
                      </tr>
                      <tr>
                        <td>Fuel &amp; loss %</td>
                        <td className="num">{n(recent.fuelLossPct, 2)}</td>
                        <td className="num">{n(observed?.fuelLossPct ?? 0, 2)}</td>
                        <td className="num">{n(recent.fuelLossPct - (observed?.fuelLossPct ?? 0), 2)}</td>
                      </tr>
                      {recent.products.map((product) => {
                        const window = observedSlate.get(product.productId);
                        const delta = product.volumePct - (window?.volumePct ?? 0);
                        return (
                          <tr key={product.productId}>
                            <td className="dim">{product.name} %</td>
                            <td className="num">{n(product.volumePct, 2)}</td>
                            <td className="num">{n(window?.volumePct ?? 0, 2)}</td>
                            <td className={`num ${Math.abs(delta) < 0.005 ? "dim" : delta > 0 ? "pos" : "neg"}`}>
                              {n(delta, 2)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="tiny faint" style={{ marginTop: 10 }}>
                    The 30-day column is the recent slate; the window column is the whole basis the
                    projection is built from. A widening gap means the unit is drifting.
                  </div>
                </div>
              ) : (
                <div className="empty">No runs in the last 30 days to compare against.</div>
              )}
            </Card>
          </div>

          <Card title="Basis of the projection">
            <div className="readouts">
              <div>
                <span>Runs used</span>
                <strong>{report?.runs.count ?? 0}</strong>
              </div>
              <div>
                <span>Window</span>
                <strong>
                  {report?.runs.from ?? "—"} → {report?.runs.to ?? "—"}
                </strong>
              </div>
              <div>
                <span>Mass to products</span>
                <strong>{n(projection.massClosurePct, 2)}%</strong>
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
