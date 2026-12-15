import { useEffect, useState } from "react";
import { api, post, type Me } from "./api";
import { Login } from "./pages/Login";
import { Overview } from "./pages/Overview";
import { Tanks } from "./pages/Tanks";
import { Operations } from "./pages/Operations";
import { Plant } from "./pages/Plant";
import { Ledger } from "./pages/Ledger";
import { Logistics } from "./pages/Logistics";
import { Commercial } from "./pages/Commercial";
import { Upstream } from "./pages/Upstream";
import { Admin } from "./pages/Admin";
import "./styles.css";

type PageKey =
  | "overview"
  | "movement"
  | "plant"
  | "tanks"
  | "ledger"
  | "logistics"
  | "commercial"
  | "upstream"
  | "admin";

const PAGES: { key: PageKey; label: string; glyph: string; title: string }[] = [
  { key: "overview", label: "Overview", glyph: "◱", title: "Operations overview" },
  { key: "movement", label: "Movement", glyph: "⇅", title: "Oil movement & loss" },
  { key: "plant", label: "Plant", glyph: "⚗", title: "Plant operations" },
  { key: "tanks", label: "Tanks", glyph: "▤", title: "Tank inventory" },
  { key: "ledger", label: "Ledger", glyph: "≡", title: "Movement ledger" },
  { key: "logistics", label: "Logistics", glyph: "⇄", title: "Nominations & tickets" },
  { key: "commercial", label: "Commercial", glyph: "¤", title: "Contracts & pricing" },
  { key: "upstream", label: "Upstream", glyph: "◈", title: "Production & revenue" },
  { key: "admin", label: "Administration", glyph: "⚙", title: "Administration" },
];

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<PageKey>("overview");

  useEffect(() => {
    api<Me>("/api/me")
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setReady(true));
  }, []);

  async function signOut() {
    await post("/api/auth/logout");
    setMe(null);
    setPage("overview");
  }

  if (!ready) return <div className="loading">loading</div>;
  if (!me) return <Login onAuth={setMe} />;

  const canAdmin = me.permissions.some((p) => p === "config:write" || p === "users:write" || p === "audit:read");
  const pages = PAGES.filter((p) => p.key !== "admin" || canAdmin);
  const current = pages.find((p) => p.key === page) ?? pages[0]!;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">OE</span>
          <span>
            <div className="brand-name">Oil ERP</div>
            <div className="brand-sub">operations console</div>
          </span>
        </div>

        <div className="tenant-chip">
          <div className="label">Tenant</div>
          <div className="value">{me.tenant.name}</div>
        </div>

        <nav className="nav">
          <div className="section">Operations</div>
          {pages
            .filter((p) => p.key !== "admin")
            .map((p) => (
              <button key={p.key} className={p.key === page ? "active" : ""} onClick={() => setPage(p.key)}>
                <span className="glyph">{p.glyph}</span>
                <span>{p.label}</span>
              </button>
            ))}
          {canAdmin && (
            <>
              <div className="section">Governance</div>
              <button className={page === "admin" ? "active" : ""} onClick={() => setPage("admin")}>
                <span className="glyph">⚙</span>
                <span>Administration</span>
              </button>
            </>
          )}
        </nav>

        <div className="sidebar-foot">
          <div className="who">
            <div>{me.user.name}</div>
            <div className="role">
              {me.user.role}
              {me.demo ? " · read-only" : ""}
            </div>
          </div>
          <button className="signout" onClick={signOut}>
            sign out
          </button>
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          <h1>{current.title}</h1>
          <div className="meta">
            <span>{me.tenant.kind === "demo" ? "demo tenant" : "live tenant"}</span>
            <span>{new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</span>
          </div>
        </div>

        <div className="content">
          {me.demo && (
            <div className="demo-banner">
              <span>Demo tenant — read-only. Postings, invoicing and configuration are disabled.</span>
              <button onClick={signOut}>Sign in for full access</button>
            </div>
          )}

          {page === "overview" && <Overview />}
          {page === "movement" && <Operations me={me} />}
          {page === "plant" && <Plant me={me} />}
          {page === "tanks" && <Tanks me={me} />}
          {page === "ledger" && <Ledger />}
          {page === "logistics" && <Logistics me={me} />}
          {page === "commercial" && <Commercial me={me} />}
          {page === "upstream" && <Upstream me={me} />}
          {page === "admin" && <Admin me={me} />}
        </div>
      </main>
    </div>
  );
}
