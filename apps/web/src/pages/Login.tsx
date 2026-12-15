import { useState } from "react";
import { api, post, type Me } from "../api";

export function Login({ onAuth }: { onAuth: (me: Me) => void }) {
  const [email, setEmail] = useState("admin@prl.example");
  const [password, setPassword] = useState("prl-admin-2026");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("/api/auth/login", { email, password });
      onAuth(await api<Me>("/api/me"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  async function demo() {
    setBusy(true);
    setError(null);
    try {
      await post("/api/auth/demo");
      onAuth(await api<Me>("/api/me"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not open demo");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-left">
        <div>
          <div className="kicker">Hydrocarbon operations platform</div>
          <h1>One ledger from wellhead to vessel.</h1>
          <p>
            Tank inventory, nominations, index-linked contracts and production accounting on a single append-only
            ledger — so book stock, physical stock and settlement never disagree.
          </p>
          <div className="feature-list">
            <div className="feature">
              <span className="tick">01</span>
              <span>Volume corrected to 15 °C per API MPMS 11.1, with mass and barrels on every movement.</span>
            </div>
            <div className="feature">
              <span className="tick">02</span>
              <span>Nomination → ticket → reconciliation with tolerance bands and window breaches.</span>
            </div>
            <div className="feature">
              <span className="tick">03</span>
              <span>Severance, royalty and working-interest distribution that reconciles to the cent.</span>
            </div>
            <div className="feature">
              <span className="tick">04</span>
              <span>Hash-chained history: any retroactive edit is detectable, by anyone, at any time.</span>
            </div>
          </div>
        </div>
        <div className="faint" style={{ fontSize: 11 }}>
          Demo tenant: North Sea assets, 30 days of movements, read-only.
        </div>
      </div>

      <div className="login-right">
        <form className="login-form" onSubmit={submit}>
          <div style={{ marginBottom: 24 }}>
            <div className="brand" style={{ padding: 0 }}>
              <span className="brand-mark">OE</span>
              <span>
                <div className="brand-name">Oil ERP</div>
                <div className="brand-sub">operations console</div>
              </span>
            </div>
          </div>

          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </div>

          <button className="btn" type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>

          {error && <div className="error">{error}</div>}

          <div className="divider">or</div>

          <button className="btn ghost" type="button" onClick={demo} disabled={busy}>
            Explore the demo tenant
          </button>

          <p className="hint">
            Demo is a separate tenant with its own data and a read-only role — it cannot see or touch live records.
            <br />
            Owner account for the live tenant: <code>admin@prl.example</code> / <code>prl-admin-2026</code>
          </p>
        </form>
      </div>
    </div>
  );
}
