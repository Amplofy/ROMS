import { useState, type FormEvent, type ReactNode } from "react";

export function Card({
  title,
  note,
  children,
  padded = true,
}: {
  title?: string;
  note?: ReactNode;
  children: ReactNode;
  padded?: boolean;
}) {
  return (
    <section className="card">
      {title && (
        <header className="card-head">
          <span className="card-title">{title}</span>
          {note && <span className="card-note">{note}</span>}
        </header>
      )}
      <div className={padded ? "card-body" : ""}>{children}</div>
    </section>
  );
}

export function Stat({ k, v, u, sub }: { k: string; v: string; u?: string; sub?: ReactNode }) {
  return (
    <div className="stat">
      <div className="k">{k}</div>
      <div className="v">
        {v}
        {u && <span className="u">{u}</span>}
      </div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

export function Badge({ tone, children }: { tone: "ok" | "warn" | "bad" | "neutral"; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Bar({ pct, tone = "" }: { pct: number; tone?: "" | "teal" | "red" }) {
  return (
    <div className={`bar ${tone}`}>
      <span style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

export function Sparkline({ values, height = 60 }: { values: number[]; height?: number }) {
  if (values.length < 2) return <div className="faint">no data</div>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 100;
      const y = height - ((v - min) / span) * (height - 8) - 4;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");

  return (
    <svg className="spark" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} fill="none" stroke="var(--amber)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function KV({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="kv">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Field({
  label,
  hint,
  children,
  span = 1,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  span?: 1 | 2 | 3;
}) {
  return (
    <label className={`field span-${span}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/**
 * Entry panel: owns the submit lifecycle so every form reports errors, success and
 * a read-only reason the same way.
 */
export function EntryForm({
  title,
  note,
  submitLabel = "Save",
  onSubmit,
  onDone,
  disabledReason,
  children,
}: {
  title: string;
  note?: ReactNode;
  submitLabel?: string;
  onSubmit: () => Promise<string | void>;
  onDone?: () => void;
  disabledReason?: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const message = await onSubmit();
      setOk(message ?? "Saved.");
      onDone?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <header className="card-head">
        <span className="card-title">{title}</span>
        {note && <span className="card-note">{note}</span>}
      </header>
      <div className="card-body">
        {disabledReason ? (
          <div className="readonly-note">{disabledReason}</div>
        ) : (
          <>
            <div className="form-grid">{children}</div>
            <div className="form-actions">
              <button className="btn primary" type="submit" disabled={busy}>
                {busy ? "saving…" : submitLabel}
              </button>
              {error && <span className="form-error">{error}</span>}
              {ok && <span className="form-ok">{ok}</span>}
            </div>
          </>
        )}
      </div>
    </form>
  );
}
