import { useEffect, useState } from "react";
import { api, dateTime, money, nf, shortDate, type Movement, type Summary } from "../api";
import { Badge, Bar, Card, Empty, Stat } from "../ui";

export function Overview() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<Summary>("/api/summary"), api<{ movements: Movement[] }>("/api/movements?limit=8")])
      .then(([s, m]) => {
        setSummary(s);
        setMovements(m.movements);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <Card title="Overview">{error}</Card>;
  if (!summary) return <div className="empty">Loading…</div>;

  const totalBbl = summary.stock.reduce((s, r) => s + r.bbl, 0);
  const totalMass = summary.stock.reduce((s, r) => s + r.massKg, 0);
  const avgFill = summary.tanks.length
    ? summary.tanks.reduce((s, t) => s + t.fillPct, 0) / summary.tanks.length
    : 0;

  const varianceBreaches = summary.tanks.filter((t) => Math.abs(t.variancePct) > 0.5);
  const alerts = [
    ...varianceBreaches.map((t) => ({
      tone: "bad" as const,
      what: `${t.code} book/physical variance ${t.variancePct.toFixed(2)}% — outside the 0.5% tolerance.`,
    })),
    ...(summary.nominations.atRisk
      ? [{ tone: "warn" as const, what: `${summary.nominations.atRisk} nomination(s) delivered outside tolerance.` }]
      : []),
    ...(summary.nominations.pending
      ? [{ tone: "warn" as const, what: `${summary.nominations.pending} nomination(s) with no tickets booked yet.` }]
      : []),
    ...(summary.ledger.chainValid
      ? []
      : [{ tone: "bad" as const, what: `Ledger chain broken at record ${summary.ledger.brokenAt}. History has been altered.` }]),
  ];

  return (
    <>
      <div className="stat-grid">
        <Stat k="Stock on hand" v={nf(totalBbl)} u="bbl" sub={`${nf(totalMass / 1000)} t at 15 °C`} />
        <Stat k="Tank utilisation" v={`${avgFill.toFixed(1)}%`} sub={`${summary.tanks.length} tanks gauged`} />
        <Stat
          k="Nominations"
          v={String(summary.nominations.total)}
          sub={`${summary.nominations.pending} pending · ${summary.nominations.atRisk} at risk`}
        />
        <Stat
          k="Invoiced"
          v={money(summary.invoices.valueMinor, summary.invoices.currency)}
          sub={`${summary.invoices.count} deliveries`}
        />
        <Stat
          k="Ledger"
          v={nf(summary.ledger.movements)}
          u="entries"
          sub={summary.ledger.chainValid ? <Badge tone="ok">chain verified</Badge> : <Badge tone="bad">chain broken</Badge>}
        />
      </div>

      <div className="split">
        <Card title="Tank farm" note="physical vs book, volume at 15 °C">
          <div className="stack">
            {summary.tanks.length === 0 && <Empty>No tanks configured in this tenant yet.</Empty>}
            {summary.tanks.map((t) => (
              <div key={t.code} className="tank-card">
                <div className="top">
                  <span className="code">{t.code}</span>
                  <span className="pct">{t.fillPct.toFixed(1)}%</span>
                </div>
                <div style={{ marginTop: 8 }}>
                  <Bar pct={t.fillPct} tone={Math.abs(t.variancePct) > 0.5 ? "red" : "teal"} />
                </div>
                <div className="figs">
                  <span>
                    {nf(t.volume15M3)} m³ <span className="faint">physical</span>
                  </span>
                  <span className={t.variancePct < 0 ? "neg" : "pos"}>{t.variancePct.toFixed(2)}%</span>
                  <span>
                    {nf(t.tempC, 1)} °C · CTL {t.ctl.toFixed(5)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Exceptions" note={alerts.length ? `${alerts.length} open` : "none"}>
          {alerts.length === 0 ? (
            <Empty>Nothing outside tolerance.</Empty>
          ) : (
            <div className="stack">
              {alerts.map((a, i) => (
                <div key={i} className={`alert ${a.tone === "bad" ? "bad" : ""}`}>
                  <div>
                    <div>{a.what}</div>
                    <div className="what">reconciliation · needs review</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card title="Latest movements" note="append-only, newest first" padded={false}>
        <table>
          <thead>
            <tr>
              <th>Seq</th>
              <th>When</th>
              <th>Type</th>
              <th>Material</th>
              <th>Path</th>
              <th className="r">Observed m³</th>
              <th className="r">At 15 °C m³</th>
              <th className="r">Temp</th>
              <th>Hash</th>
            </tr>
          </thead>
          <tbody>
            {movements.length === 0 && (
              <tr>
                <td colSpan={9} className="faint">
                  No movements posted yet. Post a receipt to open the ledger.
                </td>
              </tr>
            )}
            {movements.map((m) => (
              <tr key={m.id}>
                <td className="num faint">{m.seq}</td>
                <td className="num muted">{dateTime(m.occurredAt)}</td>
                <td>
                  <Badge tone={m.kind === "adjustment" ? "warn" : "neutral"}>{m.kind}</Badge>
                </td>
                <td>{m.material}</td>
                <td className="muted">
                  {m.from ?? "—"} → {m.to ?? "—"}
                </td>
                <td className="r num">{nf(m.observedVolumeM3, 1)}</td>
                <td className="r num">{nf(m.volume15M3, 1)}</td>
                <td className="r num muted">{nf(m.tempC, 1)}</td>
                <td className="num faint">{m.hash}…</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="split">
        <Card title="Stock by product">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th className="r">°API</th>
                <th className="r">bbl</th>
                <th className="r">m³ @15 °C</th>
                <th className="r">tonnes</th>
              </tr>
            </thead>
            <tbody>
              {summary.stock.length === 0 && (
                <tr>
                  <td colSpan={5} className="faint">
                    No stock on hand.
                  </td>
                </tr>
              )}
              {summary.stock.map((s) => (
                <tr key={s.materialId}>
                  <td>
                    {s.name} <span className="faint">{s.code}</span>
                  </td>
                  <td className="r num muted">{s.api?.toFixed(1) ?? "—"}</td>
                  <td className="r num">{nf(s.bbl)}</td>
                  <td className="r num">{nf(s.volume15M3)}</td>
                  <td className="r num">{nf(s.massKg / 1000)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title="Production" note={summary.production.month || "—"}>
          <div className="stack">
            <div className="kv">
              <span className="k">Oil</span>
              <span className="v">{nf(summary.production.oilBbl)} bbl</span>
            </div>
            <div className="kv">
              <span className="k">Gas</span>
              <span className="v">{nf(summary.production.gasMcf)} Mcf</span>
            </div>
            <div className="faint" style={{ fontSize: 11 }}>
              Latest month with booked production. Upstream volumes enter the same ledger as tank movements.
            </div>
            <div className="faint" style={{ fontSize: 11 }}>
              Snapshot {shortDate(summary.generatedAt)}
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
