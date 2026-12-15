import { useEffect, useState } from "react";
import { post, type Me } from "../api";
import { api, nf, type Tank } from "../api";
import { Bar, Card, EntryForm, Field } from "../ui";

export function Tanks({ me }: { me: Me }) {
  const canWrite = me.permissions.includes("write");
  const [draft, setDraft] = useState({ code: "", name: "", capacityM3: "", density15: "855" });

  const [tanks, setTanks] = useState<Tank[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ tanks: Tank[] }>("/api/tanks")
      .then((r) => setTanks(r.tanks))
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <Card title="Tanks">{error}</Card>;
  if (!tanks) return <div className="empty">Loading…</div>;

  if (tanks.length === 0) {
    return (
      <Card title="Tank inventory">
        <div className="muted" style={{ fontSize: 12.5 }}>
          No tanks are configured for this tenant. Tanks, strapping tables and gauges are master data — add them
          before movements can be posted to them.
        </div>
      </Card>
    );
  }

  const totalCap = tanks.reduce((s, t) => s + t.capacityM3, 0);
  const totalVol = tanks.reduce((s, t) => s + t.volume15M3, 0);

  return (
    <div className="stack">
      <EntryForm
        title="Add tank"
        note="master data"
        submitLabel="Create tank"
        disabledReason={canWrite ? undefined : "The demo role is read-only."}
        onSubmit={async () => {
          await post("/api/tanks", {
            code: draft.code,
            name: draft.name,
            capacityM3: Number(draft.capacityM3),
            density15: Number(draft.density15),
          });
          setDraft({ code: "", name: "", capacityM3: "", density15: "855" });
          const next = await api<{ tanks: Tank[] }>("/api/tanks");
          setTanks(next.tanks);
          return `Tank ${draft.code.toUpperCase()} created.`;
        }}
      >
        <Field label="Code">
          <input className="input" value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} />
        </Field>
        <Field label="Name">
          <input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </Field>
        <Field label="Capacity m³">
          <input
            className="input"
            type="number"
            value={draft.capacityM3}
            onChange={(e) => setDraft({ ...draft, capacityM3: e.target.value })}
          />
        </Field>
        <Field label="Product density @15 °C" hint="seeds the strapping table">
          <input
            className="input"
            type="number"
            step="0.1"
            value={draft.density15}
            onChange={(e) => setDraft({ ...draft, density15: e.target.value })}
          />
        </Field>
      </EntryForm>

      <Card title="Tank inventory" note={`${nf(totalVol)} m³ of ${nf(totalCap)} m³ capacity`} padded={false}>
        <table>
          <thead>
            <tr>
              <th>Tank</th>
              <th>Level</th>
              <th className="r">Temp °C</th>
              <th className="r">CTL</th>
              <th className="r">Observed m³</th>
              <th className="r">Physical @15 °C</th>
              <th className="r">Book @15 °C</th>
              <th className="r">Variance</th>
              <th style={{ width: 130 }}>Fill</th>
            </tr>
          </thead>
          <tbody>
            {tanks.map((t) => {
              const breach = Math.abs(t.variancePct) > 0.5;
              return (
                <tr key={t.code}>
                  <td>
                    <div className="num">{t.code}</div>
                    <div className="faint" style={{ fontSize: 11 }}>
                      {t.name}
                    </div>
                  </td>
                  <td className="num">
                    {nf(t.levelMm)} mm
                    {t.freeWaterMm > 0 && <span className="faint"> · fw {nf(t.freeWaterMm)}</span>}
                  </td>
                  <td className="r num">{nf(t.tempC, 1)}</td>
                  <td className="r num muted">{t.ctl.toFixed(5)}</td>
                  <td className="r num">{nf(t.productObservedM3, 1)}</td>
                  <td className="r num">{nf(t.volume15M3, 1)}</td>
                  <td className="r num muted">{nf(t.bookM3, 1)}</td>
                  <td className="r">
                    <span className={breach ? "neg num" : "num"}>
                      {t.variancePct >= 0 ? "+" : ""}
                      {t.variancePct.toFixed(2)}%
                    </span>
                    <div className="faint num" style={{ fontSize: 10 }}>
                      {t.varianceM3 >= 0 ? "+" : ""}
                      {nf(t.varianceM3, 1)} m³
                    </div>
                  </td>
                  <td>
                    <Bar pct={t.fillPct} tone={breach ? "red" : "teal"} />
                    <div className="faint num" style={{ fontSize: 10, marginTop: 3 }}>
                      {t.fillPct.toFixed(1)}%
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <Card title="How this is computed">
        <div className="stack muted" style={{ fontSize: 12.5, lineHeight: 1.7 }}>
          <div>
            <strong>Gauge → stock.</strong> Level is converted through the tank's strapping table, free water is
            deducted, then the product volume is corrected to 15 °C with the CTL from API MPMS 11.1 Table 54B for the
            measured density and temperature.
          </div>
          <div>
            <strong>Book → physical.</strong> The book figure is a fold over every movement posted to that tank in the
            ledger — never a stored total. Variance is physical minus book, and a breach beyond 0.5% is raised as an
            exception.
          </div>
          <div>
            <strong>Why it matters.</strong> In a periodic-reconciliation system these numbers are only comparable
            after a close run. Here they are comparable the moment the gauge is read.
          </div>
        </div>
      </Card>
    </div>
  );
}
