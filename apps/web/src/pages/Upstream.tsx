import { useEffect, useState } from "react";
import { api, money, nf, post, type Me, type ProductionPayload } from "../api";
import { Card, EntryForm, Field, KV } from "../ui";

interface JV {
  id: string;
  code: string;
  name: string;
  partners: { ownerId: string; interest: number }[];
}

export function Upstream({ me }: { me: Me }) {
  const canWrite = me.permissions.includes("write");
  const [data, setData] = useState<ProductionPayload | null>(null);
  const [jvs, setJvs] = useState<JV[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    wellName: "",
    leaseId: "LSE-PL208",
    month: "",
    oilBbl: "",
    gasMcf: "",
    waterBbl: "",
  });

  const reload = () =>
    Promise.all([api<ProductionPayload>("/api/production"), api<{ jointVentures: JV[] }>("/api/jvs")])
      .then(([p, j]) => {
        setData(p);
        setJvs(j.jointVentures);
      })
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    void reload();
  }, []);

  if (error) return <Card title="Upstream">{error}</Card>;
  if (!data) return <div className="empty">Loading…</div>;

  const productionForm = (
    <EntryForm
      title="Record production"
      note="monthly well volumes"
      submitLabel="Record month"
      disabledReason={canWrite ? undefined : "The demo role is read-only."}
      onSubmit={async () => {
        await post("/api/production", {
          wellName: draft.wellName,
          leaseId: draft.leaseId,
          month: draft.month,
          oilBbl: Number(draft.oilBbl),
          gasMcf: Number(draft.gasMcf),
          waterBbl: Number(draft.waterBbl),
        });
        await reload();
        return "Production recorded.";
      }}
    >
      <Field label="Well">
        <input
          className="input"
          placeholder="14/9-C"
          value={draft.wellName}
          onChange={(e) => setDraft({ ...draft, wellName: e.target.value })}
        />
      </Field>
      <Field label="Lease">
        <input className="input" value={draft.leaseId} onChange={(e) => setDraft({ ...draft, leaseId: e.target.value })} />
      </Field>
      <Field label="Month">
        <input
          className="input"
          type="month"
          value={draft.month}
          onChange={(e) => setDraft({ ...draft, month: e.target.value })}
        />
      </Field>
      <Field label="Oil bbl">
        <input
          className="input"
          type="number"
          value={draft.oilBbl}
          onChange={(e) => setDraft({ ...draft, oilBbl: e.target.value })}
        />
      </Field>
      <Field label="Gas Mcf">
        <input
          className="input"
          type="number"
          value={draft.gasMcf}
          onChange={(e) => setDraft({ ...draft, gasMcf: e.target.value })}
        />
      </Field>
      <Field label="Water bbl">
        <input
          className="input"
          type="number"
          value={draft.waterBbl}
          onChange={(e) => setDraft({ ...draft, waterBbl: e.target.value })}
        />
      </Field>
    </EntryForm>
  );

  if (!data.revenue) {
    return (
      <div className="stack">
        {productionForm}
        <Card title="Production & revenue">
          <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.7 }}>
            No division of interest is configured for this tenant yet. Production accounting needs at least one
            working-interest owner before revenue can be distributed. The demo tenant shows a fully populated example.
          </div>
        </Card>
      </div>
    );
  }

  const maxOil = Math.max(...data.months.map((m) => m.oilBbl), 1);
  const r = data.revenue;
  const gross = r.grossValueMinor;
  const pct = (v: number) => (gross > 0 ? (v / gross) * 100 : 0);

  return (
    <div className="stack">
      {productionForm}
      <div className="split">
        <Card title="Production by month" note="oil, bbl">
          <div style={{ display: "flex", alignItems: "flex-end", gap: 18, height: 150 }}>
            {data.months.map((m) => (
              <div key={m.month} style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
                <div className="num" style={{ fontSize: 11, marginBottom: 5 }}>
                  {nf(m.oilBbl)}
                </div>
                <div
                  style={{
                    height: `${(m.oilBbl / maxOil) * 100}px`,
                    background: "var(--amber)",
                    opacity: 0.85,
                  }}
                />
                <div className="faint num" style={{ fontSize: 10, marginTop: 6 }}>
                  {m.month}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Revenue waterfall" note="latest assessment">
          <div className="waterfall">
            <span style={{ width: `${pct(r.severanceMinor)}%`, background: "var(--red)" }} />
            <span style={{ width: `${pct(r.royaltyMinor)}%`, background: "var(--amber)" }} />
            <span style={{ width: `${pct(r.distributableMinor)}%`, background: "var(--teal)" }} />
          </div>
          <div className="legend">
            <span>
              <i style={{ background: "var(--red)" }} />
              severance {money(r.severanceMinor, r.currency)}
            </span>
            <span>
              <i style={{ background: "var(--amber)" }} />
              royalty {money(r.royaltyMinor, r.currency)}
            </span>
            <span>
              <i style={{ background: "var(--teal)" }} />
              distributable {money(r.distributableMinor, r.currency)}
            </span>
          </div>
          <div style={{ marginTop: 16 }}>
            <KV k="Gross value" v={money(r.grossValueMinor, r.currency)} />
            <KV k="Oil price used" v={`${nf(r.oilPricePerBbl, 2)} / bbl`} />
            <KV k="Severance" v={money(r.severanceMinor, r.currency)} />
            <KV k="Royalty" v={money(r.royaltyMinor, r.currency)} />
            <KV k="Distributable" v={money(r.distributableMinor, r.currency)} />
          </div>
        </Card>
      </div>

      <div className="split">
        <Card title="Division of interest" note="working interest owners">
          <table>
            <thead>
              <tr>
                <th>Owner</th>
                <th className="r">Interest</th>
                <th className="r">Net share</th>
              </tr>
            </thead>
            <tbody>
              {data.doi.map((d) => {
                const share = r.ownerShares.find((s) => s.ownerId === d.ownerId);
                return (
                  <tr key={d.ownerId}>
                    <td>{d.ownerName}</td>
                    <td className="r num">{(d.interest * 100).toFixed(2)}%</td>
                    <td className="r num">{share ? money(share.netMinor, r.currency) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="faint" style={{ fontSize: 11, marginTop: 10 }}>
            Shares are allocated with the rounding residue assigned to the largest interest, so partner allocations sum
            exactly to the distributable amount.
          </div>
        </Card>

        <Card title="Joint ventures">
          <div className="stack">
            {jvs.map((j) => (
              <div key={j.id} className="tank-card">
                <div className="top">
                  <span className="code">{j.code}</span>
                  <span className="faint" style={{ fontSize: 11 }}>
                    {j.partners.length} partners
                  </span>
                </div>
                <div className="faint" style={{ fontSize: 11, marginBottom: 6 }}>
                  {j.name}
                </div>
                {j.partners.map((p) => (
                  <div key={p.ownerId} className="kv">
                    <span className="k">{p.ownerId}</span>
                    <span className="v">{(p.interest * 100).toFixed(2)}%</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card title="Well performance" padded={false}>
        <table>
          <thead>
            <tr>
              <th>Well</th>
              <th>Lease</th>
              <th>Month</th>
              <th className="r">Oil bbl</th>
              <th className="r">Gas Mcf</th>
              <th className="r">Water bbl</th>
              <th className="r">Water cut</th>
            </tr>
          </thead>
          <tbody>
            {data.wells.map((w, i) => {
              const liquids = w.oilBbl + w.waterBbl;
              return (
                <tr key={i}>
                  <td className="num">{w.wellName}</td>
                  <td className="muted">{w.leaseId}</td>
                  <td className="num muted">{w.month}</td>
                  <td className="r num">{nf(w.oilBbl)}</td>
                  <td className="r num">{nf(w.gasMcf)}</td>
                  <td className="r num">{nf(w.waterBbl)}</td>
                  <td className="r num muted">{liquids > 0 ? ((w.waterBbl / liquids) * 100).toFixed(1) : "0.0"}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
