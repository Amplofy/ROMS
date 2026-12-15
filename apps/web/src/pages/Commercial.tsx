import { useEffect, useState } from "react";
import { api, formulaText, money, nf, shortDate, type Contract, type Quote } from "../api";
import { Badge, Card, Sparkline } from "../ui";

export function Commercial() {
  const [contracts, setContracts] = useState<Contract[] | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ contracts: Contract[]; quotes: Quote[] }>("/api/contracts")
      .then((r) => {
        setContracts(r.contracts);
        setQuotes(r.quotes);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <Card title="Commercial">{error}</Card>;
  if (!contracts) return <div className="empty">Loading…</div>;

  if (contracts.length === 0) {
    return (
      <Card title="Contracts">
        <div className="muted" style={{ fontSize: 12.5 }}>
          No contracts yet. Add a purchase or sale contract with a fixed or index-linked price formula, then invoice a
          delivery against it.
        </div>
      </Card>
    );
  }

  const brent = quotes.filter((q) => q.index === "BRENT");
  const latest = brent[brent.length - 1];
  const first = brent[0];
  const change = latest && first ? ((latest.pricePerBbl - first.pricePerBbl) / first.pricePerBbl) * 100 : 0;

  return (
    <>
      <div className="split">
        <Card title="Contracts">
          <div className="stack">
            {contracts.map((c) => (
              <div key={c.id} className="tank-card">
                <div className="top">
                  <span>
                    <span className="code">{c.code}</span>{" "}
                    <span className="faint" style={{ fontSize: 11 }}>
                      {c.material} · {c.counterparty}
                    </span>
                  </span>
                  <Badge tone={c.type === "sale" ? "ok" : "neutral"}>{c.type}</Badge>
                </div>
                <div className="figs">
                  <span>{formulaText(c)}</span>
                  <span className="faint">
                    {c.incoterm} · {nf(c.volume15M3)} m³ · ±{nf(c.tolerancePct, 1)}%
                  </span>
                </div>

                {c.invoices.length > 0 && (
                  <table style={{ marginTop: 10 }}>
                    <thead>
                      <tr>
                        <th>Delivery</th>
                        <th className="r">bbl</th>
                        <th className="r">$/bbl</th>
                        <th className="r">Amount</th>
                        <th>Tolerance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.invoices.map((i, idx) => (
                        <tr key={idx}>
                          <td className="num muted">{shortDate(i.deliveryDate)}</td>
                          <td className="r num">{nf(i.volumeBbl)}</td>
                          <td className="r num">{nf(i.pricePerBbl, 2)}</td>
                          <td className="r num">{money(i.amountMinor, i.currency)}</td>
                          <td>
                            <Badge tone={i.withinTolerance ? "ok" : "bad"}>
                              {i.withinTolerance ? "in band" : "outside"}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
          </div>
        </Card>

        <Card title="Brent assessment" note={latest ? `${nf(latest.pricePerBbl, 2)} / bbl` : "no quotes"}>
          <Sparkline values={brent.map((q) => q.pricePerBbl)} />
          <div className="legend">
            <span>
              <i style={{ background: "var(--amber)" }} />
              {brent.length} sessions
            </span>
            <span className={change >= 0 ? "pos" : "neg"}>
              {change >= 0 ? "+" : ""}
              {change.toFixed(2)}% over period
            </span>
          </div>
          <div className="faint" style={{ fontSize: 11, marginTop: 12, lineHeight: 1.6 }}>
            Index-linked contracts resolve against these quotes: a fixed premium over the delivery-date assessment, or a
            trailing average over N sessions.
          </div>
        </Card>
      </div>

      <Card title="Pricing engine">
        <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.7 }}>
          Three formula shapes are supported today: fixed price, index plus premium (single assessment), and trailing
          average plus premium. A missing assessment throws rather than defaulting to zero — an unpriced invoice is a
          visible failure, not a silent one. Invoicing multiplies barrels at 15 °C by the resolved price in integer
          minor units, so a thousand invoices cannot drift by a cent.
        </div>
      </Card>
    </>
  );
}
