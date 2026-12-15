import { useEffect, useMemo, useState } from "react";
import { reconcileLoss } from "@oilerp/core/losses";
import {
  api,
  losses,
  master,
  nf,
  post,
  put,
  shortDate,
  type LossReport,
  type MasterData,
  type Me,
  type Tank,
} from "../api";
import { Badge, Card, Empty, EntryForm, Field } from "../ui";

const KINDS = ["receipt", "issue", "transfer", "adjustment"] as const;

const emptyLoss = {
  locationId: "",
  materialId: "",
  periodStart: "",
  periodEnd: "",
  openingM3: "",
  receiptsM3: "",
  issuesM3: "",
  closingM3: "",
  evaporativeM3: "",
  oceanM3: "",
  pumpingM3: "",
  shrinkageM3: "",
  tolerancePct: "0.5",
  note: "",
};

const n = (value: string) => (value.trim() === "" ? 0 : Number(value));

export function Operations({ me }: { me: Me }) {
  const canWrite = me.permissions.includes("write");

  const [master_, setMaster] = useState<MasterData | null>(null);
  const [reports, setReports] = useState<LossReport[] | null>(null);
  const [tanks, setTanks] = useState<Tank[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [movement, setMovement] = useState({
    kind: "receipt" as (typeof KINDS)[number],
    materialId: "",
    fromLocation: "",
    toLocation: "",
    observedVolumeM3: "",
    observedTempC: "15",
    reference: "",
  });

  const [gauge, setGauge] = useState({ code: "", levelMm: "", freeWaterMm: "0", tempC: "", density15: "" });

  const [loss, setLoss] = useState(emptyLoss);

  const reload = useMemo(
    () => () =>
      Promise.all([losses(), api<{ tanks: Tank[] }>("/api/tanks")])
        .then(([l, t]) => {
          setReports(l.reports);
          setTanks(t.tanks);
        })
        .catch((cause: Error) => setError(cause.message)),
    [],
  );

  useEffect(() => {
    master().then(setMaster).catch((cause: Error) => setError(cause.message));
    void reload();
  }, [reload]);

  const preview = useMemo(() => {
    try {
      return reconcileLoss(
        {
          openingM3: n(loss.openingM3),
          receiptsM3: n(loss.receiptsM3),
          issuesM3: n(loss.issuesM3),
          closingM3: n(loss.closingM3),
        },
        {
          evaporativeM3: n(loss.evaporativeM3),
          oceanM3: n(loss.oceanM3),
          pumpingM3: n(loss.pumpingM3),
          shrinkageM3: n(loss.shrinkageM3),
        },
        n(loss.tolerancePct) || 0.5,
      );
    } catch {
      return null;
    }
  }, [loss]);

  if (error) return <Card title="Operations">{error}</Card>;
  if (!master_ || !reports) return <div className="empty">Loading…</div>;

  const readonly = canWrite ? undefined : "The demo role is read-only. Sign in as an operator or owner to post movements.";

  return (
    <div className="stack">
      <div className="split">
        <EntryForm
          title="Post movement"
          note="append-only · hash chained"
          submitLabel="Post to ledger"
          disabledReason={readonly}
          onSubmit={async () => {
            const result = await post<{ volume15M3: number }>("/api/movements", {
              kind: movement.kind,
              materialId: movement.materialId,
              fromLocation: movement.fromLocation || undefined,
              toLocation: movement.toLocation || undefined,
              observedVolumeM3: n(movement.observedVolumeM3),
              observedTempC: n(movement.observedTempC),
              reference: movement.reference || "manual",
            });
            await reload();
            return `Posted ${nf(result.volume15M3, 1)} m³ at 15 °C.`;
          }}
        >
          <Field label="Movement type">
            <select
              className="input"
              value={movement.kind}
              onChange={(e) => setMovement({ ...movement, kind: e.target.value as (typeof KINDS)[number] })}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Material">
            <select
              className="input"
              value={movement.materialId}
              onChange={(e) => setMovement({ ...movement, materialId: e.target.value })}
            >
              <option value="">select…</option>
              {master_.materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="From" hint="required for issue and transfer">
            <select
              className="input"
              value={movement.fromLocation}
              onChange={(e) => setMovement({ ...movement, fromLocation: e.target.value })}
            >
              <option value="">—</option>
              {master_.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="To" hint="required for receipt, transfer and adjustment">
            <select
              className="input"
              value={movement.toLocation}
              onChange={(e) => setMovement({ ...movement, toLocation: e.target.value })}
            >
              <option value="">—</option>
              {master_.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Observed m³" hint="negative on an adjustment books a loss">
            <input
              className="input"
              type="number"
              step="0.1"
              value={movement.observedVolumeM3}
              onChange={(e) => setMovement({ ...movement, observedVolumeM3: e.target.value })}
            />
          </Field>
          <Field label="Observed °C">
            <input
              className="input"
              type="number"
              step="0.1"
              value={movement.observedTempC}
              onChange={(e) => setMovement({ ...movement, observedTempC: e.target.value })}
            />
          </Field>
          <Field label="Reference" span={2}>
            <input
              className="input"
              placeholder="ticket, B/L, meter run"
              value={movement.reference}
              onChange={(e) => setMovement({ ...movement, reference: e.target.value })}
            />
          </Field>
        </EntryForm>

        <EntryForm
          title="Take a gauge"
          note="level → stock"
          submitLabel="Record gauge"
          disabledReason={readonly}
          onSubmit={async () => {
            const result = await put<{ volume15M3: number }>(`/api/tanks/${gauge.code}/gauge`, {
              levelMm: n(gauge.levelMm),
              freeWaterMm: n(gauge.freeWaterMm),
              tempC: n(gauge.tempC),
              density15: n(gauge.density15),
            });
            await reload();
            return `Gauge recorded: ${nf(result.volume15M3, 1)} m³ at 15 °C.`;
          }}
        >
          <Field label="Tank" span={2}>
            <select className="input" value={gauge.code} onChange={(e) => setGauge({ ...gauge, code: e.target.value })}>
              <option value="">select…</option>
              {tanks.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.code} — {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Level (mm)">
            <input
              className="input"
              type="number"
              value={gauge.levelMm}
              onChange={(e) => setGauge({ ...gauge, levelMm: e.target.value })}
            />
          </Field>
          <Field label="Free water (mm)">
            <input
              className="input"
              type="number"
              value={gauge.freeWaterMm}
              onChange={(e) => setGauge({ ...gauge, freeWaterMm: e.target.value })}
            />
          </Field>
          <Field label="Temperature °C">
            <input
              className="input"
              type="number"
              step="0.1"
              value={gauge.tempC}
              onChange={(e) => setGauge({ ...gauge, tempC: e.target.value })}
            />
          </Field>
          <Field label="Density @15 °C">
            <input
              className="input"
              type="number"
              step="0.1"
              value={gauge.density15}
              onChange={(e) => setGauge({ ...gauge, density15: e.target.value })}
            />
          </Field>
        </EntryForm>
      </div>

      <EntryForm
        title="Loss & gain report"
        note={preview ? `total ${nf(preview.totalLossM3, 1)} m³ · unaccounted ${nf(preview.unaccountedM3, 1)} m³` : undefined}
        submitLabel="File report"
        disabledReason={readonly}
        onSubmit={async () => {
          await post("/api/operations/losses", {
            locationId: loss.locationId,
            materialId: loss.materialId,
            periodStart: loss.periodStart,
            periodEnd: loss.periodEnd,
            openingM3: n(loss.openingM3),
            receiptsM3: n(loss.receiptsM3),
            issuesM3: n(loss.issuesM3),
            closingM3: n(loss.closingM3),
            evaporativeM3: n(loss.evaporativeM3),
            oceanM3: n(loss.oceanM3),
            pumpingM3: n(loss.pumpingM3),
            shrinkageM3: n(loss.shrinkageM3),
            tolerancePct: n(loss.tolerancePct) || 0.5,
            note: loss.note,
          });
          setLoss(emptyLoss);
          await reload();
          return "Loss report filed.";
        }}
      >
        <Field label="Location">
          <select className="input" value={loss.locationId} onChange={(e) => setLoss({ ...loss, locationId: e.target.value })}>
            <option value="">select…</option>
            {master_.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Material">
          <select className="input" value={loss.materialId} onChange={(e) => setLoss({ ...loss, materialId: e.target.value })}>
            <option value="">select…</option>
            {master_.materials.map((m) => (
              <option key={m.id} value={m.id}>
                {m.code}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Period start">
          <input className="input" type="date" value={loss.periodStart} onChange={(e) => setLoss({ ...loss, periodStart: e.target.value })} />
        </Field>
        <Field label="Period end">
          <input className="input" type="date" value={loss.periodEnd} onChange={(e) => setLoss({ ...loss, periodEnd: e.target.value })} />
        </Field>
        <Field label="Opening m³">
          <input className="input" type="number" value={loss.openingM3} onChange={(e) => setLoss({ ...loss, openingM3: e.target.value })} />
        </Field>
        <Field label="Receipts m³">
          <input className="input" type="number" value={loss.receiptsM3} onChange={(e) => setLoss({ ...loss, receiptsM3: e.target.value })} />
        </Field>
        <Field label="Issues m³">
          <input className="input" type="number" value={loss.issuesM3} onChange={(e) => setLoss({ ...loss, issuesM3: e.target.value })} />
        </Field>
        <Field label="Closing m³" hint="from the gauge">
          <input className="input" type="number" value={loss.closingM3} onChange={(e) => setLoss({ ...loss, closingM3: e.target.value })} />
        </Field>
        <Field label="Evaporative m³">
          <input
            className="input"
            type="number"
            value={loss.evaporativeM3}
            onChange={(e) => setLoss({ ...loss, evaporativeM3: e.target.value })}
          />
        </Field>
        <Field label="Ocean m³">
          <input className="input" type="number" value={loss.oceanM3} onChange={(e) => setLoss({ ...loss, oceanM3: e.target.value })} />
        </Field>
        <Field label="Pumping m³">
          <input className="input" type="number" value={loss.pumpingM3} onChange={(e) => setLoss({ ...loss, pumpingM3: e.target.value })} />
        </Field>
        <Field label="Shrinkage m³">
          <input
            className="input"
            type="number"
            value={loss.shrinkageM3}
            onChange={(e) => setLoss({ ...loss, shrinkageM3: e.target.value })}
          />
        </Field>
        <Field label="Tolerance %">
          <input
            className="input"
            type="number"
            step="0.1"
            value={loss.tolerancePct}
            onChange={(e) => setLoss({ ...loss, tolerancePct: e.target.value })}
          />
        </Field>
        <Field label="Note" span={2}>
          <input className="input" value={loss.note} onChange={(e) => setLoss({ ...loss, note: e.target.value })} />
        </Field>
      </EntryForm>

      <Card title="Loss & gain by cause" note={`${reports.length} reports · parts sum to the measured total`}>
        {reports.length === 0 ? (
          <Empty>No loss reports filed yet.</Empty>
        ) : (
          <div className="loss-list">
            {reports.map((r) => (
              <article key={r.id} className="loss-row">
                <div className="loss-head">
                  <div>
                    <span className="mono">{r.locationCode}</span>
                    <span className="faint"> · {r.materialCode}</span>
                    <span className="faint">
                      {" "}
                      · {shortDate(r.periodStart)} → {shortDate(r.periodEnd)}
                    </span>
                  </div>
                  <div className="loss-figures">
                    <span className={r.totalLossM3 > 0 ? "neg" : "pos"}>
                      {nf(r.totalLossM3, 1)} m³
                      <span className="faint"> ({r.totalLossPct >= 0 ? "+" : ""}{r.totalLossPct.toFixed(3)}%)</span>
                    </span>
                    <Badge tone={r.withinTolerance ? "ok" : "bad"}>
                      {r.withinTolerance ? "in tolerance" : "breach"}
                    </Badge>
                  </div>
                </div>

                <div className="loss-bar">
                  {r.lines
                    .filter((l) => l.volumeM3 > 0)
                    .map((l) => (
                      <span
                        key={l.cause}
                        className={`seg ${l.cause}`}
                        style={{ flexGrow: Math.max(l.volumeM3, 0.0001) }}
                        title={`${l.label}: ${nf(l.volumeM3, 1)} m³`}
                      />
                    ))}
                </div>

                <div className="loss-lines">
                  {r.lines.map((l) => (
                    <div key={l.cause} className="loss-line">
                      <span className={`dot ${l.cause}`} />
                      <span className="name">{l.label}</span>
                      <span className="val">{nf(l.volumeM3, 1)} m³</span>
                      <span className="faint">{l.pctOfLoss.toFixed(1)}% of loss</span>
                    </div>
                  ))}
                </div>

                <div className="loss-foot">
                  <span className="faint">
                    throughput {nf(r.throughputM3, 0)} m³ · expected close {nf(r.expectedClosingM3, 0)} m³
                    {r.lossPerDayM3 !== null ? ` · ${nf(r.lossPerDayM3, 2)} m³/day` : ""}
                  </span>
                  {r.flags.length > 0 && <span className="flag">{r.flags.join(" · ")}</span>}
                </div>
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
