import { useEffect, useState } from "react";
import { api, dateTime, nf, type Movement } from "../api";
import { Badge, Card } from "../ui";

export function Ledger() {
  const [movements, setMovements] = useState<Movement[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ movements: Movement[] }>("/api/movements?limit=80")
      .then((r) => setMovements(r.movements))
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <Card title="Ledger">{error}</Card>;
  if (!movements) return <div className="empty">Loading…</div>;

  return (
    <>
      <Card
        title="Movement ledger"
        note={`${movements.length} most recent · each record sealed with SHA-256 over its predecessor`}
        padded={false}
      >
        <table>
          <thead>
            <tr>
              <th>Seq</th>
              <th>Occurred</th>
              <th>Type</th>
              <th>Material</th>
              <th>From</th>
              <th>To</th>
              <th className="r">Observed m³</th>
              <th className="r">°C</th>
              <th className="r">CTL</th>
              <th className="r">@15 °C m³</th>
              <th className="r">Mass t</th>
              <th>Reference</th>
              <th>Hash</th>
            </tr>
          </thead>
          <tbody>
            {movements.map((m) => (
              <tr key={m.id}>
                <td className="num faint">{m.seq}</td>
                <td className="num muted">{dateTime(m.occurredAt)}</td>
                <td>
                  <Badge tone={m.kind === "adjustment" ? "warn" : "neutral"}>{m.kind}</Badge>
                </td>
                <td className="num">{m.material}</td>
                <td className="muted">{m.from ?? "—"}</td>
                <td className="muted">{m.to ?? "—"}</td>
                <td className="r num">{nf(m.observedVolumeM3, 1)}</td>
                <td className="r num muted">{nf(m.tempC, 1)}</td>
                <td className="r num muted">{m.ctl.toFixed(5)}</td>
                <td className="r num">{nf(m.volume15M3, 1)}</td>
                <td className="r num">{nf(m.massKg / 1000, 1)}</td>
                <td className="faint" style={{ fontSize: 11 }}>
                  {m.reference ?? "—"}
                </td>
                <td className="num faint">{m.hash}…</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Immutability">
        <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.7 }}>
          Records cannot be updated or deleted — the database rejects it with a trigger, not merely a convention. Each
          hash covers the previous record's hash, so altering history in place breaks every link after it and the
          verification endpoint reports the exact index where it broke.
        </div>
      </Card>
    </>
  );
}
