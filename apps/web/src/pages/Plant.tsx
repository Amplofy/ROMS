import { useEffect, useMemo, useState } from "react";
import { computePlantRun, unitThroughput } from "@oilerp/core/plant";
import { plantRuns, nf, post, shortDate, type Me, type PlantRun } from "../api";
import { Badge, Bar, Card, Empty, EntryForm, Field } from "../ui";

interface DietRow {
  name: string;
  sharePct: string;
  api: string;
  sulphurPct: string;
}

interface YieldRow {
  name: string;
  volumePct: string;
}

const n = (value: string) => (value.trim() === "" ? 0 : Number(value));

const startDiet: DietRow[] = [
  { name: "Brent Blend", sharePct: "60", api: "38.2", sulphurPct: "0.37" },
  { name: "Arab Heavy", sharePct: "40", api: "27.7", sulphurPct: "2.9" },
];

const startYields: YieldRow[] = [
  { name: "LPG", volumePct: "2.8" },
  { name: "Naphtha", volumePct: "17.5" },
  { name: "Jet A-1", volumePct: "10.8" },
  { name: "Diesel", volumePct: "26.4" },
  { name: "VGO", volumePct: "33.2" },
];

export function Plant({ me }: { me: Me }) {
  const canWrite = me.permissions.includes("write");
  const [runs, setRuns] = useState<PlantRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [header, setHeader] = useState({ code: "", plant: "Crude Distillation Unit 1", intakeM3: "28500", note: "" });
  const [diet, setDiet] = useState<DietRow[]>(startDiet);
  const [yields, setYields] = useState<YieldRow[]>(startYields);

  const reload = useMemo(
    () => () =>
      plantRuns()
        .then((r) => setRuns(r.runs))
        .catch((cause: Error) => setError(cause.message)),
    [],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const shareTotal = diet.reduce((sum, d) => sum + n(d.sharePct), 0);
  const yieldTotal = yields.reduce((sum, y) => sum + n(y.volumePct), 0);

  const preview = useMemo(() => {
    try {
      const run = computePlantRun({
        intakeM3: n(header.intakeM3),
        components: diet
          .filter((d) => d.name.trim() !== "")
          .map((d) => ({
            crudeId: d.name,
            name: d.name,
            sharePct: n(d.sharePct),
            api: n(d.api),
            sulphurPct: n(d.sulphurPct),
          })),
        yields: yields
          .filter((y) => y.name.trim() !== "")
          .map((y) => ({ productId: y.name, name: y.name, volumePct: n(y.volumePct) })),
      });
      return { run, throughput: unitThroughput(run.intakeBbl, 12) };
    } catch {
      return null;
    }
  }, [diet, yields, header.intakeM3]);

  if (error) return <Card title="Plant operations">{error}</Card>;
  if (!runs) return <div className="empty">Loading…</div>;

  const readonly = canWrite ? undefined : "The demo role is read-only. Sign in as an operator or owner to book a run.";

  return (
    <div className="stack">
      <div className="split">
        <EntryForm
          title="Book plant run"
          note="diet → blend → slate"
          submitLabel="Book run"
          disabledReason={readonly}
          onSubmit={async () => {
            await post("/api/plant/runs", {
              code: header.code,
              plant: header.plant,
              intakeM3: n(header.intakeM3),
              note: header.note,
              components: diet
                .filter((d) => d.name.trim() !== "")
                .map((d) => ({
                  crudeId: d.name,
                  name: d.name,
                  sharePct: n(d.sharePct),
                  api: n(d.api),
                  sulphurPct: n(d.sulphurPct),
                })),
              yields: yields
                .filter((y) => y.name.trim() !== "")
                .map((y) => ({ productId: y.name, name: y.name, volumePct: n(y.volumePct) })),
            });
            await reload();
            return "Run booked.";
          }}
        >
          <Field label="Run code">
            <input
              className="input"
              placeholder="auto"
              value={header.code}
              onChange={(e) => setHeader({ ...header, code: e.target.value })}
            />
          </Field>
          <Field label="Unit">
            <input className="input" value={header.plant} onChange={(e) => setHeader({ ...header, plant: e.target.value })} />
          </Field>
          <Field label="Intake m³">
            <input
              className="input"
              type="number"
              value={header.intakeM3}
              onChange={(e) => setHeader({ ...header, intakeM3: e.target.value })}
            />
          </Field>
          <Field label="Note">
            <input className="input" value={header.note} onChange={(e) => setHeader({ ...header, note: e.target.value })} />
          </Field>

          <div className="subhead span-3">
            <span>Crude diet</span>
            <span className={Math.abs(shareTotal - 100) < 0.001 ? "ok" : "neg"}>shares {shareTotal.toFixed(1)}% / 100%</span>
          </div>
          {diet.map((row, i) => (
            <div key={i} className="row-line span-3">
              <input
                className="input grow"
                placeholder="crude"
                value={row.name}
                onChange={(e) => setDiet(diet.map((r, idx) => (idx === i ? { ...r, name: e.target.value } : r)))}
              />
              <input
                className="input w-90"
                type="number"
                placeholder="%"
                value={row.sharePct}
                onChange={(e) => setDiet(diet.map((r, idx) => (idx === i ? { ...r, sharePct: e.target.value } : r)))}
              />
              <input
                className="input w-90"
                type="number"
                step="0.1"
                placeholder="°API"
                value={row.api}
                onChange={(e) => setDiet(diet.map((r, idx) => (idx === i ? { ...r, api: e.target.value } : r)))}
              />
              <input
                className="input w-90"
                type="number"
                step="0.01"
                placeholder="S %"
                value={row.sulphurPct}
                onChange={(e) => setDiet(diet.map((r, idx) => (idx === i ? { ...r, sulphurPct: e.target.value } : r)))}
              />
              <button
                type="button"
                className="btn ghost"
                onClick={() => setDiet(diet.filter((_, idx) => idx !== i))}
                aria-label="remove component"
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn ghost span-3"
            onClick={() => setDiet([...diet, { name: "", sharePct: "0", api: "35", sulphurPct: "1" }])}
          >
            + component
          </button>

          <div className="subhead span-3">
            <span>Yield slate</span>
            <span className={yieldTotal <= 100 ? "ok" : "neg"}>
              products {yieldTotal.toFixed(1)}% · fuel & loss {(100 - yieldTotal).toFixed(1)}%
            </span>
          </div>
          {yields.map((row, i) => (
            <div key={i} className="row-line span-3">
              <input
                className="input grow"
                placeholder="product"
                value={row.name}
                onChange={(e) => setYields(yields.map((r, idx) => (idx === i ? { ...r, name: e.target.value } : r)))}
              />
              <input
                className="input w-90"
                type="number"
                step="0.1"
                placeholder="%"
                value={row.volumePct}
                onChange={(e) => setYields(yields.map((r, idx) => (idx === i ? { ...r, volumePct: e.target.value } : r)))}
              />
              <button
                type="button"
                className="btn ghost"
                onClick={() => setYields(yields.filter((_, idx) => idx !== i))}
                aria-label="remove product"
              >
                ×
              </button>
            </div>
          ))}
          <button type="button" className="btn ghost span-3" onClick={() => setYields([...yields, { name: "", volumePct: "0" }])}>
            + product
          </button>
        </EntryForm>

        <Card title="Computed" note="live, before you post">
          {!preview ? (
            <Empty>Fix the diet or slate to see the balance.</Empty>
          ) : (
            <div className="stack-tight">
              <div className="kv">
                <span className="k">Blend</span>
                <span className="v">
                  {preview.run.diet.api.toFixed(2)} °API · {preview.run.diet.sulphurPct.toFixed(2)}% S ·{" "}
                  {preview.run.diet.density15KgM3.toFixed(1)} kg/m³
                </span>
              </div>
              <div className="kv">
                <span className="k">Intake</span>
                <span className="v">
                  {nf(preview.run.intakeM3, 0)} m³ · {nf(preview.run.intakeBbl, 0)} bbl · {nf(preview.run.intakeMassKg / 1000, 0)} t
                </span>
              </div>
              <div className="kv">
                <span className="k">Rate</span>
                <span className="v">{nf(preview.throughput.bblPerDay, 0)} bbl/day over 12 h</span>
              </div>
              <div className="kv">
                <span className="k">Fuel & loss</span>
                <span className="v">
                  {preview.run.fuelLossPct.toFixed(2)}% · {nf(preview.run.fuelLossM3, 0)} m³
                </span>
              </div>
              <div className="kv">
                <span className="k">Balance</span>
                <span className="v">
                  <Badge tone={preview.run.balanced ? "ok" : "bad"}>
                    {preview.run.balanced ? "closes at 100%" : "does not close"}
                  </Badge>
                </span>
              </div>

              <div className="slate">
                {preview.run.products.map((p) => (
                  <div key={p.productId} className="slate-row">
                    <span className="name">{p.name}</span>
                    <Bar pct={p.volumePct} tone="teal" />
                    <span className="val">{p.volumePct.toFixed(1)}%</span>
                    <span className="faint">{nf(p.bbl, 0)} bbl</span>
                  </div>
                ))}
              </div>
              {preview.run.flags.length > 0 && <div className="flag">{preview.run.flags.join(" · ")}</div>}
            </div>
          )}
        </Card>
      </div>

      <Card title="Runs" note={`${runs.length} booked`}>
        {runs.length === 0 ? (
          <Empty>No plant runs booked yet.</Empty>
        ) : (
          <div className="run-list">
            {runs.map((r) => (
              <article key={r.id} className="run-row">
                <div className="run-head">
                  <div>
                    <span className="mono">{r.code}</span>
                    <span className="faint"> · {r.plant}</span>
                    <span className="faint"> · {shortDate(r.startedAt)}</span>
                  </div>
                  <div className="run-figures">
                    <span>{nf(r.intakeBbl, 0)} bbl</span>
                    {r.error ? (
                      <Badge tone="bad">not computable</Badge>
                    ) : (
                      <Badge tone={r.balanced ? "ok" : "warn"}>
                        {r.balanced ? "balanced" : "check balance"}
                      </Badge>
                    )}
                  </div>
                </div>
                {r.error ? (
                  <div className="flag">{r.error}</div>
                ) : (
                  <>
                    <div className="run-meta">
                      <span>
                        diet {r.diet.api.toFixed(2)} °API · {r.diet.sulphurPct.toFixed(2)}% S
                      </span>
                      <span>
                        products {r.productVolumePct.toFixed(1)}% · fuel & loss {r.fuelLossPct.toFixed(1)}%
                      </span>
                      <span>mass yield {r.massClosurePct.toFixed(1)}%</span>
                    </div>
                    <div className="slate">
                      {r.products.map((p) => (
                        <div key={p.productId} className="slate-row">
                          <span className="name">{p.name}</span>
                          <Bar pct={p.volumePct} tone="teal" />
                          <span className="val">{p.volumePct.toFixed(1)}%</span>
                          <span className="faint">{nf(p.volume15M3, 0)} m³</span>
                        </div>
                      ))}
                    </div>
                    {r.flags.length > 0 && <div className="flag">{r.flags.join(" · ")}</div>}
                  </>
                )}
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
