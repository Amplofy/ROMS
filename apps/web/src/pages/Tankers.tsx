import { useEffect, useState } from "react";
import { api, type Master, type Me } from "../api";
import { Badge, Card, Field, n, toast } from "../ui";

interface Tanker {
  id: string;
  code: string;
  plateNo: string;
  capacityL: number;
  compartments: number;
  carrier: string | null;
}

interface Load {
  id: string;
  docNo: string;
  loadedAt: string;
  plateNo: string;
  material: string;
  counterparty: string | null;
  volumeL: number;
  mt: number;
  sealNo: string | null;
  status: string;
}

export default function Tankers({ me, master }: { me: Me; master: Master }) {
  const [tankers, setTankers] = useState<Tanker[]>([]);
  const [loads, setLoads] = useState<Load[]>([]);
  const [form, setForm] = useState({ tankerId: "", materialId: "", counterpartyId: "", volumeL: "", mt: "", sealNo: "" });

  const load = async () => {
    try {
      const result = await api.tankers();
      setTankers(result.tankers);
      setLoads(result.loads);
      if (!form.tankerId && result.tankers[0]) setForm((f) => ({ ...f, tankerId: result.tankers[0]!.id }));
      if (!form.materialId && master.materials[0]) setForm((f) => ({ ...f, materialId: master.materials[0]!.id }));
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    try {
      const result = await api.createLoad({
        tankerId: form.tankerId,
        materialId: form.materialId,
        counterpartyId: form.counterpartyId || null,
        volumeL: Number(form.volumeL),
        mt: Number(form.mt || 0),
        sealNo: form.sealNo || null,
        loadedAt: new Date().toISOString(),
      });
      toast(`Loaded ${result.docNo}`, "ok");
      setForm({ ...form, volumeL: "", mt: "", sealNo: "" });
      await load();
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  return (
    <>
      <div className="grid c2">
        <Card title="Fleet">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Plate</th>
                  <th className="num">Capacity L</th>
                  <th className="num">Compartments</th>
                  <th>Carrier</th>
                </tr>
              </thead>
              <tbody>
                {tankers.map((tanker) => (
                  <tr key={tanker.id}>
                    <td className="mono">{tanker.code}</td>
                    <td>{tanker.plateNo}</td>
                    <td className="num">{n(tanker.capacityL, 0)}</td>
                    <td className="num">{tanker.compartments}</td>
                    <td className="dim">{tanker.carrier ?? "—"}</td>
                  </tr>
                ))}
                {!tankers.length && (
                  <tr>
                    <td colSpan={5} className="empty">No tankers registered — add them in Administration.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Record a gantry load">
          <div className="grid c2">
            <Field label="Tanker">
              <select className="select" value={form.tankerId} onChange={(e) => setForm({ ...form, tankerId: e.target.value })}>
                {tankers.map((tanker) => (
                  <option key={tanker.id} value={tanker.id}>
                    {tanker.code} · {tanker.plateNo}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Material">
              <select className="select" value={form.materialId} onChange={(e) => setForm({ ...form, materialId: e.target.value })}>
                {master.materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} — {m.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Customer / OMC">
              <select className="select" value={form.counterpartyId} onChange={(e) => setForm({ ...form, counterpartyId: e.target.value })}>
                <option value="">—</option>
                {master.counterparties.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Volume (L)">
              <input className="input" value={form.volumeL} onChange={(e) => setForm({ ...form, volumeL: e.target.value })} />
            </Field>
            <Field label="Mass (MT)">
              <input className="input" value={form.mt} onChange={(e) => setForm({ ...form, mt: e.target.value })} />
            </Field>
            <Field label="Seal number">
              <input className="input" value={form.sealNo} onChange={(e) => setForm({ ...form, sealNo: e.target.value })} />
            </Field>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <span className="tiny faint">Gantry loads post to the tanker ledger, not to tank stock.</span>
            <span className="spacer" />
            <button className="btn primary" onClick={() => void submit()} disabled={!me.permissions.write || !form.volumeL}>
              Record load
            </button>
          </div>
        </Card>
      </div>

      <Card title="Loading history" padded={false}>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Document</th>
                <th>Loaded</th>
                <th>Tanker</th>
                <th>Material</th>
                <th>Customer</th>
                <th className="num">Volume L</th>
                <th className="num">MT</th>
                <th>Seal</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loads.map((load) => (
                <tr key={load.id}>
                  <td className="mono">{load.docNo}</td>
                  <td className="faint">{load.loadedAt.slice(0, 16).replace("T", " ")}</td>
                  <td className="mono">{load.plateNo}</td>
                  <td>{load.material}</td>
                  <td className="dim">{load.counterparty ?? "—"}</td>
                  <td className="num">{n(load.volumeL, 1)}</td>
                  <td className="num">{n(load.mt, 3)}</td>
                  <td className="mono tiny">{load.sealNo ?? "—"}</td>
                  <td>
                    <Badge tone="ok">{load.status}</Badge>
                  </td>
                </tr>
              ))}
              {!loads.length && (
                <tr>
                  <td colSpan={9} className="empty">No loads recorded yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
