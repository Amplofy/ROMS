import { useEffect, useState, type ReactNode } from "react";
import { todayIn } from "@roms/core/clock";

/* ---------- formatting ---------- */

export function n(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${n(value / 1e9, 2)} B`;
  if (abs >= 1e6) return `${n(value / 1e6, 2)} M`;
  if (abs >= 1e3) return `${n(value / 1e3, 1)} k`;
  return n(value, 0);
}

export function signed(value: number, digits = 2): string {
  const text = n(Math.abs(value), digits);
  return value > 0 ? `+${text}` : value < 0 ? `−${text}` : text;
}

export function dateShort(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });
}

export function dateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

let plantTimezone = "Asia/Karachi";

/** The plant's clock decides what "today" means; the server says which zone it is. */
export function setPlantTimezone(timeZone: string | undefined): void {
  if (timeZone) plantTimezone = timeZone;
}

export function todayISO(): string {
  return todayIn(plantTimezone);
}

/* ---------- toasts ---------- */

type ToastKind = "ok" | "bad" | "info";
interface ToastMessage {
  id: number;
  text: string;
  kind: ToastKind;
}

let toastSeq = 0;
const toastListeners = new Set<(messages: ToastMessage[]) => void>();
let toastMessages: ToastMessage[] = [];

export function toast(text: string, kind: ToastKind = "info"): void {
  const message = { id: ++toastSeq, text, kind };
  toastMessages = [...toastMessages, message];
  toastListeners.forEach((listener) => listener(toastMessages));
  setTimeout(() => {
    toastMessages = toastMessages.filter((m) => m.id !== message.id);
    toastListeners.forEach((listener) => listener(toastMessages));
  }, 5200);
}

export function ToastHost() {
  const [messages, setMessages] = useState<ToastMessage[]>([]);
  useEffect(() => {
    toastListeners.add(setMessages);
    return () => {
      toastListeners.delete(setMessages);
    };
  }, []);
  return (
    <div className="toast-stack">
      {messages.map((m) => (
        <div key={m.id} className={`toast ${m.kind}`}>
          {m.text}
        </div>
      ))}
    </div>
  );
}

/* ---------- primitives ---------- */

export function Card({
  title,
  actions,
  children,
  padded = true,
  className = "",
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  padded?: boolean;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          {title && <div className="card-title">{title}</div>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className={padded ? "card-body" : ""}>{children}</div>
    </section>
  );
}

export function Kpi({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div className="kpi">
      <div className="k-label">{label}</div>
      <div className="k-value">
        {value}
        {unit && <span className="k-unit">{unit}</span>}
      </div>
      {sub && <div className="k-sub">{sub}</div>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function Badge({ tone = "info", children }: { tone?: "ok" | "warn" | "bad" | "info"; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Banner({ tone = "warn", children }: { tone?: "ok" | "warn" | "bad"; children: ReactNode }) {
  return <div className={`banner ${tone}`}>{children}</div>;
}

export function Readout({
  rows,
}: {
  rows: Array<{ label: string; value: ReactNode; emphasis?: boolean; head?: boolean; className?: string }>;
}) {
  return (
    <div className="readout">
      {rows.map((row, index) => (
        <div
          key={`${row.label}-${index}`}
          className={`readout-row${row.head ? " head" : ""}${row.emphasis ? " emphasis" : ""}`}
        >
          <span className="lbl">{row.label}</span>
          <span className={`val ${row.className ?? ""}`}>{row.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Drawer({
  title,
  subtitle,
  onClose,
  headActions,
  foot,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  headActions?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={title}>
        <header className="drawer-head">
          <div>
            <div className="drawer-title">{title}</div>
            {subtitle && <div className="drawer-sub">{subtitle}</div>}
          </div>
          <div className="spacer" />
          {headActions}
          <button className="btn icon ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="drawer-body">{children}</div>
        {foot && <footer className="drawer-foot">{foot}</footer>}
      </aside>
    </>
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ key: string; label: string; badge?: string }>;
  active: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="tabs">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          className={`tab${active === tab.key ? " active" : ""}`}
          onClick={() => onChange(tab.key)}
        >
          {tab.label}
          {tab.badge ? ` · ${tab.badge}` : ""}
        </button>
      ))}
    </div>
  );
}

export function Bar({ pct, tone }: { pct: number; tone?: "ok" | "bad" }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className="bar-track">
      <div className={`bar-fill ${tone ?? (clamped > 85 ? "bad" : clamped > 0 ? "ok" : "")}`} style={{ width: `${clamped}%` }} />
    </div>
  );
}
