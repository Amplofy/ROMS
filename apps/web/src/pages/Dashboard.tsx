import { useEffect, useState } from "react";
import { api, type Dashboard as DashboardData, type Master, type Me, type UnitSummary } from "../api";
import { Badge, Bar, Card, Kpi, compact, dateTime, dateShort, n, toast } from "../ui";

const PRODUCT_CLASS: Record<string, string> = {
  CRUDE: "crude",
  HSD: "diesel",
  JETA1: "jet",
  FO: "fo",
};

function TankCard({ tank, onClick }: { tank: UnitSummary; onClick: () => void }) {
  const pct = Math.max(0, Math.min(100, tank.fillPct));
  const tone = PRODUCT_CLASS[tank.productGroup ?? ""] ?? "";
  return (
    <div className={`tank-card${tank.latest?.breach ? " breach" : ""}`} onClick={onClick}>
      <div className="tank-vessel">
        <div className={`tank-fill ${tone}`} style={{ height: `${pct}%` }} />
        <div className="tank-level-line" style={{ bottom: `${pct}%` }} />
      </div>
      <div className="tank-meta">
        <span className="code">{tank.code}</span>
        <span className="name">{tank.name}</span>
        <span className="pct">{n(pct, 1)}%</span>
        <span className="vol">{compact(tank.latest?.productL ?? 0)} L</span>
        <span className="vol faint">
          {tank.latest ? `${n(tank.latest.oilMm, 0)} mm · ${n(tank.latest.tempC, 1)} °C` : "no dip yet"}
        </span>
        <div style={{ marginTop: 6 }}>
          {tank.latest?.breach ? (
            <Badge tone="bad">loss {n(tank.latest.lossPct, 2)}%</Badge>
          ) : tank.latest ? (
            <Badge tone="ok">in tolerance</Badge>
          ) : (
            <Badge>empty</Badge>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Dashboard({
  me,
  master,
  onOpenDips,
  onOpenTank,
}: {
  me: Me;
  master: Master;
  onOpenDips: () => void;
  onOpenTank: (id: string) => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);

  const load = async () => {
    try {
      setData(await api.dashboard());
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, []);

  const kpis = data?.kpis;

  return (
    <>
      {me.org.demo && (
        <div className="banner warn">
          You are in the PRL demo tenant. Every screen is live; posting, amendments and configuration are disabled.
        </div>
      )}

      <div className="kpi-row">
        <Kpi
          label="Stock on hand"
          value={compact(kpis?.stockL ?? 0)}
          unit="L"
          sub={`${n((kpis?.stockMt ?? 0) / 1000, 1)} k MT across ${kpis?.tankCount ?? 0} tanks`}
        />
        <Kpi
          label="Average fill"
          value={n(kpis?.avgFillPct ?? 0, 1)}
          unit="%"
          sub={`${master.units.filter((u) => u.kind === "tank").length} calibrated tanks`}
        />
        <Kpi label="Dips · 30 days" value={String(kpis?.dips30 ?? 0)} sub={`net ${compact(kpis?.netL30 ?? 0)} L booked`} />
        <Kpi
          label="Loss breaches"
          value={String(kpis?.openBreaches ?? 0)}
          sub={`${kpis?.breaches30 ?? 0} in the last 30 days`}
        />
        <Kpi
          label="Awaiting posting"
          value={String(kpis?.pendingDrafts ?? 0)}
          sub={me.permissions.post ? "drafts in the register" : "read-only role"}
        />
      </div>

      <Card
        title="Tank farm — live levels"
        actions={
          <>
            <span className="tiny faint">click a tank to open its record</span>
            <button className="btn sm" onClick={onOpenDips}>
              Open dip register
            </button>
          </>
        }
      >
        <div className="tank-grid">
          {(data?.tanks ?? []).map((tank) => (
            <TankCard key={tank.id} tank={tank} onClick={() => onOpenTank(tank.id)} />
          ))}
          {!data?.tanks.length && <div className="empty">No tanks defined yet — add them in Tank data.</div>}
        </div>
      </Card>

      <div className="grid c2">
        <Card title="Exceptions">
          {(data?.notifications ?? []).length === 0 ? (
            <div className="empty">Nothing outside tolerance.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {data!.notifications.map((note) => (
                <div key={note.id} className="banner bad" style={{ alignItems: "flex-start" }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{note.title}</div>
                    <div className="tiny" style={{ opacity: 0.85, marginTop: 2 }}>
                      {note.body}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Recent postings">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Tank</th>
                  <th>Movement</th>
                  <th className="num">Net L</th>
                  <th className="num">Loss %</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {(data?.activity ?? []).map((dip) => (
                  <tr key={dip.id}>
                    <td className="mono">{dip.docNo}</td>
                    <td>{dip.unit?.code}</td>
                    <td className="dim">{dip.movementType?.code}</td>
                    <td className={`num ${dip.net.volumeL < 0 ? "neg" : "pos"}`}>{n(dip.net.volumeL, 1)}</td>
                    <td className="num">
                      {dip.breach ? <span className="neg">{n(dip.loss.pct, 2)}</span> : <span className="faint">{n(dip.loss.pct, 2)}</span>}
                    </td>
                    <td className="faint">{dateShort(dip.businessDate)}</td>
                  </tr>
                ))}
                {!data?.activity.length && (
                  <tr>
                    <td colSpan={6} className="empty">
                      No postings yet. The first dip opens the register.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <Card title="Tank utilisation">
        <div className="grid c2">
          {(data?.tanks ?? []).map((tank) => (
            <div key={tank.id} style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <div className="row small">
                <span className="mono">{tank.code}</span>
                <span className="faint">{tank.name}</span>
                <span className="spacer" />
                <span className="mono">{n(tank.fillPct, 1)}%</span>
                <span className="faint tiny">ullage {compact(tank.latest?.ullageL ?? tank.capacityL)} L</span>
              </div>
              <Bar pct={tank.fillPct} />
            </div>
          ))}
        </div>
        {data?.activity[0] && (
          <div className="tiny faint" style={{ marginTop: 12 }}>
            Last posting {dateTime(data.activity[0].postedAt ?? data.activity[0].createdAt)} by{" "}
            {data.activity[0].operator ?? "system"}.
          </div>
        )}
      </Card>
    </>
  );
}
