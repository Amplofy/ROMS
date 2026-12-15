import { useEffect, useState } from "react";
import { api, nf, shortDate, type Nomination } from "../api";
import { Badge, Bar, Card } from "../ui";

const tone = (n: Nomination) => {
  if (n.status === "pending") return "warn" as const;
  return n.withinTolerance ? ("ok" as const) : ("bad" as const);
};

export function Logistics() {
  const [rows, setRows] = useState<Nomination[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ nominations: Nomination[] }>("/api/nominations")
      .then((r) => setRows(r.nominations))
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <Card title="Logistics">{error}</Card>;
  if (!rows) return <div className="empty">Loading…</div>;

  if (rows.length === 0) {
    return (
      <Card title="Nominations">
        <div className="muted" style={{ fontSize: 12.5 }}>
          No nominations yet. A nomination pairs a counterparty, a route and a volume; tickets booked against it
          drive the reconciliation.
        </div>
      </Card>
    );
  }

  return (
    <>
      <Card title="Nominations" note="nominated vs delivered, volume at 15 °C">
        <div className="stack">
          {rows.map((n) => {
            const pct = n.nominatedM3 > 0 ? (n.deliveredM3 / n.nominatedM3) * 100 : 0;
            return (
              <div key={n.id} className="tank-card">
                <div className="top">
                  <span>
                    <span className="code">{n.code}</span>{" "}
                    <span className="faint" style={{ fontSize: 11 }}>
                      {n.material} · {n.from} → {n.to}
                    </span>
                  </span>
                  <Badge tone={tone(n)}>
                    {n.status}
                    {n.status !== "pending" && n.withinTolerance ? " · in band" : ""}
                  </Badge>
                </div>

                <div style={{ marginTop: 10 }}>
                  <Bar pct={pct} tone={n.withinTolerance ? "teal" : "red"} />
                </div>

                <div className="figs">
                  <span>
                    {nf(n.deliveredM3)} / {nf(n.nominatedM3)} m³{" "}
                    <span className="faint">({pct.toFixed(1)}%)</span>
                  </span>
                  <span className={n.withinTolerance ? "muted" : "neg"}>
                    {n.status === "pending"
                      ? "—"
                      : `${n.variancePct >= 0 ? "+" : ""}${n.variancePct.toFixed(2)}%`}
                  </span>
                  <span className="faint">
                    {n.tickets} ticket{n.tickets === 1 ? "" : "s"}
                    {n.ticketsOutsideWindow > 0 && ` · ${n.ticketsOutsideWindow} outside window`}
                  </span>
                </div>

                <div className="figs" style={{ marginTop: 6 }}>
                  <span className="faint">
                    {n.counterparty} · window {shortDate(n.windowStart)} → {shortDate(n.windowEnd)}
                  </span>
                  <span className="faint">
                    {n.shortfallM3 > 0 && `short ${nf(n.shortfallM3)} m³`}
                    {n.excessM3 > 0 && `excess ${nf(n.excessM3)} m³`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Reconciliation rules">
        <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.7 }}>
          Each ticket is corrected to 15 °C and netted of free water before it counts. Delivered volume is the sum of
          the tickets on the nomination, compared against the nominated quantity within the contract's tolerance. A
          ticket measured outside the delivery window is still counted but flagged, because that is the case an
          operator needs to see before it becomes a demurrage claim.
        </div>
      </Card>
    </>
  );
}
