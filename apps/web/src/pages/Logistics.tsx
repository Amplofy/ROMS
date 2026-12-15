import { useEffect, useState } from "react";
import { api, master, nf, post, shortDate, type MasterData, type Me, type Nomination } from "../api";
import { Badge, Bar, Card, EntryForm, Field } from "../ui";

const tone = (n: Nomination) => {
  if (n.status === "pending") return "warn" as const;
  return n.withinTolerance ? ("ok" as const) : ("bad" as const);
};

export function Logistics({ me }: { me: Me }) {
  const canWrite = me.permissions.includes("write");
  const [rows, setRows] = useState<Nomination[] | null>(null);
  const [master_, setMaster] = useState<MasterData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nom, setNom] = useState({
    materialId: "",
    fromLocationId: "",
    toLocationId: "",
    counterpartyId: "",
    nominatedVolume15M3: "",
    windowStart: "",
    windowEnd: "",
    tolerancePct: "2",
  });
  const [ticket, setTicket] = useState({ nominationId: "", grossObservedM3: "", freeWaterM3: "0", tempC: "15", density15: "" });

  const reload = () =>
    api<{ nominations: Nomination[] }>("/api/nominations")
      .then((r) => setRows(r.nominations))
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    void reload();
    master()
      .then(setMaster)
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <Card title="Logistics">{error}</Card>;
  if (!rows) return <div className="empty">Loading…</div>;

  const readonly = canWrite ? undefined : "The demo role is read-only.";

  return (
    <div className="stack">
      <div className="split">
        <EntryForm
          title="Nominate"
          note="route · volume · window"
          submitLabel="Create nomination"
          disabledReason={readonly}
          onSubmit={async () => {
            await post("/api/nominations", {
              materialId: nom.materialId,
              fromLocationId: nom.fromLocationId,
              toLocationId: nom.toLocationId,
              counterpartyId: nom.counterpartyId,
              nominatedVolume15M3: Number(nom.nominatedVolume15M3),
              windowStart: nom.windowStart ? new Date(nom.windowStart).toISOString() : undefined,
              windowEnd: nom.windowEnd ? new Date(nom.windowEnd).toISOString() : undefined,
              tolerancePct: Number(nom.tolerancePct) || 2,
            });
            await reload();
            return "Nomination created.";
          }}
        >
          <Field label="Material">
            <select className="input" value={nom.materialId} onChange={(e) => setNom({ ...nom, materialId: e.target.value })}>
              <option value="">select…</option>
              {(master_?.materials ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Counterparty">
            <select
              className="input"
              value={nom.counterpartyId}
              onChange={(e) => setNom({ ...nom, counterpartyId: e.target.value })}
            >
              <option value="">select…</option>
              {(master_?.counterparties ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="From">
            <select
              className="input"
              value={nom.fromLocationId}
              onChange={(e) => setNom({ ...nom, fromLocationId: e.target.value })}
            >
              <option value="">select…</option>
              {(master_?.locations ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="To">
            <select className="input" value={nom.toLocationId} onChange={(e) => setNom({ ...nom, toLocationId: e.target.value })}>
              <option value="">select…</option>
              {(master_?.locations ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Nominated m³ @15 °C">
            <input
              className="input"
              type="number"
              value={nom.nominatedVolume15M3}
              onChange={(e) => setNom({ ...nom, nominatedVolume15M3: e.target.value })}
            />
          </Field>
          <Field label="Tolerance %">
            <input
              className="input"
              type="number"
              step="0.1"
              value={nom.tolerancePct}
              onChange={(e) => setNom({ ...nom, tolerancePct: e.target.value })}
            />
          </Field>
          <Field label="Window start">
            <input
              className="input"
              type="date"
              value={nom.windowStart}
              onChange={(e) => setNom({ ...nom, windowStart: e.target.value })}
            />
          </Field>
          <Field label="Window end">
            <input
              className="input"
              type="date"
              value={nom.windowEnd}
              onChange={(e) => setNom({ ...nom, windowEnd: e.target.value })}
            />
          </Field>
        </EntryForm>

        <EntryForm
          title="Book ticket"
          note="measured against a nomination"
          submitLabel="Book ticket"
          disabledReason={readonly}
          onSubmit={async () => {
            await post(`/api/nominations/${ticket.nominationId}/tickets`, {
              grossObservedM3: Number(ticket.grossObservedM3),
              freeWaterM3: Number(ticket.freeWaterM3),
              tempC: Number(ticket.tempC),
              density15: Number(ticket.density15) || undefined,
            });
            await reload();
            return "Ticket booked.";
          }}
        >
          <Field label="Nomination" span={2}>
            <select
              className="input"
              value={ticket.nominationId}
              onChange={(e) => setTicket({ ...ticket, nominationId: e.target.value })}
            >
              <option value="">select…</option>
              {rows.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.code} · {n.material}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Gross observed m³">
            <input
              className="input"
              type="number"
              value={ticket.grossObservedM3}
              onChange={(e) => setTicket({ ...ticket, grossObservedM3: e.target.value })}
            />
          </Field>
          <Field label="Free water m³">
            <input
              className="input"
              type="number"
              value={ticket.freeWaterM3}
              onChange={(e) => setTicket({ ...ticket, freeWaterM3: e.target.value })}
            />
          </Field>
          <Field label="Temperature °C">
            <input
              className="input"
              type="number"
              step="0.1"
              value={ticket.tempC}
              onChange={(e) => setTicket({ ...ticket, tempC: e.target.value })}
            />
          </Field>
          <Field label="Density @15 °C" hint="blank uses the material default">
            <input
              className="input"
              type="number"
              step="0.1"
              value={ticket.density15}
              onChange={(e) => setTicket({ ...ticket, density15: e.target.value })}
            />
          </Field>
        </EntryForm>
      </div>

      {rows.length === 0 ? (
        <Card title="Nominations">
          <div className="muted" style={{ fontSize: 12.5 }}>
            No nominations yet. Create one above, then book tickets against it.
          </div>
        </Card>
      ) : (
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
      )}
    </div>
  );
}
