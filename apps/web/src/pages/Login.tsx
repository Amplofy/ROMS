import { useState } from "react";
import { api } from "../api";
import { Field, toast } from "../ui";

export default function Login({ onSignedIn, bootError }: { onSignedIn: () => Promise<void>; bootError: string | null }) {
  const [email, setEmail] = useState("admin@prl.example");
  const [password, setPassword] = useState("prl-admin-2026");
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.login(email, password);
      await onSignedIn();
    } catch (error) {
      toast((error as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const enterDemo = async () => {
    setBusy(true);
    try {
      await api.demo();
      await onSignedIn();
    } catch (error) {
      toast((error as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <section className="login-hero">
        <div className="brand" style={{ padding: 0, marginBottom: 28 }}>
          <div className="brand-mark">R</div>
          <div>
            <div className="brand-name">ROMS</div>
            <div className="brand-sub">Refinery operations management</div>
          </div>
        </div>
        <h1>
          Every dip, every grade,
          <br />
          <span>one auditable ledger.</span>
        </h1>
        <p>
          Dip register, tank calibration, grade and vendor splits, loss control and approvals — built for
          multi-product refineries, not retrofitted from one.
        </p>
        <div className="login-points">
          {[
            ["01", "Dip capture with before/after readings, ullage and floating-roof correction."],
            ["02", "VCF and mass at every configured reference base — 15 °C, 60 °F, 85 °F."],
            ["03", "Loss beyond tolerance escalates to the shift in-charge and terminal manager."],
            ["04", "Every entry locks on posting; only an administrator can amend, and every change is logged."],
          ].map(([idx, text]) => (
            <div className="login-point" key={idx}>
              <span className="idx">{idx}</span>
              <span>{text}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="login-panel">
        <form className="login-card" onSubmit={submit}>
          <div>
            <h2>Sign in</h2>
            <div className="sub">Operator, supervisor, manager or administrator</div>
          </div>
          {bootError && <div className="banner bad">{bootError}</div>}
          <Field label="Email">
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
          </Field>
          <Field label="Password">
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </Field>
          <button className="btn primary" type="submit" disabled={busy} style={{ height: 40 }}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <div className="center faint tiny">or</div>
          <button className="btn" type="button" onClick={() => void enterDemo()} disabled={busy} style={{ height: 40 }}>
            Explore the demo plant
          </button>
          <div className="tiny faint" style={{ lineHeight: 1.6 }}>
            Owner account: <span className="mono">admin@prl.example</span> / <span className="mono">prl-admin-2026</span>
            <br />
            The demo tenant carries the PRL seed data and is read-only.
          </div>
        </form>
      </section>
    </div>
  );
}
