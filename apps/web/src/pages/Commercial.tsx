import { useEffect, useState } from "react";
import { api, formulaText, master, money, nf, post, shortDate, type Contract, type MasterData, type Me, type Quote } from "../api";
import { Badge, Card, EntryForm, Field, Sparkline } from "../ui";

export function Commercial({ me }: { me: Me }) {
  const canWrite = me.permissions.includes("write");
  const [contracts, setContracts] = useState<Contract[] | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [master_, setMaster] = useState<MasterData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    type: "sale",
    counterpartyId: "",
    materialId: "",
    volume15M3: "",
    pricePerBbl: "84",
    incoterm: "FOB",
    currency: "USD",
    tolerancePct: "2",
  });

  const reload = () =>
    api<{ contracts: Contract[]; quotes: Quote[] }>("/api/contracts")
      .then((r) => {
        setContracts(r.contracts);
        setQuotes(r.quotes);
      })
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    void reload();
    master()
      .then(setMaster)
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <Card title="Commercial">{error}</Card>;
  if (!contracts) return <div className="empty">Loading…</div>;

  const brent = quotes.filter((q) => q.index === "BRENT");
  const latest = brent[brent.length - 1];
  const first = brent[0];
  const change = latest && first ? ((latest.pricePerBbl - first.pricePerBbl) / first.pricePerBbl) * 100 : 0;

  const readonly = canWrite ? undefined : "The demo role is read-only.";

  return (
    <div className="stack">
      <EntryForm
        title="Add contract"
        note="fixed price"
        submitLabel="Create contract"
        disabledReason={readonly}
        onSubmit={async () => {
          await post("/api/contracts", {
            type: draft.type,
            counterpartyId: draft.counterpartyId,
            materialId: draft.materialId,
            volume15M3: Number(draft.volume15M3),
            pricePerBbl: Number(draft.pricePerBbl),
            incoterm: draft.incoterm,
            currency: draft.currency,
            tolerancePct: Number(draft.tolerancePct) || 2,
          });
          await reload();
          return "Contract created.";
        }}
      >
        <Field label="Type">
          <select className="input" value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
            <option value="sale">sale</option>
            <option value="purchase">purchase</option>
          </select>
        </Field>
        <Field label="Counterparty">
          <select
            className="input"
            value={draft.counterpartyId}
            onChange={(e) => setDraft({ ...draft, counterpartyId: e.target.value })}
          >
            <option value="">select…</option>
            {(master_?.counterparties ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Material">
          <select className="input" value={draft.materialId} onChange={(e) => setDraft({ ...draft, materialId: e.target.value })}>
            <option value="">select…</option>
            {(master_?.materials ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.code}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Volume m³ @15 °C">
          <input
            className="input"
            type="number"
            value={draft.volume15M3}
            onChange={(e) => setDraft({ ...draft, volume15M3: e.target.value })}
          />
        </Field>
        <Field label="Price / bbl">
          <input
            className="input"
            type="number"
            step="0.01"
            value={draft.pricePerBbl}
            onChange={(e) => setDraft({ ...draft, pricePerBbl: e.target.value })}
          />
        </Field>
        <Field label="Incoterm">
          <select className="input" value={draft.incoterm} onChange={(e) => setDraft({ ...draft, incoterm: e.target.value })}>
            {["FOB", "CIF", "CFR", "DAP", "FCA"].map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Currency">
          <input className="input" value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value })} />
        </Field>
        <Field label="Tolerance %">
          <input
            className="input"
            type="number"
            step="0.1"
            value={draft.tolerancePct}
            onChange={(e) => setDraft({ ...draft, tolerancePct: e.target.value })}
          />
        </Field>
      </EntryForm>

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
    </div>
  );
}
